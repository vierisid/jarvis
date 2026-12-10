package main

import (
	"os"
	"strings"
	"testing"
)

// A job's paste refuses Jarvis's own window and a place another program has
// moved to, on the Mac as on Windows (owner, 30 November 2026, decision B2).
// The paste itself is one for both (notchActor.paste, notch_act.go), held by
// the tables in notch_act_test.go over a fake of each platform. What each
// platform gives it is held here in its text, where every runner reads it:
// the Mac code is compiled only on the macOS runner.
func TestNotchPasteRefusesOwnWindowAndAMovedPlaceOnBothPlatforms(t *testing.T) {
	paste := goFunc(t, "notch_act.go", "(a notchActor) paste")
	// In front: the platform says which window, or why none, before the
	// clipboard is touched or a key pressed.
	before(t, "the paste in front", paste, "clip.Set(plain, html)", "a.p.PasteFront()")
	// At a place pointed at a while ago: the program there is asked for
	// again before the clipboard is read or written.
	before(t, "the paste at a place", paste, "clip.Text()", "if act.Screen && !notchActStillIn(act.In, notchAppKey(a.p.AppAt(at)))")
	if !strings.Contains(paste, `notchActError{"changed", "another program is at that place now"}`) {
		t.Error("the paste at a place does not refuse another program")
	}
	for _, p := range []struct {
		file, platform, entry, own, app string
	}{
		{"notch_watch_windows.go", "winActPlatform", "notchActWindows", "case ownWindow(front):", "whereAppOf(win32RootWindow(win32WindowFromPoint(at.X, at.Y)))"},
		{"notch_watch_darwin.go", "macActPlatform", "notchActMac", "if macOwnFront() {", "macWinAt(at)"},
	} {
		front := goFunc(t, p.file, "("+p.platform+") PasteFront")
		if !strings.Contains(front, p.own) || !strings.Contains(front, `notchActError{"own", "one of Jarvis's own windows is in front"}`) {
			t.Errorf("%s: the paste in front does not refuse Jarvis's own window", p.file)
		}
		if p.platform == "macActPlatform" {
			// macWinFront passes over Jarvis's windows: the system is asked first.
			before(t, p.file+" PasteFront", front, "macWinFront()", p.own)
		}
		if app := goFunc(t, p.file, "("+p.platform+") AppAt"); !strings.Contains(app, p.app) {
			t.Errorf("%s: the program at a place is not asked of the system as it was", p.file)
		}
		// Every verb, paste among them, goes through the shared verbs.
		entry := goFunc(t, p.file, p.entry)
		if !strings.Contains(entry, "notchActor{p: "+p.platform+"{}") || strings.Contains(entry, `case "paste"`) {
			t.Errorf("%s: notch.act does not go through the shared verbs", p.file)
		}
	}
	// Keys, words and a copy go to whichever program is in front. On the Mac
	// WaitFront passes over Jarvis's windows, so Reach asks the system, and a
	// window found in front past Jarvis's own is still brought forward.
	reach := goFunc(t, "notch_watch_darwin.go", "(macActPlatform) Reach")
	if !strings.Contains(reach, "if macOwnFront() {") || !strings.Contains(reach, `notchActError{"own", "one of Jarvis's own windows is in front"}`) {
		t.Error("notch_watch_darwin.go: keys, words and a copy do not refuse Jarvis's own window in front")
	}
	if bring := goFunc(t, "notch_watch_darwin.go", "(macActPlatform) BringForward"); !strings.Contains(bring, "!macOwnFront()") {
		t.Error("notch_watch_darwin.go: a window behind Jarvis's own is taken as in front and not brought forward")
	}
	// The Mac asks the system which program is in front, and compares it
	// with itself: macWinFront passes over Jarvis's windows and cannot say.
	own := goFunc(t, "notch_mac_darwin.go", "macOwnFront")
	if !strings.Contains(own, "C.jarvis_mac_own_front() == 1") {
		t.Error("macOwnFront no longer asks the system")
	}
	raw, err := os.ReadFile("notch_mac_darwin.go")
	if err != nil {
		t.Fatal(err)
	}
	c, ok := strings.CutPrefix(string(raw)[max(0, strings.Index(string(raw), "static int jarvis_mac_own_front(void) {")):], "static int jarvis_mac_own_front(void) {")
	if !ok {
		t.Fatal("notch_mac_darwin.go has no jarvis_mac_own_front")
	}
	c, _, _ = strings.Cut(c, "\n}\n")
	for _, want := range []string{"frontmostApplication", "getpid()", "front == mine"} {
		if !strings.Contains(c, want) {
			t.Errorf("jarvis_mac_own_front no longer has %s", want)
		}
	}
}
