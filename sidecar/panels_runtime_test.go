package main

import (
	"errors"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	webview "github.com/webview/webview_go"
)

// A registry entry can outlive its window: on macOS the window closes (closing
// uiClosed) before the spawn goroutine deletes the entry. Focus/SetWindowState
// landing in that gap must refuse rather than queue AppKit work that re-shows
// the closed window.
func TestFocusAndSetWindowStateRefuseAClosedWindow(t *testing.T) {
	s := &panelService{reg: newPanelRegistry()}
	impl := &panelImpl{uiClosed: make(chan struct{})}
	close(impl.uiClosed)
	s.reg.put("tray:chat", &panelEntry{handle: impl})

	if err := s.Focus("tray:chat"); !errors.Is(err, errPanelWindowClosed) {
		t.Errorf("Focus err = %v, want errPanelWindowClosed", err)
	}
	if err := s.SetWindowState("tray:chat", PanelWindowNormal); !errors.Is(err, errPanelWindowClosed) {
		t.Errorf("SetWindowState err = %v, want errPanelWindowClosed", err)
	}
}

// An open window must not be reported closed; without a webview yet it is
// merely not ready.
func TestFocusOnAnOpenWindowIsNotReportedClosed(t *testing.T) {
	s := &panelService{reg: newPanelRegistry()}
	s.reg.put("tray:chat", &panelEntry{handle: &panelImpl{uiClosed: make(chan struct{})}})

	err := s.Focus("tray:chat")
	if err == nil || errors.Is(err, errPanelWindowClosed) {
		t.Fatalf("Focus err = %v, want a not-ready error, not errPanelWindowClosed", err)
	}
}

// fakeSummonWV stands in for the engine in the summon-callback tests. Only
// Dispatch and Eval are used; any other method would panic on the nil embed.
type fakeSummonWV struct {
	webview.WebView
	onDispatch func()
	mu         sync.Mutex
	queued     []func()
	evals      []string
}

func (f *fakeSummonWV) Dispatch(fn func()) {
	if f.onDispatch != nil {
		f.onDispatch()
	}
	f.mu.Lock()
	f.queued = append(f.queued, fn)
	f.mu.Unlock()
}

func (f *fakeSummonWV) Eval(js string) {
	f.mu.Lock()
	f.evals = append(f.evals, js)
	f.mu.Unlock()
}

// runQueued plays the loop: runs everything Dispatch queued.
func (f *fakeSummonWV) runQueued() {
	f.mu.Lock()
	q := f.queued
	f.queued = nil
	f.mu.Unlock()
	for _, fn := range q {
		fn()
	}
}

func newSummonTestPanel() (*panelService, *panelImpl, *fakeSummonWV) {
	s := &panelService{reg: newPanelRegistry()}
	impl := &panelImpl{done: make(chan struct{}), uiClosed: make(chan struct{})}
	wv := &fakeSummonWV{}
	impl.setWV(wv)
	s.reg.put("p", &panelEntry{handle: impl})
	return s, impl, wv
}

func TestPanelSummonReachesALivePage(t *testing.T) {
	s, impl, wv := newSummonTestPanel()
	s.fireSummon("p")
	wv.runQueued()
	if len(wv.evals) != 1 {
		t.Fatalf("a summon on a live panel ran %d evals, want 1", len(wv.evals))
	}
	if !impl.following.Load() {
		t.Error("a summon did not toggle cursor-follow")
	}
}

// The #587 case for panels: a summon callback claimed before the hotkey was
// invalidated can start after hotkeyStop returned. Teardown clears the webview
// first, so it must then find nothing to dispatch to.
func TestPanelSummonAfterTeardownClearedTheWebviewDoesNothing(t *testing.T) {
	s, impl, wv := newSummonTestPanel()
	impl.clearWV()
	s.fireSummon("p")
	if len(wv.queued) != 0 {
		t.Fatal("a summon after clearWV still dispatched into the webview")
	}
	if impl.following.Load() {
		t.Error("a summon after clearWV still toggled cursor-follow")
	}
}

// clearWV must not return while a summon is between loading the handle and
// queuing on it, or that summon could queue work on an engine about to be
// destroyed. Forced: the summon is parked inside Dispatch.
func TestPanelClearWVWaitsOutASummonMidDispatch(t *testing.T) {
	s, impl, wv := newSummonTestPanel()
	entered := make(chan struct{})
	release := make(chan struct{})
	wv.onDispatch = func() {
		close(entered)
		<-release
	}
	go s.fireSummon("p")
	<-entered

	cleared := make(chan struct{})
	go func() {
		impl.clearWV()
		close(cleared)
	}()
	select {
	case <-cleared:
		t.Fatal("clearWV returned while a summon was still inside Dispatch")
	case <-time.After(100 * time.Millisecond):
	}
	close(release)
	select {
	case <-cleared:
	case <-time.After(5 * time.Second):
		t.Fatal("clearWV never returned after the summon finished dispatching")
	}
}

// A closure queued just before teardown can still be drained while the engine
// is destroyed (~win32_edge_engine empties the queue). done closes before
// Destroy, so the closure must then leave the page alone.
func TestPanelSummonQueuedBeforeTeardownSkipsTheEvalOnceDone(t *testing.T) {
	s, impl, wv := newSummonTestPanel()
	s.fireSummon("p")
	close(impl.done)
	wv.runQueued()
	if len(wv.evals) != 0 {
		t.Fatalf("a summon drained after done ran %d evals on a dying engine, want 0", len(wv.evals))
	}
}

// The teardown order lives in a defer chain, which no unit test can drive
// without a real engine, so pin its shape: defers run last-declared first, so
// clearWV must be declared AFTER the hotkeyStop defer (and so run before it),
// and the registry entry must still be removed after the hotkey is stopped.
func TestPanelTeardownClearsTheWebviewBeforeStoppingTheHotkey(t *testing.T) {
	src, err := os.ReadFile("panels_runtime.go")
	if err != nil {
		t.Fatal(err)
	}
	body := string(src)
	stop := strings.Index(body, "\t\t\t\timpl.hotkeyStop()\n")
	clear := strings.Index(body, "\t\tdefer impl.clearWV()\n")
	del := strings.Index(body, "\t\tdefer s.reg.deleteIf(spec.ID, impl)\n")
	if stop < 0 || clear < 0 || del < 0 {
		t.Fatalf("teardown defers not found (hotkeyStop %d, clearWV %d, deleteIf %d); update this test with the new shape", stop, clear, del)
	}
	if clear < stop {
		t.Error("defer impl.clearWV() is declared before the hotkeyStop defer, so it runs after it: a late summon could dispatch into a webview being destroyed")
	}
	if del > stop {
		t.Error("the registry deleteIf defer is declared after the hotkeyStop defer, so it runs first: a same-id respawn could register the summon key while this panel still holds it")
	}
}
