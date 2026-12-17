package main

import (
	"os"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestNotchOtherTapsAreReadOnePerApp(t *testing.T) {
	text := "812\t107000000\t250000000\tWispr Flow\n" +
		"812\t20\t90\tWispr Flow\n" +
		"77\t300\t900\t/Applications/Thing.app/Contents/MacOS/thing\n" +
		"garbage line\n" +
		"0\t1\t1\tnobody\n" +
		"90\t12\t40\t\x1bweird\tname\n"
	taps := notchParseOtherTaps(text)
	if len(taps) != 3 {
		t.Fatalf("taps %+v", taps)
	}
	if taps[0].Name != "Wispr Flow" || taps[0].AvgUsec != 107000000 || taps[0].MaxUsec != 250000000 {
		t.Fatalf("first %+v", taps[0])
	}
	if taps[1].Name != "thing" {
		t.Fatalf("a path should be cut to its name: %+v", taps[1])
	}
	if taps[2].Name != "weirdname" {
		t.Fatalf("control characters should be dropped: %+v", taps[2])
	}
}

func TestNotchOtherTapLinesWarnOnlyWhenSlow(t *testing.T) {
	lines := notchOtherTapLines(nil)
	if len(lines) != 1 || !strings.Contains(lines[0], "no other app") {
		t.Fatalf("lines %q", lines)
	}
	lines = notchOtherTapLines([]notchOtherTap{
		{Pid: 1, Name: "Wispr Flow", AvgUsec: 107_000_000, MaxUsec: 300_000_000},
		{Pid: 2, Name: "Quick", AvgUsec: 300, MaxUsec: 2000},
	})
	want := "[notch] keys: WARNING: another app (Wispr Flow) filters modifier keys with 107 s average latency; Esc and drawing may lag (the talk and yes keys are read from the keyboard and are not affected)"
	if lines[0] != want {
		t.Fatalf("got  %q\nwant %q", lines[0], want)
	}
	if strings.Contains(lines[1], "WARNING") || !strings.Contains(lines[1], "Quick") || !strings.Contains(lines[1], "0.3 ms") {
		t.Fatalf("second %q", lines[1])
	}
}

func TestNotchTapLatencyReads(t *testing.T) {
	for usec, want := range map[float64]string{300: "0.3 ms", 50_000: "50 ms", 2_500_000: "2.5 s", 107_000_000: "107 s"} {
		if got := notchTapLatency(usec); got != want {
			t.Fatalf("%v: %q, want %q", usec, got, want)
		}
	}
}

func TestNotchOtherTapsGate(t *testing.T) {
	var g notchOtherTapsGate
	at := time.Unix(100, 0)
	if !g.due(at, false) {
		t.Fatal("the first look is due")
	}
	if g.due(at.Add(10*time.Second), false) {
		t.Fatal("a second look within the minute is not due")
	}
	if !g.due(at.Add(20*time.Second), true) {
		t.Fatal("a start is always due")
	}
	if !g.due(at.Add(81*time.Second), false) {
		t.Fatal("a minute after the last look it is due")
	}
}

// The listing is written the first time and then only when it changed: a
// filter came or went, or became slow or stopped being slow. Its numbers
// moving within that is no change (the Mac run of 17 December 2026 wrote
// "no other app filters the modifier keys" every minute for hours).
func TestNotchOtherTapsSaidOnlyOnAChange(t *testing.T) {
	var s notchOtherTapsSaid
	if lines := s.lines(nil); len(lines) != 1 || !strings.Contains(lines[0], "no other app filters") {
		t.Fatalf("the first listing is written: %q", lines)
	}
	if lines := s.lines(nil); lines != nil {
		t.Fatalf("the same listing again: %q", lines)
	}
	wispr := notchOtherTap{Pid: 10, Name: "Wispr Flow", AvgUsec: 900, MaxUsec: 4000}
	if lines := s.lines([]notchOtherTap{wispr}); len(lines) != 1 || !strings.Contains(lines[0], "Wispr Flow") {
		t.Fatalf("a filter that appeared: %q", lines)
	}
	wispr.AvgUsec, wispr.MaxUsec, wispr.Pid = 1200, 9000, 11
	if lines := s.lines([]notchOtherTap{wispr}); lines != nil {
		t.Fatalf("the same filter with other numbers (and a new pid) is no change: %q", lines)
	}
	wispr.AvgUsec = 2 * notchOtherTapSlowUsec
	if lines := s.lines([]notchOtherTap{wispr}); len(lines) != 1 || !strings.Contains(lines[0], "WARNING") {
		t.Fatalf("a filter that became slow: %q", lines)
	}
	if lines := s.lines([]notchOtherTap{wispr}); lines != nil {
		t.Fatalf("still slow: %q", lines)
	}
	if lines := s.lines(nil); len(lines) != 1 || !strings.Contains(lines[0], "no other app filters") {
		t.Fatalf("the filter went: %q", lines)
	}
}

// A tap that reads Secure Input at its notices says how many found it on;
// one that does not says nothing about it.
func TestNotchTapOffsSaysSecureInputAtTheNotice(t *testing.T) {
	var o notchTapOffs
	at := time.Unix(100, 0)
	line := o.note("esc", 0, 3, 2, at)
	if !strings.Contains(line, "3 by user input, 2 of those with Secure Event Input on at the notice") {
		t.Fatalf("line %q", line)
	}
	line = o.note("esc", 0, 2, 0, at.Add(11*time.Second))
	if !strings.Contains(line, "2 by user input, 0 of those with Secure Event Input on") {
		t.Fatalf("none of them with Secure Input is said too: %q", line)
	}
	if line := o.note("pointer", 0, 2, -1, at); strings.Contains(line, "Secure Event Input on at") {
		t.Fatalf("a tap that does not look says nothing of it: %q", line)
	}
	if line := o.note("esc", 1, 0, 0, at.Add(30*time.Second)); strings.Contains(line, "of those") {
		t.Fatalf("no switch-off by user input, nothing to say of them: %q", line)
	}
}

func TestNotchOwnTapsLineNamesEachTap(t *testing.T) {
	text := "1\t1\t" + strconv.Itoa(notchMaskFlagsChanged|notchMaskKeyDown) + "\t120\n" +
		"0\t0\t" + strconv.Itoa(notchMaskKeyDown|notchMaskKeyUp) + "\t9000\n" +
		"1\t0\t" + strconv.Itoa(notchMaskLeftDown|notchMaskMouseMoved) + "\t300\n"
	line := notchOwnTapsLine("first talk", notchParseOwnTaps(text))
	for _, want := range []string{"(first talk)", "keys (listens) on, average 0.1 ms", "esc (active) off, average 9.0 ms", "pointer (active) on"} {
		if !strings.Contains(line, want) {
			t.Fatalf("%q lacks %q", line, want)
		}
	}
	if got := notchOwnTapsLine("x", nil); !strings.Contains(got, "lists none") {
		t.Fatal(got)
	}
}

func TestNotchBeatSaysOnceWhenTheThreadStandsStill(t *testing.T) {
	var b notchBeat
	at := time.Unix(100, 0)
	if post, _ := b.tick(at, 3*time.Second); !post {
		t.Fatal("the first tick posts")
	}
	if post, late := b.tick(at.Add(time.Second), 3*time.Second); post || late != 0 {
		t.Fatal("waiting, not late yet")
	}
	if b.ran() {
		t.Fatal("not late")
	}
	b.tick(at.Add(2*time.Second), 3*time.Second)
	if _, late := b.tick(at.Add(5*time.Second), 3*time.Second); late != 3*time.Second {
		t.Fatalf("late %v", late)
	}
	if _, late := b.tick(at.Add(9*time.Second), 3*time.Second); late != 0 {
		t.Fatal("said again in the same standstill")
	}
	if !b.ran() {
		t.Fatal("running again after being late is said")
	}
	if post, _ := b.tick(at.Add(10*time.Second), 3*time.Second); !post {
		t.Fatal("posts again")
	}
}

func TestNotchTapOffsSaysWhichAndHowOftenAtABoundedRate(t *testing.T) {
	var o notchTapOffs
	at := time.Unix(100, 0)
	if line := o.note("esc", 0, 0, -1, at); line != "" {
		t.Fatalf("nothing happened and a line was written: %q", line)
	}
	line := o.note("esc", 1, 2, -1, at)
	if !strings.Contains(line, "esc tap off 3 times (1 by timeout, 2 by user input") {
		t.Fatalf("line %q", line)
	}
	if line := o.note("esc", 1, 0, -1, at.Add(time.Second)); line != "" {
		t.Fatalf("a second line within the limit: %q", line)
	}
	if line := o.note("pointer", 1, 0, -1, at.Add(time.Second)); line == "" {
		t.Fatal("another tap's first notice was held back")
	}
	line = o.note("esc", 0, 4, -1, at.Add(11*time.Second))
	if !strings.Contains(line, "off 5 times (1 by timeout, 4 by user input") {
		t.Fatalf("the held-back notice was not counted in: %q", line)
	}
}

func TestNotchSecureInputSaysChangesOnly(t *testing.T) {
	var s notchSecureInput
	if s.step(false, 0, "") != "" {
		t.Fatal("off, and off before: a line")
	}
	line := s.step(true, 412, "/Applications/Terminal.app/Contents/MacOS/Terminal")
	if !strings.Contains(line, "held by Terminal, pid 412") {
		t.Fatalf("line %q", line)
	}
	if s.step(true, 412, "Terminal") != "" {
		t.Fatal("no change, and a line")
	}
	if line := s.step(true, 9, ""); !strings.Contains(line, "held by pid 9") {
		t.Fatalf("another holder: %q", line)
	}
	if line := s.step(false, 0, ""); !strings.Contains(line, "off again") {
		t.Fatalf("line %q", line)
	}
}

// The Mac's taps cannot be built here: each one counts the system's notices
// that it was switched off, and the heartbeat writes them and Secure Input.
func TestNotchMacTapsCountTheirSwitchOffs(t *testing.T) {
	for file, counter := range map[string]string{
		"notch_keys_darwin.go":  "atomic_fetch_add(&jarvis_notch_esc_off[2], 1)",
		"notch_look_darwin.go":  "atomic_fetch_add(&jarvis_look_tap_off[",
		"notch_watch_darwin.go": "atomic_fetch_add(&jarvis_watch_tap_off[",
	} {
		raw, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(string(raw), counter) {
			t.Errorf("%s does not count its tap's switch-off notices", file)
		}
	}
	raw, err := os.ReadFile("notch_keys_darwin.go")
	if err != nil {
		t.Fatal(err)
	}
	keys := string(raw)
	if !strings.Contains(keys, "notchLogTapsAndSecureInput(now, &secure)") || !strings.Contains(keys, `CFSTR("kCGSSessionSecureInputPID")`) {
		t.Error("the heartbeat does not write the switch-offs and who holds Secure Input")
	}
}

// Notices held back within the window are written once it has passed, with
// no newer notice needed (the heartbeat asks once a second).
func TestNotchTapOffsFlushesWhatWasHeldBack(t *testing.T) {
	var o notchTapOffs
	at := time.Unix(100, 0)
	o.note("esc", 1, 0, -1, at)
	if line := o.note("esc", 0, 2, -1, at.Add(2*time.Second)); line != "" {
		t.Fatalf("within the window: %q", line)
	}
	if line := o.note("esc", 0, 0, -1, at.Add(5*time.Second)); line != "" {
		t.Fatalf("still within the window: %q", line)
	}
	line := o.note("esc", 0, 0, -1, at.Add(11*time.Second))
	if !strings.Contains(line, "off 2 times (0 by timeout, 2 by user input") {
		t.Fatalf("the held-back notices were not written once the window passed: %q", line)
	}
	if line := o.note("esc", 0, 0, -1, at.Add(30*time.Second)); line != "" {
		t.Fatalf("nothing new and a line: %q", line)
	}
}
