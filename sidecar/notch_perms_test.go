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
	w := newNotchPermWatcher(notchPermState{Accessibility: true, Screen: true}, "")
	if w.needed() {
		t.Fatal("a watch was wanted with everything given")
	}
	if !newNotchPermWatcher(notchPermState{Accessibility: true}, "").needed() || !newNotchPermWatcher(notchPermState{}, "").needed() {
		t.Fatal("no watch was wanted with something missing")
	}
}

func TestPermsNoRestartWhileNothingWasGiven(t *testing.T) {
	w := newNotchPermWatcher(notchPermState{}, "")
	at := time.Unix(1000, 0)
	for i := 0; i < 600; i++ {
		if w.seen(notchPermState{}, at.Add(time.Duration(i)*2*time.Second)) {
			t.Fatalf("started again after %d looks with nothing given", i)
		}
	}
	// What it already had at the start is no news either.
	had := newNotchPermWatcher(notchPermState{Accessibility: true}, "")
	if had.seen(notchPermState{Accessibility: true}, at.Add(time.Hour)) {
		t.Fatal("started again for a permission it had from the start")
	}
}

func TestPermsRestartAtOnceWhenBothAreGiven(t *testing.T) {
	w := newNotchPermWatcher(notchPermState{}, "")
	at := time.Unix(1000, 0)
	if w.seen(notchPermState{Accessibility: true}, at) {
		t.Fatal("started again for the first of two, at once")
	}
	if !w.seen(notchPermState{Accessibility: true, Screen: true}, at.Add(6*time.Second)) {
		t.Fatal("did not start again when the second was given")
	}
	// The one that was missing at the start, given: the same.
	one := newNotchPermWatcher(notchPermState{Accessibility: true}, "")
	if !one.seen(notchPermState{Accessibility: true, Screen: true}, at) {
		t.Fatal("did not start again when the only missing one was given")
	}
}

func TestPermsRestartForOneWhenTheOtherDoesNotFollow(t *testing.T) {
	w := newNotchPermWatcher(notchPermState{}, "")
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
	w := newNotchPermWatcher(notchPermState{}, "")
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
	if got := notchPermProbeRead("yes"); got.Screen || got.Accessibility {
		t.Errorf("a bare yes is no answer: %+v", got)
	}
}

// Looked for often at first, then seldom, but never given up on: a
// permission given an hour after the start still starts the app again.
func TestPermsLookedForForTheLifeOfTheProgram(t *testing.T) {
	if notchPermLookAfter(0) != notchPermLookOften || notchPermLookAfter(notchPermWatchFor-time.Second) != notchPermLookOften {
		t.Error("not looked for often at first")
	}
	if notchPermLookAfter(notchPermWatchFor) != notchPermLookSeldom || notchPermLookAfter(notchPermSeldomFor-time.Second) != notchPermLookSeldom {
		t.Error("not looked for seldom later on")
	}
	if notchPermLookAfter(notchPermSeldomFor) != notchPermLookRarely || notchPermLookAfter(50*time.Hour) != notchPermLookRarely {
		t.Error("not looked for rarely after the first hour")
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
		"Accessibility: missing.Accessibility && (setupAXTrusted() || fresh.Accessibility),",
		`cmd.Env = append(os.Environ(), notchProbeEnv+"="+words)`,
		"Accessibility: ask.Accessibility && setupAXTrusted(),",
		"waitQuiet(sidecarBusy.why, time.Sleep,",
		"client.RestartWith(w.restartEnv())",
	} {
		if !strings.Contains(src, want) {
			t.Errorf("notch_keys_darwin.go lacks %q", want)
		}
	}
}

// A program started again for a permission that it still reads as not
// given says so loudly and is never started again for it: no endless loop.
func TestPermsNoRestartLoopForAPermissionThatDidNotTake(t *testing.T) {
	w := newNotchPermWatcher(notchPermState{Screen: true}, "accessibility")
	if lines := notchPermStuckLines(w); len(lines) != 1 || !strings.Contains(lines[0], "WARNING") || !strings.Contains(lines[0], "Accessibility") {
		t.Fatalf("lines %q", lines)
	}
	if w.needed() {
		t.Fatal("nothing left to watch for: the one missing is the one that did not take")
	}
	at := time.Unix(100, 0)
	for i := 0; i < 5; i++ {
		if w.seen(notchPermState{Accessibility: true, Screen: true}, at.Add(time.Duration(i)*time.Minute)) {
			t.Fatal("restarted again for the permission that did not take")
		}
	}
	if m := w.missing(); m.Accessibility || m.Screen {
		t.Fatalf("still looked for: %+v", m)
	}
}

// One that did take is no reason to stop: the other is still watched for,
// and its restart is said to have been for both.
func TestPermsRestartForTheOtherCarriesTheLine(t *testing.T) {
	w := newNotchPermWatcher(notchPermState{Accessibility: true}, "accessibility")
	if len(notchPermStuckLines(w)) != 0 {
		t.Fatal("a permission that took is not stuck")
	}
	if !w.needed() || w.missing() != (notchPermState{Screen: true}) {
		t.Fatalf("the screen is still to be looked for, only it: %+v", w.missing())
	}
	if !w.seen(notchPermState{Screen: true}, time.Unix(100, 0)) {
		t.Fatal("given: start again")
	}
	// Accessibility took after the last restart: it is not carried on, so a
	// later real loss of it is never taken for a stuck one.
	if env := w.restartEnv(); env != notchRestartedForEnv+"=screen" {
		t.Fatalf("env %q", env)
	}
	if notchPermFromWords("screen, accessibility,bogus") != (notchPermState{Accessibility: true, Screen: true}) {
		t.Fatal("words not read back")
	}
}

// Only what is missing is looked for; with all given nothing is.
func TestPermsLooksOnlyForWhatIsMissing(t *testing.T) {
	w := newNotchPermWatcher(notchPermState{Screen: true}, "")
	if w.missing() != (notchPermState{Accessibility: true}) {
		t.Fatalf("missing %+v", w.missing())
	}
	if !w.seen(notchPermState{Accessibility: true}, time.Unix(1, 0)) {
		t.Fatal("both given: start again")
	}
	if w.missing() != (notchPermState{}) {
		t.Fatalf("nothing is missing, and %+v is looked for", w.missing())
	}
}

// What is stuck is carried on with what was newly given; the variable is
// taken out of the program's environment once read, so other restarts
// carry nothing.
func TestPermsLineCarriesOnlyStuckAndNew(t *testing.T) {
	w := newNotchPermWatcher(notchPermState{}, "accessibility,screen")
	if w.restartEnv() != notchRestartedForEnv+"=accessibility,screen" {
		t.Fatalf("both stuck: %q", w.restartEnv())
	}
	w = newNotchPermWatcher(notchPermState{Accessibility: true}, "")
	w.seen(notchPermState{Screen: true}, time.Unix(1, 0))
	if w.restartEnv() != notchRestartedForEnv+"=screen" {
		t.Fatalf("newly given only: %q", w.restartEnv())
	}
	raw, err := os.ReadFile("notch_keys_darwin.go")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), "restartedFor := os.Getenv(notchRestartedForEnv)\n\t_ = os.Unsetenv(notchRestartedForEnv)") {
		t.Error("the variable is not taken out of the environment once read")
	}
}
