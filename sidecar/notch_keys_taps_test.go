package main

import (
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
