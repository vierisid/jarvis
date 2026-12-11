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

// While Jarvis is in front the observer sends no picture, only a mark that
// it is (own_front, no image), so the brain pauses its clocks for that time
// rather than seeing a gap (review 7 V4/V5).
func ownFrontMark(t *testing.T, ev SidecarEvent) bool {
	t.Helper()
	p := ev.Payload
	_, hasImage := p["image_path"]
	return ev.EventType == "screen_capture" && p["own_front"] == true && !hasImage
}

func TestScreenObserverSendsNoCaptureOfJarvisItself(t *testing.T) {
	whereForTest(t, notchFront{App: "jarvis", Name: "Jarvis", Title: "JARVIS"}, nil)
	shots, _ := observerSeams(t, "jarvis", "JARVIS")
	ownFrontForTest(t, true)
	dir := t.TempDir()
	var sent []SidecarEvent
	collect := func(_ context.Context, ev SidecarEvent, _ []byte) error { sent = append(sent, ev); return nil }
	o := &ScreenObserver{intervalMs: 1000, captureDir: dir}
	o.capture(context.Background(), collect)
	if len(sent) != 1 || !ownFrontMark(t, sent[0]) || capturesIn(t, dir) != 0 || shots.Load() != 0 {
		t.Errorf("Jarvis in front: %d events (want one own_front mark), %d files, %d screenshots; want no file or screenshot", len(sent), capturesIn(t, dir), shots.Load())
	}

	ownFrontForTest(t, false)
	sent = nil
	o.capture(context.Background(), collect)
	if len(sent) != 1 || ownFrontMark(t, sent[0]) {
		t.Errorf("another app in front: %d events, want 1 capture", len(sent))
	}
}

// Review 7 V8: Jarvis comes to the front while the capture is being made.
// The check after the capture drops the picture and its file.
func TestScreenObserverDropsACaptureJarvisCameToTheFrontDuring(t *testing.T) {
	whereForTest(t, notchFront{App: "notepad", Name: "Notepad", Title: "Untitled - Notepad"}, nil)
	observerSeams(t, "notepad", "Untitled - Notepad")
	prev := observerOwnFront
	t.Cleanup(func() { observerOwnFront = prev })
	asked := 0
	observerOwnFront = func() bool { asked++; return asked > 1 }
	dir := t.TempDir()
	var sent []SidecarEvent
	o := &ScreenObserver{intervalMs: 1000, captureDir: dir}
	o.capture(context.Background(), func(_ context.Context, ev SidecarEvent, _ []byte) error { sent = append(sent, ev); return nil })
	if capturesIn(t, dir) != 0 || len(sent) != 1 || !ownFrontMark(t, sent[0]) {
		t.Errorf("Jarvis came to the front during the capture: %d files, %d events; want no file and one own_front mark", capturesIn(t, dir), len(sent))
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

// Review 7 V4: the time with Jarvis in front is not time in the window
// before it. On return the same-window clock goes on from where it was.
func TestWindowObserverPausesTheSameWindowClockWhileJarvisIsInFront(t *testing.T) {
	whereForTest(t, notchFront{App: "notepad", Name: "Notepad", Title: "Untitled - Notepad"}, nil)
	observerSeams(t, "notepad", "Untitled - Notepad")
	o := &WindowObserver{intervalMs: 5000, stuckThresholdMs: 1 << 30, sameWindowSince: time.Now().Add(-100 * time.Second),
		lastApp: "notepad", lastWindow: "Untitled - Notepad"}
	noop := func(context.Context, SidecarEvent, []byte) error { return nil }

	ownFrontForTest(t, true)
	o.poll(context.Background(), noop)
	// Sixty seconds in Jarvis.
	o.mu.Lock()
	o.ownSince = o.ownSince.Add(-60 * time.Second)
	o.mu.Unlock()

	ownFrontForTest(t, false)
	o.poll(context.Background(), noop)
	o.mu.Lock()
	in := time.Since(o.sameWindowSince)
	o.mu.Unlock()
	if in < 35*time.Second || in > 45*time.Second {
		t.Errorf("after 100 s in Notepad and 60 s in Jarvis: %v in the same window, want about 40 s", in.Round(time.Second))
	}
}
