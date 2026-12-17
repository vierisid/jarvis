package main

import (
	"os"
	"strings"
	"testing"
	"time"
)

// The sixth run on a real Mac (19 November 2026): the permissions took for the
// first time, and each needed Jarvis to be quit and started by hand before it
// did anything.

func TestPermsNothingToWatchWhenAllIsGivenAtTheStart(t *testing.T) {
	w := newNotchPermWatcher(notchPermState{Accessibility: true, Screen: true})
	if w.needed() {
		t.Fatal("a watch was wanted with everything given")
	}
	if !newNotchPermWatcher(notchPermState{Accessibility: true}).needed() || !newNotchPermWatcher(notchPermState{}).needed() {
		t.Fatal("no watch was wanted with something missing")
	}
}

func TestPermsNoRestartWhileNothingWasGiven(t *testing.T) {
	w := newNotchPermWatcher(notchPermState{})
	at := time.Unix(1000, 0)
	for i := 0; i < 600; i++ {
		if w.seen(notchPermState{}, at.Add(time.Duration(i)*2*time.Second)) {
			t.Fatalf("started again after %d looks with nothing given", i)
		}
	}
	// What it already had at the start is no news either.
	had := newNotchPermWatcher(notchPermState{Accessibility: true})
	if had.seen(notchPermState{Accessibility: true}, at.Add(time.Hour)) {
		t.Fatal("started again for a permission it had from the start")
	}
}

func TestPermsRestartAtOnceWhenBothAreGiven(t *testing.T) {
	w := newNotchPermWatcher(notchPermState{})
	at := time.Unix(1000, 0)
	if w.seen(notchPermState{Accessibility: true}, at) {
		t.Fatal("started again for the first of two, at once")
	}
	if !w.seen(notchPermState{Accessibility: true, Screen: true}, at.Add(6*time.Second)) {
		t.Fatal("did not start again when the second was given")
	}
	// The one that was missing at the start, given: the same.
	one := newNotchPermWatcher(notchPermState{Accessibility: true})
	if !one.seen(notchPermState{Accessibility: true, Screen: true}, at) {
		t.Fatal("did not start again when the only missing one was given")
	}
}

func TestPermsRestartForOneWhenTheOtherDoesNotFollow(t *testing.T) {
	w := newNotchPermWatcher(notchPermState{})
	at := time.Unix(1000, 0)
	w.seen(notchPermState{Accessibility: true}, at)
	if w.seen(notchPermState{Accessibility: true}, at.Add(notchPermSettle-time.Second)) {
		t.Fatal("did not wait for the second")
	}
	if !w.seen(notchPermState{Accessibility: true}, at.Add(notchPermSettle)) {
		t.Fatal("never started again for the one that was given")
	}
}

func TestPermsAReadingThatFailsIsNotAPermissionTakenBack(t *testing.T) {
	w := newNotchPermWatcher(notchPermState{})
	at := time.Unix(1000, 0)
	w.seen(notchPermState{Screen: true}, at)
	// The next look could not read the screen's answer.
	if w.seen(notchPermState{}, at.Add(2*time.Second)) {
		t.Fatal("started again at once")
	}
	if !w.seen(notchPermState{Accessibility: true}, at.Add(4*time.Second)) {
		t.Fatal("the one given before was forgotten: both are given now")
	}
}

// The probe says both permissions as a new program sees them, and anything
// not said as yes is no.
func TestPermsProbeSaysBothAndReadsBack(t *testing.T) {
	for _, s := range []notchPermState{{}, {Accessibility: true}, {Screen: true}, {Accessibility: true, Screen: true}} {
		if got := notchPermProbeRead(notchPermProbeAnswer(s)); got != s {
			t.Errorf("%+v came back as %+v", s, got)
		}
	}
	if got := notchPermProbeRead(""); got.Accessibility || got.Screen {
		t.Errorf("a probe that said nothing gave %+v", got)
	}
	if got := notchPermProbeRead("yes"); !got.Screen || got.Accessibility {
		t.Errorf("the older screen-only answer read as %+v", got)
	}
}

// Looked for often at first, then seldom, but never given up on: a
// permission given an hour after the start still starts the app again.
func TestPermsLookedForForTheLifeOfTheProgram(t *testing.T) {
	if notchPermLookAfter(0) != notchPermLookOften || notchPermLookAfter(notchPermWatchFor-time.Second) != notchPermLookOften {
		t.Error("not looked for often at first")
	}
	if notchPermLookAfter(notchPermWatchFor) != notchPermLookSeldom || notchPermLookAfter(5*time.Hour) != notchPermLookSeldom {
		t.Error("not looked for seldom later on")
	}
}

// The Mac's part cannot be built here. A running program on newer macOS is
// not told that Accessibility was given, so the watch must ask a new program
// for it as it does for the screen, and the probe must answer both.
func TestPermsMacWatchAsksANewProgramForAccessibility(t *testing.T) {
	raw, err := os.ReadFile("notch_keys_darwin.go")
	if err != nil {
		t.Fatal(err)
	}
	src := string(raw)
	for _, want := range []string{
		"Accessibility: setupAXTrusted() || fresh.Accessibility,",
		`cmd.Env = append(os.Environ(), notchProbeEnv+"=all")`,
		`case "all":` + "\n\t\tos.Stdout.WriteString(notchPermProbeAnswer(",
		"time.Sleep(notchPermLookAfter(since))",
	} {
		if !strings.Contains(src, want) {
			t.Errorf("notch_keys_darwin.go lacks %q", want)
		}
	}
}
