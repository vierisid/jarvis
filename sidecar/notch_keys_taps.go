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

// notchOtherTapsSaid writes the listing only when what it says changed: the
// first time, and when a filter appears or goes, or crosses the line between
// slow and not (notchOtherTapSlowUsec). The listing is looked at once a
// minute while the system keeps switching our tap off, and the same "no
// other app filters the modifier keys" every minute for the life of the
// program said nothing (the Mac run of 17 December 2026). A filter's numbers
// moving within its class is not a change.
type notchOtherTapsSaid struct {
	mu   sync.Mutex
	said bool
	last string
}

// notchOtherTapsState is what counts as the listing's state: each app by
// name, and whether it is slow.
func notchOtherTapsState(taps []notchOtherTap) string {
	parts := make([]string, 0, len(taps))
	for _, tap := range taps {
		class := "ok"
		if tap.AvgUsec >= notchOtherTapSlowUsec {
			class = "slow"
		}
		parts = append(parts, tap.Name+"\x00"+class)
	}
	sort.Strings(parts)
	return strings.Join(parts, "\x01")
}

// lines gives the lines to write for this listing, or none when it says what
// the last one written said.
func (s *notchOtherTapsSaid) lines(taps []notchOtherTap) []string {
	state := notchOtherTapsState(taps)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.said && state == s.last {
		return nil
	}
	s.said, s.last = true, state
	return notchOtherTapLines(taps)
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

// notchTapOffs counts the system's notices that one of the notch's taps was
// switched off: by timeout (a callback, ours or a filter's ahead of it, took
// too long) or by user input (Secure Event Input went on, among others). The
// tap is switched back on each time, but a tap the system keeps switching off
// hears little, and the next Mac run is to show which and how often. At most
// one line per tap per notchRejectLogEvery, with the counts since its last
// line.
//
// For a tap that can say so, a switch-off by user input also says whether
// Secure Event Input was on at that very notice. The once-a-second look at
// Secure Input (notchSecureInput) misses an app that turns it on and off
// again within the second, which is what a run with Wispr Flow Companion
// looked like (17 December 2026): switch-offs by user input every few
// seconds and no Secure Input line at all.
type notchTapOffs struct {
	mu      sync.Mutex
	last    map[string]time.Time
	pending map[string][3]int
	// Taps whose callback reads Secure Input at the notice.
	readsSecure map[string]bool
}

// note adds counts for tap (seen since the last call) and gives the line to
// write now, if any. secure is how many of the userInput notices found
// Secure Event Input on, or -1 when the tap does not look.
func (o *notchTapOffs) note(tap string, timeouts, userInput, secure int, now time.Time) string {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.last == nil {
		o.last, o.pending, o.readsSecure = map[string]time.Time{}, map[string][3]int{}, map[string]bool{}
	}
	p := o.pending[tap]
	p[0] += timeouts
	p[1] += userInput
	if secure >= 0 {
		p[2] += secure
		o.readsSecure[tap] = true
	}
	o.pending[tap] = p
	// Called once a second with or without new notices, so counts held
	// back within the window are written once it has passed.
	if p[0]+p[1] == 0 {
		return ""
	}
	if last, ok := o.last[tap]; ok && now.Sub(last) < notchRejectLogEvery {
		return ""
	}
	o.last[tap] = now
	delete(o.pending, tap)
	secureSaid := ""
	if o.readsSecure[tap] && p[1] > 0 {
		secureSaid = fmt.Sprintf(", %d of those with Secure Event Input on at the notice", p[2])
	}
	return fmt.Sprintf("[notch] keys: the system switched our %s tap off %d times (%d by timeout, %d by user input%s) since the last such line; it was switched back on",
		tap, p[0]+p[1], p[0], p[1], secureSaid)
}

// notchSecureInput follows Secure Event Input: while it is on, no tap hears
// keys (the talk and yes keys, read from the keyboard's state, still work).
type notchSecureInput struct {
	on  bool
	pid int
}

// step takes a look (on, and the pid and app name holding it) and gives the
// line to write, if it changed. Only the app's name and pid: nothing typed.
func (s *notchSecureInput) step(on bool, pid int, name string) string {
	if on == s.on && (!on || pid == s.pid) {
		return ""
	}
	s.on, s.pid = on, pid
	if !on {
		return "[notch] keys: Secure Event Input is off again"
	}
	who := "an app the system does not name"
	if pid > 0 {
		who = fmt.Sprintf("pid %d", pid)
		if n := notchTapAppName(name); n != "" {
			who = fmt.Sprintf("%s, pid %d", n, pid)
		}
	}
	return "[notch] keys: Secure Event Input is on (held by " + who + "): taps hear no keys meanwhile, so Esc is not kept; the talk and yes keys are read from the keyboard"
}
