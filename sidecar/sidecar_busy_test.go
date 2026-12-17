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
	kb := &notchKeyboard{engine: newNotchKeys(notchKeyPairs{})}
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
	kb.engine.talking, kb.engine.wantEsc = false, true
	if why := kb.busy(); !strings.Contains(why, "waiting for an answer") {
		t.Fatalf("a question on the notch: %q", why)
	}
}

// Each request from the brain and the microphone's session say they are
// going on, and the keyboard does while it is watched.
func TestSidecarBusyIsToldByItsParts(t *testing.T) {
	for file, want := range map[string][]string{
		"client.go":         {"done := sidecarBusy.rpc(method)", `return "the microphone is recording"`},
		"notch_keyboard.go": {"unbusy := sidecarBusy.watch(kb.busy)"},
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
