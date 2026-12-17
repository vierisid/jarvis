package main

// Other programs that filter the modifier keys.
//
// Another program's ACTIVE tap on the keys sees them before the notch's taps
// and may hold them, drop them, or post them again: the Mac audit of December
// 2026 found Wispr Flow (and its Companion, which keeps running after Wispr
// Flow is quit) with such a tap and average latencies of seconds to 107
// seconds, and a tap that heard the talk keys heard them once and then not
// again (also, later, with every Wispr process quit: the cause is not
// established). The talk and yes keys are now read from the keyboard's own
// state (notch_keys_poll.go), which no filter stands in front of; the taps
// that are left, for keeping Esc from the app in front and for the pointer
// while drawing, are still behind such a filter. The system lists every tap
// with its latency (CGGetEventTapList), so the notch says in its log which
// apps filter the modifiers, and warns when one is slow enough that Esc and
// drawing may lag. Only the app's name and its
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
// it, hence "may".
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
			lines = append(lines, fmt.Sprintf("[notch] keys: WARNING: another app (%s) filters modifier keys with %s average latency; Esc and drawing may lag (the talk and yes keys are read from the keyboard and are not affected)",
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

// notchOwnTap is one of this program's own taps, as the system lists it.
type notchOwnTap struct {
	Enabled bool
	Listens bool   // listen-only, as opposed to active
	Mask    uint64 // the events it is for (CGEventMask)
	AvgUsec float64
}

// Event type bits of CGEventMask (CGEventType numbers).
const (
	notchMaskLeftDown     = 1 << 1
	notchMaskMouseMoved   = 1 << 5
	notchMaskKeyDown      = 1 << 10
	notchMaskKeyUp        = 1 << 11
	notchMaskFlagsChanged = 1 << 12
)

// notchParseOwnTaps reads "enabled<TAB>listens<TAB>mask<TAB>avg usec" lines.
func notchParseOwnTaps(text string) []notchOwnTap {
	var taps []notchOwnTap
	for _, line := range strings.Split(text, "\n") {
		parts := strings.Split(line, "\t")
		if len(parts) != 4 {
			continue
		}
		mask, err1 := strconv.ParseUint(parts[2], 10, 64)
		avg, err2 := strconv.ParseFloat(parts[3], 64)
		if err1 != nil || err2 != nil {
			continue
		}
		taps = append(taps, notchOwnTap{Enabled: parts[0] == "1", Listens: parts[1] == "1", Mask: mask, AvgUsec: avg})
	}
	return taps
}

// notchOwnTapsLine is one line for the log: each of this program's taps, by
// what it is for, whether the system has it on, and how slow it is.
func notchOwnTapsLine(when string, taps []notchOwnTap) string {
	if len(taps) == 0 {
		return "[notch] keys: our taps (" + when + "): the system lists none"
	}
	var parts []string
	for _, tap := range taps {
		name := "other"
		switch {
		case tap.Mask&notchMaskFlagsChanged != 0:
			name = "keys"
		case tap.Mask&(notchMaskKeyDown|notchMaskKeyUp) != 0:
			name = "esc"
		case tap.Mask&(notchMaskLeftDown|notchMaskMouseMoved) != 0:
			name = "pointer"
		}
		kind := "active"
		if tap.Listens {
			kind = "listens"
		}
		state := "off"
		if tap.Enabled {
			state = "on"
		}
		parts = append(parts, fmt.Sprintf("%s (%s) %s, average %s", name, kind, state, notchTapLatency(tap.AvgUsec)))
	}
	sort.Strings(parts)
	return "[notch] keys: our taps (" + when + "): " + strings.Join(parts, "; ")
}

// notchBeat watches that a thread runs: a job is put on it, and when the job
// has not run within the limit, that is said once, and said again when it
// runs. For the Mac's input thread, which serves the taps (the pulse watches
// only the main thread).
type notchBeat struct {
	mu       sync.Mutex
	posted   time.Time // when the job now waiting was put on the thread
	pending  bool
	reported bool
}

// tick is the watcher's look. post: put a job on the thread now. late: the
// job waiting has not run for this long (said once per standstill).
func (b *notchBeat) tick(now time.Time, limit time.Duration) (post bool, late time.Duration) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if !b.pending {
		b.pending, b.posted = true, now
		return true, 0
	}
	if waited := now.Sub(b.posted); waited >= limit && !b.reported {
		b.reported = true
		return false, waited
	}
	return false, 0
}

// ran is the job running on the thread. It reports whether the thread had
// been said to stand still.
func (b *notchBeat) ran() (wasLate bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	wasLate = b.reported
	b.pending, b.reported = false, false
	return wasLate
}
