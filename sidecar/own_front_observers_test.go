package main

import (
	"context"
	"testing"
	"time"
)

// Owner decision AW4 (11 Dec 2026): Jarvis's own windows (the desktop app,
// its panels, the notch) are not somewhere the person went. In the Windows
// test the capture of the app's own window ("jarvis", "JARVIS") was an app
// switch and a new session each time the notch had the keyboard. The
// observers ask the system whether the window in front is this program's,
// by process, not by its title.
func ownFrontForTest(t *testing.T, own bool) {
	t.Helper()
	prev := observerOwnFront
	t.Cleanup(func() { observerOwnFront = prev })
	observerOwnFront = func() bool { return own }
}

func TestScreenObserverSendsNoCaptureOfJarvisItself(t *testing.T) {
	whereForTest(t, notchFront{App: "jarvis", Name: "Jarvis", Title: "JARVIS"}, nil)
	shots, _ := observerSeams(t, "jarvis", "JARVIS")
	ownFrontForTest(t, true)
	dir := t.TempDir()
	sent := 0
	o := &ScreenObserver{intervalMs: 1000, captureDir: dir}
	o.capture(context.Background(), func(context.Context, SidecarEvent, []byte) error { sent++; return nil })
	if sent != 0 || capturesIn(t, dir) != 0 || shots.Load() != 0 {
		t.Errorf("Jarvis in front: %d events, %d files, %d screenshots; want none", sent, capturesIn(t, dir), shots.Load())
	}

	ownFrontForTest(t, false)
	o.capture(context.Background(), func(context.Context, SidecarEvent, []byte) error { sent++; return nil })
	if sent != 1 {
		t.Errorf("another app in front: %d events, want 1", sent)
	}
}

func TestWindowObserverReportsNoChangeToJarvisItself(t *testing.T) {
	whereForTest(t, notchFront{App: "jarvis", Name: "Jarvis", Title: "JARVIS"}, nil)
	_, windows := observerSeams(t, "jarvis", "JARVIS")
	ownFrontForTest(t, true)
	sent := 0
	o := &WindowObserver{intervalMs: 5000, stuckThresholdMs: 120000, sameWindowSince: time.Now()}
	o.poll(context.Background(), func(context.Context, SidecarEvent, []byte) error { sent++; return nil })
	if sent != 0 || windows.Load() != 0 {
		t.Errorf("Jarvis in front: %d events, %d window reads; want none", sent, windows.Load())
	}
}
