package main

import (
	"strings"
	"sync"
	"testing"
	"time"
)

// rejected plays keys and collects every reason a talk press was not taken.
type notchRejectPlay struct {
	*notchKeyPlay
	reasons []notchTalkReject
	held    []int64
}

func newNotchRejectPlay(t *testing.T) *notchRejectPlay {
	r := &notchRejectPlay{notchKeyPlay: newNotchKeyPlay(t)}
	return r
}

func (r *notchRejectPlay) feed(ev notchKeyEvent) {
	v := r.k.Feed(ev)
	r.take(v)
	if v.Rejected != notchRejectNone {
		r.reasons = append(r.reasons, v.Rejected)
		r.held = append(r.held, v.HeldMs)
	}
}

func (r *notchRejectPlay) down(m notchMods) *notchRejectPlay {
	r.mods |= m
	r.feed(notchKeyEvent{Kind: notchKeyModifiers, Mods: r.mods, At: r.now})
	return r
}

func (r *notchRejectPlay) up(m notchMods) *notchRejectPlay {
	r.mods &^= m
	r.feed(notchKeyEvent{Kind: notchKeyModifiers, Mods: r.mods, At: r.now})
	return r
}

func (r *notchRejectPlay) other() *notchRejectPlay {
	r.feed(notchKeyEvent{Kind: notchKeyOther, Mods: r.mods, At: r.now})
	return r
}

func (r *notchRejectPlay) wait(ms int64) *notchRejectPlay {
	r.notchKeyPlay.wait(ms)
	return r
}

func (r *notchRejectPlay) want(reasons ...notchTalkReject) {
	r.t.Helper()
	if len(reasons) != len(r.reasons) {
		r.t.Fatalf("reasons %v, want %v", r.reasons, reasons)
	}
	for i := range reasons {
		if reasons[i] != r.reasons[i] {
			r.t.Fatalf("reasons %v, want %v", r.reasons, reasons)
		}
	}
}

func TestNotchTalkRejectNothingWhenTalkingWorks(t *testing.T) {
	r := newNotchRejectPlay(t)
	r.down(tCtrl).wait(20).down(tWin).wait(400).up(tWin).wait(10).up(tCtrl)
	r.expect(notchKeyTalkStart, notchKeyTalkEnd)
	r.want()
}

func TestNotchTalkRejectLetGoBeforeTheHold(t *testing.T) {
	r := newNotchRejectPlay(t)
	r.down(tCtrl).wait(20).down(tWin).wait(80).up(tWin).wait(10).up(tCtrl)
	r.want(notchRejectTooShort)
	if r.held[0] != 80 {
		t.Fatalf("held %d ms, want 80", r.held[0])
	}
	// Both keys coming up in the same event (a filter that batches them).
	r = newNotchRejectPlay(t)
	r.down(tCtrl | tWin).wait(3).up(tCtrl | tWin)
	r.want(notchRejectTooShort)
	if r.held[0] != 3 {
		t.Fatalf("held %d ms, want 3", r.held[0])
	}
}

func TestNotchTalkRejectAnotherKey(t *testing.T) {
	r := newNotchRejectPlay(t)
	r.down(tCtrl).down(tWin).wait(50).other().wait(300).up(tWin | tCtrl)
	r.expect()
	r.want(notchRejectOtherKey)
	// While talking it is a cancel (a slip, or Esc throwing a line away),
	// not a press that was not heard: nothing is written.
	r = newNotchRejectPlay(t)
	r.down(tCtrl).down(tWin).wait(300).other()
	r.expect(notchKeyTalkStart, notchKeyTalkCancel)
	r.want()
	// A shortcut with one modifier is no talk press, and is not written down.
	r = newNotchRejectPlay(t)
	r.down(tCtrl).other().up(tCtrl)
	r.want()
}

func TestNotchTalkRejectThirdModifier(t *testing.T) {
	r := newNotchRejectPlay(t)
	r.down(tCtrl).down(tWin).wait(50).down(tShift)
	r.want(notchRejectThirdMod)
	// Shift first, then the pair.
	r = newNotchRejectPlay(t)
	r.down(tShift).down(tCtrl).down(tWin).wait(300)
	r.expect()
	r.want(notchRejectThirdMod)
	// While talking: the slip, a cancel, not written.
	r = newNotchRejectPlay(t)
	r.down(tCtrl).down(tWin).wait(300).down(tShift)
	r.expect(notchKeyTalkStart, notchKeyTalkCancel)
	r.want()
}

func TestNotchTalkRejectSpent(t *testing.T) {
	r := newNotchRejectPlay(t)
	// Ctrl + C, then Win joins without Ctrl having come up.
	r.down(tCtrl).other().down(tWin).wait(300)
	r.expect()
	r.want(notchRejectSpent)
	// Every key up: the next press is clean again.
	r.up(tWin | tCtrl).down(tCtrl).down(tWin).wait(300)
	r.expect(notchKeyTalkStart)
	r.want(notchRejectSpent)
}

func TestNotchRejectLogIsRateLimitedAndSaysNoKey(t *testing.T) {
	var lines []string
	l := &notchRejectLog{out: func(line string) { lines = append(lines, line) }}
	at := time.Unix(1000, 0)
	l.note(notchRejectTooShort, 12, at)
	l.note(notchRejectTooShort, 30, at.Add(time.Second))
	l.note(notchRejectTooShort, 40, at.Add(2*time.Second))
	l.note(notchRejectSpent, 0, at.Add(2*time.Second))
	l.note(notchRejectNone, 0, at.Add(3*time.Second))
	l.note(notchRejectTooShort, 5, at.Add(notchRejectLogEvery+time.Second))
	if len(lines) != 3 {
		t.Fatalf("lines %q", lines)
	}
	if !strings.Contains(lines[0], "let go before the hold (held 12 ms of 150)") {
		t.Fatalf("first line %q", lines[0])
	}
	if !strings.Contains(lines[1], "already spent") {
		t.Fatalf("second line %q", lines[1])
	}
	if !strings.Contains(lines[2], "held 5 ms") || !strings.Contains(lines[2], "2 more like it") {
		t.Fatalf("third line %q", lines[2])
	}
	for _, line := range lines {
		for _, name := range []string{"ctrl", "alt", "meta", "shift", "cmd", "option", "win"} {
			if strings.Contains(strings.ToLower(line), name) {
				t.Fatalf("a line names a key (%s): %q", name, line)
			}
		}
	}
}

func TestNotchKeyboardWritesPostedTalkPairOnly(t *testing.T) {
	kb := newNotchKeyboard(notchTestPairs, nil, nil)
	var lines []string
	kb.rejects.out = func(line string) { lines = append(lines, line) }
	kb.posted(tCtrl, nil)
	kb.posted(tCtrl|tAlt, nil)
	if len(lines) != 0 {
		t.Fatalf("a posted change without the pair was written: %q", lines)
	}
	kb.posted(tCtrl|tWin, nil)
	if len(lines) != 1 || !strings.Contains(lines[0], "another program") {
		t.Fatalf("lines %q", lines)
	}
	// Posted changes are never fed to the keys.
	if kb.engine.mods != 0 {
		t.Fatal("a posted change reached the keys")
	}
}

// A filter swallows the keyboard's release of the pair and posts its own:
// the keys believe the pair is still down. The posted release is written
// down, and the keys are put right only when the keyboard itself agrees.
func TestNotchKeyboardPostedReleaseIsWrittenAndPutRightFromTheKeyboard(t *testing.T) {
	var said []notchKeyAction
	var mu sync.Mutex
	kb := newNotchKeyboard(notchTestPairs, func(a notchKeyAction) { mu.Lock(); said = append(said, a); mu.Unlock() }, nil)
	var lines []string
	kb.rejects.out = func(line string) { lines = append(lines, line) }
	kb.recovered.out = func(line string) { lines = append(lines, line) }
	kb.key(notchKeyModifiers, tCtrl|tWin)

	// The keyboard says the pair is still held (a real hold): written, not changed.
	kb.posted(0, func() (notchMods, bool, bool) { return tCtrl | tWin, false, true })
	if len(lines) != 1 || !strings.Contains(lines[0], "posted the pair's release") {
		t.Fatalf("lines %q", lines)
	}
	if kb.engine.mods != tCtrl|tWin {
		t.Fatal("the keys were changed though the keyboard says the pair is held")
	}
	// No keyboard to ask: written, not changed.
	kb.rejects.last = nil
	kb.posted(0, nil)
	if kb.engine.mods != tCtrl|tWin {
		t.Fatal("the keys were changed with no keyboard to ask")
	}
	// The keyboard says it is up: put right, and the next press is clean.
	kb.rejects.last = nil
	kb.posted(0, func() (notchMods, bool, bool) { return 0, false, true })
	if kb.engine.mods != 0 {
		t.Fatalf("the keys still believe %v is down", kb.engine.mods)
	}
	if !strings.Contains(lines[len(lines)-1], "put right") {
		t.Fatalf("the putting right was not written: %q", lines)
	}
	kb.key(notchKeyModifiers, tCtrl|tWin)
	if kb.engine.mods != tCtrl|tWin || kb.engine.spent || kb.engine.talkAt == 0 {
		t.Fatal("the next press of the pair was not taken as a fresh one")
	}
	kb.close()
}

// The audit's shape on the Mac: the first press is heard, its release is
// lost (a filter swallowed it, or the tap's queue overflowed), and the keys
// believe the pair is held for good, so no later press is heard. The
// watchdog puts the keys right from the keyboard's own state, and the next
// press starts talking again.
func TestNotchKeysWatchdogRecoversALostRelease(t *testing.T) {
	var mu sync.Mutex
	var said []notchKeyAction
	kb := newNotchKeyboard(notchTestPairs, func(a notchKeyAction) { mu.Lock(); said = append(said, a); mu.Unlock() }, nil)
	defer kb.close()
	var lines []string
	kb.recovered.out = func(line string) { lines = append(lines, line) }
	kb.rejects.out = func(string) {}
	saw := func() []notchKeyAction { mu.Lock(); defer mu.Unlock(); return append([]notchKeyAction(nil), said...) }
	waitFor := func(n int) {
		t.Helper()
		deadline := time.Now().Add(2 * time.Second)
		for len(saw()) < n {
			if time.Now().After(deadline) {
				t.Fatalf("said %v, want %d actions", saw(), n)
			}
			time.Sleep(5 * time.Millisecond)
		}
	}

	// First press, heard by the tap: talking starts.
	kb.key(notchKeyModifiers, tCtrl)
	kb.key(notchKeyModifiers, tCtrl|tWin)
	waitFor(1)
	// The release never reaches the tap. A second press therefore changes
	// nothing the tap can see: the keys still believe the pair is down.
	kb.key(notchKeyModifiers, tCtrl|tWin)
	if got := saw(); len(got) != 1 {
		t.Fatalf("said %v before the watchdog", got)
	}

	// The watchdog sees the keyboard has everything up, for long enough.
	var w notchKeysWatchdog
	at := time.Now()
	if kb.watchdogStep(&w, at, 0, false) {
		t.Fatal("put right at the first disagreement")
	}
	if kb.watchdogStep(&w, at.Add(notchKeysWatchdogAfter/2), 0, false) {
		t.Fatal("put right too soon")
	}
	if !kb.watchdogStep(&w, at.Add(notchKeysWatchdogAfter), 0, false) {
		t.Fatal("not put right after the wait")
	}
	if got := saw(); len(got) != 2 || got[1] != notchKeyTalkEnd {
		t.Fatalf("said %v, want the talking ended", got)
	}
	if len(lines) != 1 || !strings.Contains(lines[0], "talk pair coming up") {
		t.Fatalf("lines %q", lines)
	}
	// And the next press is heard.
	kb.key(notchKeyModifiers, tCtrl)
	kb.key(notchKeyModifiers, tCtrl|tWin)
	waitFor(3)
	if got := saw(); got[2] != notchKeyTalkStart {
		t.Fatalf("said %v, want talking to start again", got)
	}
}

// A tap that hears nothing at all: the watchdog alone carries a press, late
// but whole, and its release.
func TestNotchKeysWatchdogCarriesAPressTheTapNeverHeard(t *testing.T) {
	var mu sync.Mutex
	var said []notchKeyAction
	kb := newNotchKeyboard(notchTestPairs, func(a notchKeyAction) { mu.Lock(); said = append(said, a); mu.Unlock() }, nil)
	defer kb.close()
	kb.recovered.out = func(string) {}
	var w notchKeysWatchdog
	at := time.Now()
	kb.watchdogStep(&w, at, tCtrl|tWin, false)
	if !kb.watchdogStep(&w, at.Add(notchKeysWatchdogAfter), tCtrl|tWin, false) {
		t.Fatal("the press was not carried")
	}
	deadline := time.Now().Add(2 * time.Second)
	for {
		mu.Lock()
		n := len(said)
		mu.Unlock()
		if n == 1 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("talking never started")
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// While the tap and the keyboard agree, or disagree only for a moment (a
// change the tap is about to deliver), the watchdog does nothing.
func TestNotchKeysWatchdogLeavesAWorkingTapAlone(t *testing.T) {
	var w notchKeysWatchdog
	at := time.Now()
	for i := 0; i < 10; i++ {
		if w.step(at.Add(time.Duration(i)*notchKeysWatchdogEvery), tCtrl, tCtrl) {
			t.Fatal("agreement put right")
		}
	}
	if w.step(at, tCtrl|tWin, tCtrl) || w.step(at.Add(50*time.Millisecond), tCtrl|tWin, tCtrl|tWin) {
		t.Fatal("a moment's disagreement put right")
	}
	if w.step(at.Add(400*time.Millisecond), tCtrl, tCtrl|tWin) {
		t.Fatal("the clock of the earlier disagreement was kept")
	}
}
