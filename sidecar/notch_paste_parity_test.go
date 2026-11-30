package main

import (
	"os"
	"strings"
	"testing"
)

// A job's paste refuses Jarvis's own window and a place another program has
// moved to, on the Mac as on Windows (owner, 30 November 2026, decision B2).
// The Mac code is compiled only on the macOS runner and has never been run by
// a person, so the rule is held here in its text, for both platforms, where
// every runner reads it.

// pasteBranches is the paste case of a platform's act function, cut into the
// paste at the caret of the window in front and the paste at a place.
func pasteBranches(t *testing.T, file, fn string) (front, place string) {
	t.Helper()
	body := goFunc(t, file, fn)
	at := strings.Index(body, "case \"paste\":")
	if at < 0 {
		t.Fatalf("%s: %s has no paste", file, fn)
	}
	paste := body[at:]
	split := strings.Index(paste, "\n\t\t}\n")
	if !strings.Contains(paste, "if act.Front {") || split < 0 {
		t.Fatalf("%s: the paste has no branch for the window in front", file)
	}
	return paste[:split], paste[split:]
}

func TestNotchPasteRefusesOwnWindowAndAMovedPlaceOnBothPlatforms(t *testing.T) {
	for _, p := range []struct {
		file, fn, set, press, own, still string
	}{
		{"notch_watch_windows.go", "notchActWindows", "clipboardSet(", "pressKeysNative(\"ctrl,v\")",
			"ownWindow(front)", "notchActStillIn(act.In, notchAppKey(whereAppOf("},
		{"notch_watch_darwin.go", "notchActMac", "macClipSet(", "macPressKeys(\"cmd,v\")",
			"if macOwnFront() {", "notchActStillIn(act.In, notchAppKey(under.App))"},
	} {
		front, place := pasteBranches(t, p.file, p.fn)
		// In front: Jarvis's own window is refused before anything is put
		// on the clipboard or a key is pressed.
		before(t, p.file+" paste in front", front, p.set, p.own)
		before(t, p.file+" paste in front", front, p.press, p.own)
		if !strings.Contains(front, `notchActError{"own", "one of Jarvis's own windows is in front"}`) {
			t.Errorf("%s: the paste in front does not refuse Jarvis's own window", p.file)
		}
		// At a place pointed at a while ago: the program there is asked for
		// again before the clipboard is touched.
		before(t, p.file+" paste at a place", place, p.set, "if act.Screen", p.still)
		if !strings.Contains(place, `notchActError{"changed", "another program is at that place now"}`) {
			t.Errorf("%s: the paste at a place does not refuse another program", p.file)
		}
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
