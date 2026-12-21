package main

import (
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// When the Mac needs its tap that can keep Esc (notch_keys_esc.go): only
// while an Esc could be kept, so that plain typing never waits on Jarvis.
func TestNotchEscActiveOnlyWhileAnEscCouldBeKept(t *testing.T) {
	const now = 10_000
	cases := []struct {
		name    string
		f       notchEscFacts
		active  bool
		recheck int64
	}{
		{"nothing on the notch", notchEscFacts{}, false, 0},
		{"a claim with no lease", notchEscFacts{Claimed: true}, true, 0},
		{"a lease that stands", notchEscFacts{Claimed: true, Until: now + 500}, true, now + 501},
		{"a lease at its last moment", notchEscFacts{Claimed: true, Until: now}, true, now + 1},
		{"a lease that ran out", notchEscFacts{Claimed: true, Until: now - 1}, false, 0},
		{"a lease from before the clock", notchEscFacts{Claimed: true, Until: -1}, false, 0},
		{"a lease with no claim", notchEscFacts{Until: now + 500}, false, 0},
		{"an Esc just taken, claim over", notchEscFacts{TakenAt: now - 100}, true, now - 100 + notchEscTwiceMs + 1},
		{"the twice window at its edge", notchEscFacts{TakenAt: now - notchEscTwiceMs}, true, now + 1},
		{"the twice window over", notchEscFacts{TakenAt: now - notchEscTwiceMs - 1}, false, 0},
		{"lease and twice: the sooner", notchEscFacts{Claimed: true, Until: now + 1000, TakenAt: now - 100}, true, now - 100 + notchEscTwiceMs + 1},
		{"twice and a later lease end", notchEscFacts{Claimed: true, Until: now + 50, TakenAt: now - 100}, true, now + 51},
		{"a taken Esc still down", notchEscFacts{Held: true}, true, 0},
		{"a taken Esc down, lease over", notchEscFacts{Held: true, Claimed: true, Until: now - 5}, true, 0},
		{"the look draws a line", notchEscFacts{Look: true}, true, 0},
	}
	for _, c := range cases {
		active, recheck := notchEscActive(c.f, now)
		if active != c.active || recheck != c.recheck {
			t.Errorf("%s: active %v recheck %d, want %v %d", c.name, active, recheck, c.active, c.recheck)
		}
	}
}

// escLook is a look that says whether it would take Esc.
type escLook struct {
	takes atomic.Bool
}

func (l *escLook) Keys(bool)      {}
func (l *escLook) Esc() bool      { return false }
func (l *escLook) EscUp() bool    { return false }
func (l *escLook) TakesEsc() bool { return l.takes.Load() }
func (l *escLook) EscHeld() bool  { return false }

// A taken Esc held past the window for a second one keeps the tap on: its
// repeats and its coming up are the notch's.
func TestNotchKeyboardEscTapStaysOnWhileATakenEscIsHeld(t *testing.T) {
	kb := newNotchKeyboard(notchDefaultPairs("darwin"), nil, nil)
	kb.wantEsc(true)
	if !kb.key(notchKeyEscDown, 0) {
		t.Fatal("the claimed Esc was not kept")
	}
	kb.wantEsc(false)
	time.Sleep(notchEscTwiceMs*time.Millisecond + 50*time.Millisecond)
	if on, again := kb.escTap(); !on || again != 0 {
		t.Fatalf("a taken Esc still down past the twice window: on %v again %v", on, again)
	}
	if !kb.escRepeat() {
		t.Fatal("the repeat of a taken Esc reached the app")
	}
	kb.key(notchKeyEscUp, 0)
	if kb.escRepeat() {
		t.Fatal("a repeat with no taken Esc down was kept")
	}
}

// An Esc held since before the claim: its repeats are the app's, not a fresh
// Esc for the notch.
func TestNotchKeyboardAnEscHeldFromBeforeTheClaimIsNotTaken(t *testing.T) {
	kb := newNotchKeyboard(notchDefaultPairs("darwin"), nil, nil)
	kb.wantEsc(true)
	if kb.escRepeat() {
		t.Fatal("a repeat was kept with no Esc taken")
	}
}

// A hold of the taps (the pulse) during which Esc came up unseen: the resync
// lets go of the look's Esc as well as the keys', so the Esc tap goes out and
// the next Esc is a fresh one.
func TestNotchKeyboardResyncLetsGoOfTheLooksEscToo(t *testing.T) {
	look := newNotchLook()
	look.Use(&fakeHands{}, nil, func(map[string]any, []byte) {})
	kb := newNotchKeyboard(notchDefaultPairs("darwin"), nil, nil)
	kb.look = look
	look.Keys(true)
	look.Down(10, 10)
	for i := 0; i < 20; i++ {
		look.Move(10+i*5, 10+i*3)
	}
	if !kb.key(notchKeyEscDown, 0) {
		t.Fatal("Esc did not throw the line away")
	}
	look.Up(100, 70)
	look.Keys(false)
	// The hold: Esc came up unseen.
	kb.escResync(false)
	if look.EscHeld() {
		t.Fatal("the look still believes its Esc is down")
	}
	if on, _ := kb.escTap(); on {
		t.Fatal("the Esc tap stays on after the resync")
	}
	// Esc still down: nothing is let go.
	look.Keys(true)
	look.Down(10, 10)
	for i := 0; i < 20; i++ {
		look.Move(10+i*5, 10+i*3)
	}
	kb.key(notchKeyEscDown, 0)
	look.Up(100, 70)
	kb.escResync(true)
	if !look.EscHeld() {
		t.Fatal("an Esc still down was let go")
	}
}

// The keyboard tells the platform each time whether Esc could be kept may
// have changed: a claim, a lease, an Esc going down or up, a reset. Not for
// plain modifiers and other keys, which go by in their thousands.
func TestNotchKeyboardTellsWhenTheEscTapMayChange(t *testing.T) {
	kb := newNotchKeyboard(notchDefaultPairs("darwin"), nil, nil)
	var told atomic.Int32
	hook := func() { told.Add(1) }
	kb.escHook.Store(&hook)
	step := func(what string, do func(), want int32) {
		t.Helper()
		before := told.Load()
		do()
		if got := told.Load() - before; got != want {
			t.Errorf("%s: told %d times, want %d", what, got, want)
		}
	}
	step("a claim", func() { kb.wantEsc(true) }, 1)
	step("a lease", func() { kb.wantEscUntil(true, time.Now().Add(time.Second)) }, 1)
	step("Esc down", func() { kb.key(notchKeyEscDown, 0) }, 1)
	step("Esc up", func() { kb.key(notchKeyEscUp, 0) }, 1)
	step("a modifier", func() { kb.key(notchKeyModifiers, notchModCtrl) }, 0)
	step("another key", func() { kb.key(notchKeyOther, notchModCtrl) }, 0)
	step("a reset", func() { kb.reset() }, 1)
	step("the claim ends", func() { kb.wantEsc(false) }, 1)
}

// The whole of it through a real keyboard: what the Mac's input thread asks
// each time it is told.
func TestNotchKeyboardEscTapFollowsTheClaimTheTwiceWindowAndTheLook(t *testing.T) {
	look := &escLook{}
	kb := newNotchKeyboard(notchDefaultPairs("darwin"), nil, nil)
	kb.look = look
	if on, again := kb.escTap(); on || again != 0 {
		t.Fatalf("nothing claimed: on %v again %v", on, again)
	}
	kb.wantEscUntil(true, time.Now().Add(6*time.Second))
	on, again := kb.escTap()
	if !on || again <= 5*time.Second || again > 6*time.Second+time.Millisecond {
		t.Fatalf("a 6 s lease: on %v, ask again after %v", on, again)
	}
	// Esc taken; the page lets go of its claim at once: the tap stays for a
	// second Esc, then goes by itself.
	if !kb.key(notchKeyEscDown, 0) {
		t.Fatal("the claimed Esc was not kept")
	}
	kb.wantEsc(false)
	if on, _ := kb.escTap(); !on {
		t.Fatal("the taken Esc is still down and the tap is off")
	}
	kb.key(notchKeyEscUp, 0)
	on, again = kb.escTap()
	if !on || again <= 0 || again > notchEscTwiceMs*time.Millisecond+time.Millisecond {
		t.Fatalf("in the twice window: on %v, ask again after %v", on, again)
	}
	time.Sleep(again + 20*time.Millisecond)
	if on, again := kb.escTap(); on || again != 0 {
		t.Fatalf("after the twice window: on %v again %v", on, again)
	}
	// A line being drawn: the look's Esc.
	look.takes.Store(true)
	if on, _ := kb.escTap(); !on {
		t.Fatal("a line is drawn and the tap is off")
	}
}

// The Mac's taps cannot be built here, so their kinds are held in the text:
// the pairs are read from the keyboard's state with the permission and
// without it, no tap of the keys hears the modifiers, the watch listens
// first, and the one active key tap is switched only by the rule above, on
// the input thread.
func TestNotchMacKeyTapsListenAndKeepEscOnlyByTheRule(t *testing.T) {
	read := func(name string) string {
		raw, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		return string(raw)
	}
	keys := read("notch_keys_darwin.go")
	if strings.Contains(keys, "mask = CGEventMaskBit(kCGEventFlagsChanged)") {
		t.Error("a tap of the keys hears the modifiers again: the pairs are the keyboard state's alone")
	}
	start := keys[strings.Index(keys, "func platformNotchKeysStart"):]
	start = start[:strings.Index(start, "\n}\n")]
	if !strings.Contains(start, "notchKeysLookStart(kb, nil)") || !strings.Contains(start, "notchKeysLookStart(kb, escByTap)") ||
		!strings.Contains(keys, "escByTap.Store(false)") {
		t.Error("the pairs are not read from the keyboard's state both with the permission and without it")
	}
	if strings.Count(keys, "C.jarvis_notch_esc_set(") != 1 || !strings.Contains(keys, "on, again := kb.escTap()") {
		t.Error("the Esc tap is switched other than by the keyboard's rule")
	}
	if !strings.Contains(keys, "kb.escHook.Store(&ask)") || !strings.Contains(keys, "kb.escHook.Store(nil)") {
		t.Error("the Esc tap is not told when the rule may change, or still is after the stop")
	}
	esc := keys[strings.Index(keys, "static CGEventRef jarvis_notch_esc_callback"):]
	esc = esc[:strings.Index(esc, "\n}\n")]
	if !strings.Contains(esc, "kCGKeyboardEventAutorepeat) != 0) {\n        return goNotchKey(5, mods)") ||
		!strings.Contains(read("notch_keyboard.go"), "case notchTapEscRepeat:\n\t\treturn kb.escRepeat()") {
		t.Error("an Esc repeating is taken for a fresh one")
	}
	if !strings.Contains(read("notch_watch_darwin.go"), "kCGEventTapOptionListenOnly") {
		t.Error("the watch's tap does not try to only listen")
	}
	if strings.Count(read("notch_look_darwin.go"), "notchKeysEscAsk()") < 3 {
		t.Error("a line begun or ended does not ask the Esc tap to look again")
	}
}

func TestNotchLookTakesEscWhileALineIsUnderWayAndItsEscIsDown(t *testing.T) {
	var none *NotchLook
	if none.TakesEsc() {
		t.Fatal("no look takes Esc")
	}
	look := newNotchLook()
	look.Use(&fakeHands{}, nil, func(map[string]any, []byte) {})
	if look.TakesEsc() {
		t.Fatal("nothing drawn, and Esc is the look's")
	}
	look.Keys(true)
	look.Down(10, 10)
	for i := 0; i < 20; i++ {
		look.Move(10+i*5, 10+i*3)
	}
	if !look.TakesEsc() {
		t.Fatal("a line is drawn and Esc is not the look's")
	}
	if !look.Esc() {
		t.Fatal("Esc did not throw the line away")
	}
	look.Up(100, 70)
	if !look.TakesEsc() {
		t.Fatal("the Esc that threw the line away is still down and is not the look's")
	}
	look.EscUp()
	look.Keys(false)
	if look.TakesEsc() {
		t.Fatal("all over, and Esc is still the look's")
	}
}
