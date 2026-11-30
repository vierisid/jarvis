package main

// When the keys need a watch that can keep a key from the app in front.
//
// On a Mac the keys are heard by a tap that only listens (notch_keys_darwin.go):
// a key never waits on Jarvis. Only Esc is ever kept from the app in front,
// and only while the notch has something Esc would close, so a second tap
// that can keep Esc is put on just for then. This file says when "then" is.
// No platform in it; Windows keeps its one hook and never asks.
//
// Esc can be kept when:
//   - the page claims it (NotchService.wantEsc) and its lease, if it has one,
//     has not run out;
//   - an Esc was taken and a second within notchEscTwiceMs would make it
//     "twice", even if the first one ended the claim;
//   - an Esc that was taken is still down (its repeats and its coming up are
//     the notch's too);
//   - the look would take it: a line is being drawn, or the Esc that threw
//     one away is still down.
//
// The first two run out by themselves, with no key or word to say so: the
// rule also says when to look again.

import (
	"sync/atomic"
	"time"
)

// notchEscFacts is what the rule is told, on the engine's clock.
type notchEscFacts struct {
	// The page claims Esc, until Until (0: no lease).
	Claimed bool
	Until   int64
	// When an Esc was last taken as the first of a possible two (0: none),
	// and whether a taken Esc is still down.
	TakenAt int64
	Held    bool
	// The look would take an Esc now.
	Look bool
}

// notchEscActive says whether an Esc could be kept at now, and the moment
// after which that may change by itself (0: only a key or a word changes it).
func notchEscActive(f notchEscFacts, now int64) (active bool, recheck int64) {
	if f.Held || f.Look {
		return true, 0
	}
	soonest := func(at int64) {
		if recheck == 0 || at < recheck {
			recheck = at
		}
	}
	if f.Claimed && (f.Until == 0 || now <= f.Until) {
		active = true
		if f.Until != 0 {
			soonest(f.Until + 1)
		}
	}
	if f.TakenAt != 0 && now-f.TakenAt <= notchEscTwiceMs {
		active = true
		soonest(f.TakenAt + notchEscTwiceMs + 1)
	}
	return active, recheck
}

// notchKeysLookEsc is a look that can say whether it would take an Esc now,
// and whether an Esc it took is still believed down.
type notchKeysLookEsc interface {
	TakesEsc() bool
	EscHeld() bool
}

// escHeldAnywhere: an Esc that was taken, by the keys or by the look, is
// still believed down.
func (kb *notchKeyboard) escHeldAnywhere() bool {
	kb.mu.Lock()
	held := kb.engine.escHeld
	look := kb.look
	kb.mu.Unlock()
	if l, ok := look.(notchKeysLookEsc); ok && l.EscHeld() {
		return true
	}
	return held
}

// escRepeat is Esc repeating while held (the system's auto-repeat). It is
// kept from the app only while the Esc whose repeat it is was taken: an Esc
// held down since before the notch claimed Esc is the app's, and is not
// taken for a fresh one when the claim comes.
func (kb *notchKeyboard) escRepeat() (swallow bool) {
	return kb.escHeldAnywhere()
}

// escFacts reads the facts from the engine and the look.
func (kb *notchKeyboard) escFacts() notchEscFacts {
	kb.mu.Lock()
	e := kb.engine
	f := notchEscFacts{Claimed: e.wantEsc, Until: e.escUntil, TakenAt: e.escTaken, Held: e.escHeld}
	look := kb.look
	kb.mu.Unlock()
	if l, ok := look.(notchKeysLookEsc); ok {
		f.Look = l.TakesEsc()
	}
	return f
}

// escTap says whether the platform's watch that can keep Esc is wanted now,
// and after how long to ask again because the answer may change by itself
// (0: it will be told).
func (kb *notchKeyboard) escTap() (on bool, again time.Duration) {
	now := kb.now()
	on, at := notchEscActive(kb.escFacts(), now)
	if at != 0 {
		// Always after now: notchEscActive gives a moment past the one it read.
		again = time.Duration(at-now) * time.Millisecond
	}
	return on, again
}

// notchKeyboardEsc is the hook the platform hangs on a keyboard to hear that
// escTap may have changed. Called after the change, from whichever thread
// made it, with no lock held; it must not wait.
type notchKeyboardEsc = atomic.Pointer[func()]

// escMayChange calls the platform's hook, if it hung one.
func (kb *notchKeyboard) escMayChange() {
	if f := kb.escHook.Load(); f != nil {
		(*f)()
	}
}
