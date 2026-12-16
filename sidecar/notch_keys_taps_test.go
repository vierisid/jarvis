package main

import (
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
	want := "[notch] keys: WARNING: another app (Wispr Flow) filters modifier keys with 107 s average latency; the talk keys may not be heard"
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
