package main

import (
	"strings"
	"time"
)

// When the desktop app starts itself again for a permission, on macOS.
//
// macOS gives a program the Accessibility and the Screen Recording
// permissions only in System Settings, and what was given takes effect when
// the program starts: the keyboard tap, the pointer's watch and the screen's
// picture are all set up once, at the start. So a person who gave both still
// had a Jarvis that could do none of it until they found out that it had to
// be quit and started by hand. The first Mac user's words, on the run where
// the permissions took for the first time (19 November 2026): "we need to do
// it in a way that Jarvis makes you do all of the different requests for
// accessibility and then restarts itself, for Mac at least."
//
// So the app asks for both when it starts without them, watches for the
// answer, and starts itself again when there is nothing left to wait for.
// This file is the deciding, with no platform in it; the asking and the
// watching are in notch_keys_darwin.go.

const (
	// How long one that was given stands alone before the app starts again
	// without the other. Long enough to go on to the second switch in System
	// Settings, short enough that a person who only gives one is not left
	// with a Jarvis that cannot use it.
	notchPermSettle = 40 * time.Second
	// How long the answer is looked for often after a start. After that the
	// person has gone on to other things, and it is looked for seldom: a
	// permission given an hour later still starts the app again (until
	// December 2026 the watch ended here, and one given later did nothing).
	// Each look may start a small program (the probe), so the looks thin
	// out: often while the person is likely still in System Settings,
	// seldom for the rest of the first hour, rarely after that.
	notchPermWatchFor   = 20 * time.Minute
	notchPermLookOften  = 3 * time.Second
	notchPermLookSeldom = 30 * time.Second
	notchPermSeldomFor  = time.Hour
	notchPermLookRarely = 5 * time.Minute
)

// notchPermLookAfter is how long to wait before the next look, this long
// after the start.
func notchPermLookAfter(sinceStart time.Duration) time.Duration {
	switch {
	case sinceStart < notchPermWatchFor:
		return notchPermLookOften
	case sinceStart < notchPermSeldomFor:
		return notchPermLookSeldom
	}
	return notchPermLookRarely
}

// The environment variable that tells a program started again for a
// permission which ones it was for: "accessibility,screen". It is handed on
// to every restart after it, so it holds for the whole line of programs.
const notchRestartedForEnv = "JARVIS_RESTARTED_FOR"

// notchPermWords is a state's given permissions as the variable holds them.
func notchPermWords(s notchPermState) string {
	var words []string
	if s.Accessibility {
		words = append(words, "accessibility")
	}
	if s.Screen {
		words = append(words, "screen")
	}
	return strings.Join(words, ",")
}

// notchPermFromWords reads the variable (or a probe's question). Unknown
// words are passed over.
func notchPermFromWords(v string) notchPermState {
	var s notchPermState
	for _, word := range strings.Split(v, ",") {
		switch strings.TrimSpace(word) {
		case "accessibility":
			s.Accessibility = true
		case "screen":
			s.Screen = true
		}
	}
	return s
}

// What a program started only to answer (platformPermissionProbe) says:
// "accessibility=yes screen=no". A program that is already running is not
// told of a permission given since it started: on newer macOS neither
// answer changes in a running program (the screen's never did; the
// Accessibility one stopped changing, and the app then never started again
// after the person switched Jarvis on: the Mac run of 17 December 2026). So
// both are asked of a new one each time.
func notchPermProbeAnswer(s notchPermState) string {
	word := func(b bool) string {
		if b {
			return "yes"
		}
		return "no"
	}
	return "accessibility=" + word(s.Accessibility) + " screen=" + word(s.Screen)
}

// notchPermProbeRead reads what the probe said. Anything not said as "yes"
// is no: a probe that failed is not a permission given.
func notchPermProbeRead(out string) notchPermState {
	var s notchPermState
	for _, field := range strings.Fields(out) {
		switch field {
		case "accessibility=yes":
			s.Accessibility = true
		case "screen=yes":
			s.Screen = true
		}
	}
	return s
}

// notchPermState is what macOS allows this program now.
type notchPermState struct {
	Accessibility bool
	Screen        bool
}

func (s notchPermState) all() bool { return s.Accessibility && s.Screen }

// notchPermWatcher follows what has been given since the app started.
type notchPermWatcher struct {
	// What was allowed when the app started: only what came since then is a
	// reason to start again.
	start notchPermState
	last  notchPermState
	// When something was last given. Zero while nothing has been.
	changedAt time.Time
	// What the programs before this one were started again for
	// (notchRestartedForEnv), and of that, what this one still does not
	// have: no restart is ever made for those again. A program started
	// again for a permission that it still reads as not given would
	// otherwise be started again, and again, for ever.
	restartedFor notchPermState
	stuck        notchPermState
}

// newNotchPermWatcher takes what this program has at its start, and what
// the programs before it were started again for (the variable's words).
func newNotchPermWatcher(start notchPermState, restartedFor string) *notchPermWatcher {
	before := notchPermFromWords(restartedFor)
	return &notchPermWatcher{
		start: start, last: start, restartedFor: before,
		stuck: notchPermState{
			Accessibility: before.Accessibility && !start.Accessibility,
			Screen:        before.Screen && !start.Screen,
		},
	}
}

// done says whether there is nothing left to wait for: each is given, or
// stuck (no restart is made for it).
func (w *notchPermWatcher) done(s notchPermState) bool {
	return (s.Accessibility || w.stuck.Accessibility) && (s.Screen || w.stuck.Screen)
}

// needed says whether there is anything to watch for at all.
func (w *notchPermWatcher) needed() bool { return !w.done(w.start) }

// missing is what is still to be looked for: not given and not stuck.
func (w *notchPermWatcher) missing() notchPermState {
	return notchPermState{
		Accessibility: !w.last.Accessibility && !w.stuck.Accessibility,
		Screen:        !w.last.Screen && !w.stuck.Screen,
	}
}

// restartEnv is what the next program is told it was started for: what was
// given since this one started, and what is stuck here. Not what the
// programs before it were started for and did take: one step of memory is
// all the loop needs, and a permission that took and is lost later (an
// update re-signs the app) must count as never given, not as stuck, or it
// would never start the app again. The caller takes the variable out of its
// own environment once read (notchWatchPermissions), so a restart of
// another kind (an update, the settings) carries nothing.
func (w *notchPermWatcher) restartEnv() string {
	return notchRestartedForEnv + "=" + notchPermWords(notchPermState{
		Accessibility: w.stuck.Accessibility || (w.last.Accessibility && !w.start.Accessibility),
		Screen:        w.stuck.Screen || (w.last.Screen && !w.start.Screen),
	})
}

// seen takes the newest answer and says whether to start again now.
//
// A permission never counts as taken back here: one that reads "no" after it
// read "yes" is a reading that failed, not a person who changed their mind in
// the last seconds, and starting again for it would be for nothing.
func (w *notchPermWatcher) seen(now notchPermState, at time.Time) (restart bool) {
	// A stuck one is not looked at: it read as given before the last
	// restart, and not after it.
	merged := notchPermState{
		Accessibility: w.last.Accessibility || (now.Accessibility && !w.stuck.Accessibility),
		Screen:        w.last.Screen || (now.Screen && !w.stuck.Screen),
	}
	if merged != w.last {
		w.last = merged
		w.changedAt = at
	}
	if w.changedAt.IsZero() {
		return false
	}
	// Everything is given (or stuck): nothing more to wait for.
	if w.done(w.last) {
		return true
	}
	// One is given and the other has not followed.
	return at.Sub(w.changedAt) >= notchPermSettle
}

// notchPermStuckLines is what the log is told, loudly, about a permission
// this program was started again for and still does not have: macOS lists
// it as on and does not honour it for this program (the third run on a real
// Mac, 19 November 2026, was such a case). No restart is made for it again.
func notchPermStuckLines(w *notchPermWatcher) []string {
	var lines []string
	for _, p := range []struct {
		name  string
		stuck bool
	}{{"Accessibility", w.stuck.Accessibility}, {"Screen Recording", w.stuck.Screen}} {
		if !p.stuck {
			continue
		}
		lines = append(lines, "[notch] permissions: WARNING: Jarvis was started again because macOS allowed "+p.name+
			", and it still reads as not allowed. macOS lists it as on and does not honour it for this program "+
			"(often a rebuild with another signature): switch Jarvis off and on again under "+p.name+
			" in System Settings, Privacy & Security, or remove it there and start Jarvis again. "+
			"Jarvis will not start itself again for it.")
	}
	return lines
}
