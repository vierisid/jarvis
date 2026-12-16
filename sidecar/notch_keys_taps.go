package main

// Other programs that filter the modifier keys.
//
// On the Mac the talk keys are heard by a tap that only listens
// (notch_keys_darwin.go). Another program's ACTIVE tap on the modifiers sees
// them first and may hold them, drop them, or post them again: the Mac audit
// of December 2026 found Wispr Flow with such a tap and an average latency of
// 107 seconds, and the talk keys were heard once and then not again. The
// system lists every tap with its latency (CGGetEventTapList), so the notch
// says in its log which apps filter the modifiers, and warns when one is slow
// enough to keep the keys from being heard. Only the app's name and its
// latency are written: never a path, and nothing of what it filters.
//
// The listing is the platform's; what is said about it is here, with no
// platform in it.

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// notchOtherTap is one program with an active tap on the modifier keys.
type notchOtherTap struct {
	Pid  int
	Name string
	// The tap's average and worst time to hand an event on, in microseconds.
	AvgUsec, MaxUsec float64
}

// An average above this is slow enough to be suspicious, and is warned of.
// Latency alone does not lose a hold (a listen-only tap downstream sees the
// key going down and coming up equally late); the risk is what a filter this
// slow also does: swallow events, post its own, or get switched off by the
// system. The average is the system's own and one stuck event can inflate
// it, hence "may not be heard".
const notchOtherTapSlowUsec = 50_000

// notchParseOtherTaps reads the platform's listing: one tap a line,
// "pid<TAB>avg usec<TAB>max usec<TAB>name". A program with several taps is
// one entry, with its slowest numbers. Sorted by name.
func notchParseOtherTaps(text string) []notchOtherTap {
	byPid := map[int]*notchOtherTap{}
	for _, line := range strings.Split(text, "\n") {
		parts := strings.SplitN(line, "\t", 4)
		if len(parts) != 4 {
			continue
		}
		pid, err := strconv.Atoi(parts[0])
		if err != nil || pid <= 0 {
			continue
		}
		avg, err1 := strconv.ParseFloat(parts[1], 64)
		worst, err2 := strconv.ParseFloat(parts[2], 64)
		if err1 != nil || err2 != nil {
			continue
		}
		name := notchTapAppName(parts[3])
		if name == "" {
			name = "pid " + parts[0]
		}
		tap := byPid[pid]
		if tap == nil {
			tap = &notchOtherTap{Pid: pid, Name: name}
			byPid[pid] = tap
		}
		if avg > tap.AvgUsec {
			tap.AvgUsec = avg
		}
		if worst > tap.MaxUsec {
			tap.MaxUsec = worst
		}
	}
	taps := make([]notchOtherTap, 0, len(byPid))
	for _, tap := range byPid {
		taps = append(taps, *tap)
	}
	sort.Slice(taps, func(i, j int) bool {
		if taps[i].Name != taps[j].Name {
			return taps[i].Name < taps[j].Name
		}
		return taps[i].Pid < taps[j].Pid
	})
	return taps
}

// notchTapAppName keeps a name to one short line of printable text, and the
// last part of it should it be a path.
func notchTapAppName(name string) string {
	name = strings.TrimSpace(name)
	if i := strings.LastIndex(name, "/"); i >= 0 {
		name = name[i+1:]
	}
	name = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return -1
		}
		return r
	}, name)
	if r := []rune(name); len(r) > 64 {
		name = string(r[:64])
	}
	return name
}

// notchTapLatency writes a latency for a person: "107 s", "250 ms", "0.3 ms".
func notchTapLatency(usec float64) string {
	switch {
	case usec >= 10_000_000:
		return fmt.Sprintf("%.0f s", usec/1e6)
	case usec >= 1_000_000:
		return fmt.Sprintf("%.1f s", usec/1e6)
	case usec >= 10_000:
		return fmt.Sprintf("%.0f ms", usec/1e3)
	}
	return fmt.Sprintf("%.1f ms", usec/1e3)
}

// notchOtherTapLines is what the log is told about the listing.
func notchOtherTapLines(taps []notchOtherTap) []string {
	if len(taps) == 0 {
		return []string{"[notch] keys: no other app filters the modifier keys"}
	}
	var lines []string
	for _, tap := range taps {
		if tap.AvgUsec >= notchOtherTapSlowUsec {
			lines = append(lines, fmt.Sprintf("[notch] keys: WARNING: another app (%s) filters modifier keys with %s average latency; the talk keys may not be heard",
				tap.Name, notchTapLatency(tap.AvgUsec)))
			continue
		}
		lines = append(lines, fmt.Sprintf("[notch] keys: another app (%s) filters modifier keys (average latency %s, worst %s)",
			tap.Name, notchTapLatency(tap.AvgUsec), notchTapLatency(tap.MaxUsec)))
	}
	return lines
}

// notchOtherTapsGate keeps the listing to once at the start of each watch
// and at most once a minute after that (the system switching the tap off and
// back on can happen often while a filter is slow).
type notchOtherTapsGate struct {
	mu   sync.Mutex
	last time.Time
}

const notchOtherTapsEvery = time.Minute

func (g *notchOtherTapsGate) due(now time.Time, start bool) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !start && !g.last.IsZero() && now.Sub(g.last) < notchOtherTapsEvery {
		return false
	}
	g.last = now
	return true
}
