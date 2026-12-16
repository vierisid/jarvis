package main

import (
	"strings"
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
	// While talking: a cancel, said the same way.
	r = newNotchRejectPlay(t)
	r.down(tCtrl).down(tWin).wait(300).other()
	r.expect(notchKeyTalkStart, notchKeyTalkCancel)
	r.want(notchRejectOtherKey)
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
	// While talking: the slip.
	r = newNotchRejectPlay(t)
	r.down(tCtrl).down(tWin).wait(300).down(tShift)
	r.expect(notchKeyTalkStart, notchKeyTalkCancel)
	r.want(notchRejectThirdMod)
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
	kb.posted(tCtrl)
	kb.posted(tCtrl | tAlt)
	if len(lines) != 0 {
		t.Fatalf("a posted change without the pair was written: %q", lines)
	}
	kb.posted(tCtrl | tWin)
	if len(lines) != 1 || !strings.Contains(lines[0], "another program") {
		t.Fatalf("lines %q", lines)
	}
	// Posted changes are never fed to the keys.
	if kb.engine.mods != 0 {
		t.Fatal("a posted change reached the keys")
	}
}
