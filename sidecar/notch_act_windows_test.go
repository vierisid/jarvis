//go:build windows

package main

import (
	"testing"
	"unsafe"
)

// What Windows gives the shared verbs (winActPlatform), against a window this
// test opens. Nothing is pressed, typed, or brought forward: the foreground
// is the person's.

// actShotHands are hands whose copy of the screen is known: blue, green, red
// and a fourth byte, as the look's copy on Windows is.
type actShotHands struct{ *fakeHands }

func (actShotHands) Snapshot(r lookRect) lookSnapshot {
	shot := &lookShot{pixels: make([]byte, r.W*r.H*4), w: r.W, h: r.H, x: r.X, y: r.Y}
	for i := 0; i < r.W*r.H; i++ {
		shot.pixels[i*4], shot.pixels[i*4+1], shot.pixels[i*4+2], shot.pixels[i*4+3] = 0x30, 0x20, byte(i), 0xff
	}
	return shot
}

func TestNotchActWindowsPlatform(t *testing.T) {
	tw := openElemTestWindow(t)
	top := tw.hwnd["top"]
	p := winActPlatform{}
	pid := win32GetWindowPid(top)
	named := func(hwnd uintptr, pid uint32) notchAct {
		return notchAct{Win: watchWindow{ID: watchWindowID(hwnd), Pid: pid, W: tw.rect.W, H: tw.rect.H}}
	}

	// The test's own window is Jarvis's own: never a window a step is done in.
	if _, refusal := p.WindowNow(named(top, pid)); refusal == nil || refusal.Why != "own" {
		t.Errorf("the test's own window: %v", refusal)
	}
	if _, refusal := p.WindowNow(named(top, pid+1)); refusal == nil || refusal.Why != "gone" {
		t.Errorf("a window another program has the number of: %v", refusal)
	}
	if _, refusal := p.WindowNow(notchAct{Win: watchWindow{ID: "0x0", Pid: pid}}); refusal == nil || refusal.Why != "gone" {
		t.Errorf("no window: %v", refusal)
	}
	if _, refusal := p.WindowNow(notchAct{Win: watchWindow{ID: "nothing", Pid: pid}}); refusal == nil || refusal.Why != "gone" {
		t.Errorf("not a window's number: %v", refusal)
	}
	// Find never names Jarvis's own, and looks for no program not named.
	if win, ok := p.Find("", tw.rect.W, tw.rect.H); ok {
		t.Errorf("a window found for no program: %v", win.payload())
	}
	if win, ok := p.Find(processBaseName(pid), tw.rect.W, tw.rect.H); ok {
		t.Errorf("Jarvis's own window found: %v", win.payload())
	}
	if title := p.Title(actWin{ref: top}); title != "Jarvis look reading test" {
		t.Errorf("the title read is %q", title)
	}
	var cur w32Point
	procGetCursorPos.Call(uintptr(unsafe.Pointer(&cur)))
	if got := p.Pointer(); got != (lookPoint{int(cur.X), int(cur.Y)}) {
		t.Errorf("the pointer is at %v, the system says %v", got, cur)
	}
	if p.PitchUnit() != "pixels" {
		t.Errorf("unit %q", p.PitchUnit())
	}

	// The pixels come through the look's copy, made red, green, blue.
	// The hands are the session's (notch_session.go).
	prev := notchSessionNow.Load()
	defer notchSessionNow.Store(prev)
	setNotchLookHands(nil)
	if _, _, _, ok := p.Pixels(lookRect{0, 0, 4, 4}); ok {
		t.Error("pixels without the look's hands")
	}
	setNotchLookHands(actShotHands{&fakeHands{}})
	px, w, h, ok := p.Pixels(lookRect{10, 20, 3, 2})
	if !ok || w != 3 || h != 2 || len(px) != 6 {
		t.Fatalf("pixels: %v %dx%d %v", ok, w, h, len(px))
	}
	for i, got := range px {
		if want := uint32(i)<<16 | 0x2030; got != want {
			t.Errorf("pixel %d is %06x, want %06x", i, got, want)
		}
	}
	if _, _, _, ok := p.Pixels(lookRect{}); ok {
		t.Error("pixels of no strip")
	}

	// The window at a place, and its program; nothing pressed, nothing on
	// the clipboard.
	mid := elemMiddle(elemWindowRect(tw.hwnd["send"]))
	if got, ok := p.WindowAt(mid); !ok || got.ref != top {
		t.Errorf("the window at the button is %#x, want %#x", got.ref, top)
	}
	if app := p.AppAt(mid); app != processBaseName(pid) {
		t.Errorf("the program at the button is %q, want %q", app, processBaseName(pid))
	}
	if again := p.Again(actWin{ref: top}); again.ref != top || again.Rect != tw.rect || again.Pid != pid {
		t.Errorf("the window read again: %+v, at %v", again.watchWindow, again.Rect)
	}
	if refusal := p.Reach(actWin{ref: top}); refusal != nil {
		t.Errorf("a window of this program is out of reach: %v", refusal)
	}
	if p.CopyKeys("") != "ctrl,c" || p.CopyKeys("ctrl,insert") != "ctrl,insert" || p.PasteKeys() != "ctrl,v" {
		t.Errorf("keys: copy %q %q, paste %q", p.CopyKeys(""), p.CopyKeys("ctrl,insert"), p.PasteKeys())
	}
	if p.PlainText("a\r\nb") != "a\r\nb" {
		t.Error("Windows line ends were changed")
	}
	if _, counted := p.Clip().Seq(); counted {
		t.Error("the Windows clipboard is said to count its changes")
	}
}
