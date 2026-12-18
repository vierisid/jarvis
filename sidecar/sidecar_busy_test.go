package main

import (
	"os"
	"strings"
	"testing"
	"time"
)

func TestSidecarBusySaysWhatIsGoingOn(t *testing.T) {
	var b sidecarBusyState
	if why := b.why(); why != "" {
		t.Fatalf("nothing going on, and %q", why)
	}
	done := b.rpc("desktop_click")
	if why := b.why(); !strings.Contains(why, "desktop_click") {
		t.Fatalf("a running request: %q", why)
	}
	done()
	done() // twice is once
	if why := b.why(); why != "" {
		t.Fatalf("the request ended, and %q", why)
	}
	recording := true
	remove := b.watch(func() string {
		if recording {
			return "the microphone is recording"
		}
		return ""
	})
	if why := b.why(); why != "the microphone is recording" {
		t.Fatalf("why %q", why)
	}
	recording = false
	if why := b.why(); why != "" {
		t.Fatalf("stopped recording, and %q", why)
	}
	recording = true
	remove()
	if why := b.why(); why != "" {
		t.Fatalf("a part taken away still counts: %q", why)
	}
}

// The restart waits until nothing is going on, saying each new reason once.
func TestWaitQuietWaitsAndSaysEachReasonOnce(t *testing.T) {
	reasons := []string{"a", "a", "a", "b", ""}
	i := 0
	var said []string
	slept := 0
	waitQuiet(func() string { r := reasons[i]; i++; return r },
		func(time.Duration) { slept++ },
		func(why string) { said = append(said, why) })
	if i != len(reasons) || slept != 4 {
		t.Fatalf("looked %d times, slept %d", i, slept)
	}
	if strings.Join(said, ",") != "a,b" {
		t.Fatalf("said %q", said)
	}
}

// The keyboard is busy while keys are held, while talking, and while the
// notch shows something waiting for an answer (it claims Esc).
func TestNotchKeyboardBusy(t *testing.T) {
	kb := newNotchKeyboard(notchKeyPairs{}, func(notchKeyAction) {}, func() {})
	if why := kb.busy(); why != "" {
		t.Fatalf("idle keyboard: %q", why)
	}
	kb.engine.mods = 1
	if why := kb.busy(); !strings.Contains(why, "keys are held") {
		t.Fatalf("held: %q", why)
	}
	kb.engine.mods, kb.engine.talking = 0, true
	if why := kb.busy(); !strings.Contains(why, "keys are held") {
		t.Fatalf("talking: %q", why)
	}
	kb.engine.talking = false
	kb.wantEscUntil(true, time.Time{})
	if why := kb.busy(); !strings.Contains(why, "waiting for an answer") {
		t.Fatalf("a question on the notch: %q", why)
	}
	// Hidden or stalled, the service gives the keys no claim at all.
	kb.wantEscUntil(false, time.Time{})
	if why := kb.busy(); why != "" {
		t.Fatalf("no claim: %q", why)
	}
}

// A claim whose lease ran out (the page stopped saying it) holds nothing.
func TestNotchKeyboardBusyHonoursTheLease(t *testing.T) {
	kb := newNotchKeyboard(notchKeyPairs{}, func(notchKeyAction) {}, func() {})
	now := kb.start.Add(time.Minute)
	kb.wantEscUntil(true, now.Add(6*time.Second))
	if why := kb.busyAt(now); !strings.Contains(why, "waiting for an answer") {
		t.Fatalf("within the lease: %q", why)
	}
	if why := kb.busyAt(now.Add(7 * time.Second)); why != "" {
		t.Fatalf("the lease ran out, and %q", why)
	}
}

// Something left on the notch holds a restart for notchBusySheetMax at most,
// and the count starts again once it is gone.
func TestNotchKeyboardBusySheetHasACeiling(t *testing.T) {
	kb := newNotchKeyboard(notchKeyPairs{}, func(notchKeyAction) {}, func() {})
	kb.wantEscUntil(true, time.Time{})
	at := kb.start.Add(time.Second)
	if kb.busyAt(at) == "" || kb.busyAt(at.Add(notchBusySheetMax-time.Second)) == "" {
		t.Fatal("not held within the ceiling")
	}
	if why := kb.busyAt(at.Add(notchBusySheetMax)); why != "" {
		t.Fatalf("held past the ceiling: %q", why)
	}
	kb.wantEscUntil(false, time.Time{})
	if kb.busyAt(at.Add(notchBusySheetMax+time.Second)) != "" {
		t.Fatal("gone, and held")
	}
	kb.wantEscUntil(true, time.Time{})
	if kb.busyAt(at.Add(notchBusySheetMax+2*time.Second)) == "" {
		t.Fatal("a new one is not held")
	}
}

// Each request from the brain and the microphone's session say they are
// going on, and the keyboard does while it is watched.
func TestSidecarBusyIsToldByItsParts(t *testing.T) {
	for file, want := range map[string][]string{
		"client.go":         {"done := sidecarBusy.rpc(method)", "return sidecarBusyRecording"},
		"notch_keyboard.go": {"unbusy := sidecarBusy.watch(kb.busy)", "return sidecarBusyTalking", "return sidecarBusyKeys"},
	} {
		raw, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		for _, w := range want {
			if !strings.Contains(string(raw), w) {
				t.Errorf("%s lacks %q", file, w)
			}
		}
	}
}

// Past the most it waits, a recording or a talk going on is still waited
// for: the restart never throws a sentence away. Another reason then still
// ends the wait.
func TestWaitQuietNeverCutsATalkPastTheCap(t *testing.T) {
	steps := int(sidecarQuietWaitMost/sidecarQuietLookEvery) + 30
	looks := 0
	busy := func() string {
		looks++
		switch {
		case looks <= steps:
			return sidecarBusyRecording
		case looks <= steps+5:
			return sidecarBusyTalking
		}
		return "a request from the brain is running (desktop_watch)"
	}
	waited, still := waitQuiet(busy, func(time.Duration) {}, func(string) {})
	if looks != steps+6 || still != "a request from the brain is running (desktop_watch)" {
		t.Fatalf("looked %d times (want %d), still %q", looks, steps+6, still)
	}
	if waited <= sidecarQuietWaitMost {
		t.Errorf("waited %v", waited)
	}
	// A recording that ends past the cap: the moment came.
	looks = 0
	if _, still := waitQuiet(func() string {
		looks++
		if looks <= steps {
			return sidecarBusyRecording
		}
		return ""
	}, func(time.Duration) {}, func(string) {}); still != "" {
		t.Errorf("still %q", still)
	}
}

// A talk is told apart from other keys held. Only the talk outlasts the
// cap: a modifier held while typing, or one read as down for good, ends the
// wait at sidecarQuietWaitMost like any other reason.
func TestWaitQuietAHeldModifierExpiresAtTheCap(t *testing.T) {
	kb := newNotchKeyboard(notchKeyPairs{}, func(notchKeyAction) {}, func() {})
	now := kb.start.Add(time.Minute)
	kb.mu.Lock()
	kb.engine.mods = 1
	kb.mu.Unlock()
	if why := kb.busyAt(now); why != sidecarBusyKeys {
		t.Fatalf("a held modifier: %q", why)
	}
	kb.mu.Lock()
	kb.engine.talking = true
	kb.mu.Unlock()
	if why := kb.busyAt(now); why != sidecarBusyTalking {
		t.Fatalf("a talk: %q", why)
	}
	if sidecarBusyEndsByItself(sidecarBusyKeys) || !sidecarBusyEndsByItself(sidecarBusyTalking) || !sidecarBusyEndsByItself(sidecarBusyRecording) {
		t.Fatal("which reasons outlast the cap")
	}
	waited, still := waitQuiet(func() string { return sidecarBusyKeys }, func(time.Duration) {}, func(string) {})
	if still != sidecarBusyKeys || waited != sidecarQuietWaitMost {
		t.Errorf("a modifier held for good: waited %v, still %q", waited, still)
	}
}
