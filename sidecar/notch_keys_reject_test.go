package main

import (
	"strings"
	"sync"
	"testing"
	"time"
)

// rejected plays keys and collects every reason a talk press was not taken.
type notchRejectPlay struct {
	*notchKeyPlay
	reasons []notchTalkReject
	held    []int64
}

func newNotchRejectPlay(t *testing.T) *notchRejectPlay {
	r := &notchRejectPlay{notchKeyPlay: newNotchKeyPlay(t)}
	return r
}

func (r *notchRejectPlay) feed(ev notchKeyEvent) {
	v := r.k.Feed(ev)
	r.take(v)
	if v.Rejected != notchRejectNone {
		r.reasons = append(r.reasons, v.Rejected)
		r.held = append(r.held, v.HeldMs)
	}
}

func (r *notchRejectPlay) down(m notchMods) *notchRejectPlay {
	r.mods |= m
	r.feed(notchKeyEvent{Kind: notchKeyModifiers, Mods: r.mods, At: r.now})
	return r
}

func (r *notchRejectPlay) up(m notchMods) *notchRejectPlay {
	r.mods &^= m
	r.feed(notchKeyEvent{Kind: notchKeyModifiers, Mods: r.mods, At: r.now})
	return r
}

func (r *notchRejectPlay) other() *notchRejectPlay {
	r.feed(notchKeyEvent{Kind: notchKeyOther, Mods: r.mods, At: r.now})
	return r
}

func (r *notchRejectPlay) wait(ms int64) *notchRejectPlay {
	r.notchKeyPlay.wait(ms)
	return r
}

func (r *notchRejectPlay) want(reasons ...notchTalkReject) {
	r.t.Helper()
	if len(reasons) != len(r.reasons) {
		r.t.Fatalf("reasons %v, want %v", r.reasons, reasons)
	}
	for i := range reasons {
		if reasons[i] != r.reasons[i] {
			r.t.Fatalf("reasons %v, want %v", r.reasons, reasons)
		}
	}
}

func TestNotchTalkRejectNothingWhenTalkingWorks(t *testing.T) {
	r := newNotchRejectPlay(t)
	r.down(tCtrl).wait(20).down(tWin).wait(400).up(tWin).wait(10).up(tCtrl)
	r.expect(notchKeyTalkStart, notchKeyTalkEnd)
	r.want()
}

func TestNotchTalkRejectLetGoBeforeTheHold(t *testing.T) {
	r := newNotchRejectPlay(t)
	r.down(tCtrl).wait(20).down(tWin).wait(80).up(tWin).wait(10).up(tCtrl)
	r.want(notchRejectTooShort)
	if r.held[0] != 80 {
		t.Fatalf("held %d ms, want 80", r.held[0])
	}
	// Both keys coming up in the same event (a filter that batches them).
	r = newNotchRejectPlay(t)
	r.down(tCtrl | tWin).wait(3).up(tCtrl | tWin)
	r.want(notchRejectTooShort)
	if r.held[0] != 3 {
		t.Fatalf("held %d ms, want 3", r.held[0])
	}
}

func TestNotchTalkRejectAnotherKey(t *testing.T) {
	r := newNotchRejectPlay(t)
	r.down(tCtrl).down(tWin).wait(50).other().wait(300).up(tWin | tCtrl)
	r.expect()
	r.want(notchRejectOtherKey)
	// While talking it is a cancel (a slip, or Esc throwing a line away),
	// not a press that was not heard: nothing is written.
	r = newNotchRejectPlay(t)
	r.down(tCtrl).down(tWin).wait(300).other()
	r.expect(notchKeyTalkStart, notchKeyTalkCancel)
	r.want()
	// A shortcut with one modifier is no talk press, and is not written down.
	r = newNotchRejectPlay(t)
	r.down(tCtrl).other().up(tCtrl)
	r.want()
}

func TestNotchTalkRejectThirdModifier(t *testing.T) {
	r := newNotchRejectPlay(t)
	r.down(tCtrl).down(tWin).wait(50).down(tShift)
	r.want(notchRejectThirdMod)
	// Shift first, then the pair.
	r = newNotchRejectPlay(t)
	r.down(tShift).down(tCtrl).down(tWin).wait(300)
	r.expect()
	r.want(notchRejectThirdMod)
	// While talking: the slip, a cancel, not written.
	r = newNotchRejectPlay(t)
	r.down(tCtrl).down(tWin).wait(300).down(tShift)
	r.expect(notchKeyTalkStart, notchKeyTalkCancel)
	r.want()
}

func TestNotchTalkRejectSpent(t *testing.T) {
	r := newNotchRejectPlay(t)
	// Ctrl + C, then Win joins without Ctrl having come up.
	r.down(tCtrl).other().down(tWin).wait(300)
	r.expect()
	r.want(notchRejectSpent)
	// Every key up: the next press is clean again.
	r.up(tWin | tCtrl).down(tCtrl).down(tWin).wait(300)
	r.expect(notchKeyTalkStart)
	r.want(notchRejectSpent)
}

func TestNotchRejectLogIsRateLimitedAndSaysNoKey(t *testing.T) {
	var lines []string
	l := &notchRejectLog{out: func(line string) { lines = append(lines, line) }}
	at := time.Unix(1000, 0)
	l.note(notchRejectTooShort, 12, at)
	l.note(notchRejectTooShort, 30, at.Add(time.Second))
	l.note(notchRejectTooShort, 40, at.Add(2*time.Second))
	l.note(notchRejectSpent, 0, at.Add(2*time.Second))
	l.note(notchRejectNone, 0, at.Add(3*time.Second))
	l.note(notchRejectTooShort, 5, at.Add(notchRejectLogEvery+time.Second))
	if len(lines) != 3 {
		t.Fatalf("lines %q", lines)
	}
	if !strings.Contains(lines[0], "let go before the hold (held 12 ms of 150)") {
		t.Fatalf("first line %q", lines[0])
	}
	if !strings.Contains(lines[1], "already spent") {
		t.Fatalf("second line %q", lines[1])
	}
	if !strings.Contains(lines[2], "held 5 ms") || !strings.Contains(lines[2], "2 more like it") {
		t.Fatalf("third line %q", lines[2])
	}
	for _, line := range lines {
		for _, name := range []string{"ctrl", "alt", "meta", "shift", "cmd", "option", "win"} {
			if strings.Contains(strings.ToLower(line), name) {
				t.Fatalf("a line names a key (%s): %q", name, line)
			}
		}
	}
}

func TestNotchKeyboardWritesPostedTalkPairOnly(t *testing.T) {
	kb := newNotchKeyboard(notchTestPairs, nil, nil)
	var lines []string
	kb.rejects.out = func(line string) { lines = append(lines, line) }
	kb.posted(tCtrl, nil)
	kb.posted(tCtrl|tAlt, nil)
	if len(lines) != 0 {
		t.Fatalf("a posted change without the pair was written: %q", lines)
	}
	kb.posted(tCtrl|tWin, nil)
	if len(lines) != 1 || !strings.Contains(lines[0], "another program") {
		t.Fatalf("lines %q", lines)
	}
	// Posted changes are never fed to the keys.
	if kb.engine.mods != 0 {
		t.Fatal("a posted change reached the keys")
	}
}

// A filter swallows the keyboard's release of the pair and posts its own:
// the keys believe the pair is still down. The posted release is written
// down, and the keys are put right only when the keyboard itself agrees.
func TestNotchKeyboardPostedReleaseIsWrittenAndPutRightFromTheKeyboard(t *testing.T) {
	var said []notchKeyAction
	var mu sync.Mutex
	kb := newNotchKeyboard(notchTestPairs, func(a notchKeyAction) { mu.Lock(); said = append(said, a); mu.Unlock() }, nil)
	var lines []string
	kb.rejects.out = func(line string) { lines = append(lines, line) }
	kb.recovered.out = func(line string) { lines = append(lines, line) }
	kb.key(notchKeyModifiers, tCtrl|tWin)

	// The keyboard says the pair is still held (a real hold): written, not changed.
	kb.posted(0, func() (notchMods, bool, bool) { return tCtrl | tWin, false, true })
	if len(lines) != 1 || !strings.Contains(lines[0], "posted the pair's release") {
		t.Fatalf("lines %q", lines)
	}
	if kb.engine.mods != tCtrl|tWin {
		t.Fatal("the keys were changed though the keyboard says the pair is held")
	}
	// No keyboard to ask: written, not changed.
	kb.rejects.last = nil
	kb.posted(0, nil)
	if kb.engine.mods != tCtrl|tWin {
		t.Fatal("the keys were changed with no keyboard to ask")
	}
	// The keyboard says it is up: put right, and the next press is clean.
	kb.rejects.last = nil
	kb.posted(0, func() (notchMods, bool, bool) { return 0, false, true })
	if kb.engine.mods != 0 {
		t.Fatalf("the keys still believe %v is down", kb.engine.mods)
	}
	if !strings.Contains(lines[len(lines)-1], "put right") {
		t.Fatalf("the putting right was not written: %q", lines)
	}
	kb.key(notchKeyModifiers, tCtrl|tWin)
	if kb.engine.mods != tCtrl|tWin || kb.engine.spent || kb.engine.talkAt == 0 {
		t.Fatal("the next press of the pair was not taken as a fresh one")
	}
	kb.close()
}

// direct runs a correction at once, as the tap's thread would.
func direct(job func()) { job() }

// fixedKeys is a keyboard that shows m down, always.
func fixedKeys(m notchMods) func() (notchMods, bool, bool) {
	return func() (notchMods, bool, bool) { return m, false, true }
}

// talkRecorder counts what the keys said.
type talkRecorder struct {
	mu   sync.Mutex
	said []notchKeyAction
}

func (r *talkRecorder) say(a notchKeyAction) { r.mu.Lock(); r.said = append(r.said, a); r.mu.Unlock() }
func (r *talkRecorder) all() []notchKeyAction {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]notchKeyAction(nil), r.said...)
}
func (r *talkRecorder) count(a notchKeyAction) int {
	n := 0
	for _, s := range r.all() {
		if s == a {
			n++
		}
	}
	return n
}
func (r *talkRecorder) waitFor(t *testing.T, a notchKeyAction, n int) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for r.count(a) < n {
		if time.Now().After(deadline) {
			t.Fatalf("said %v, want %d of %v", r.all(), n, a)
		}
		time.Sleep(2 * time.Millisecond)
	}
}

func newWatchedKeyboard(t *testing.T) (*notchKeyboard, *talkRecorder, *[]string) {
	rec := &talkRecorder{}
	kb := newNotchKeyboard(notchTestPairs, rec.say, nil)
	t.Cleanup(kb.close)
	var mu sync.Mutex
	lines := &[]string{}
	kb.recovered.out = func(line string) { mu.Lock(); *lines = append(*lines, line); mu.Unlock() }
	kb.rejects.out = func(string) {}
	return kb, rec, lines
}

// The audit's shape on the Mac: the first press is heard, its release is
// lost, and the keys believe the pair is held for good, so no later press is
// heard. The watchdog lets the keys go, and the next press starts talking.
func TestNotchKeysWatchdogRecoversALostRelease(t *testing.T) {
	kb, rec, lines := newWatchedKeyboard(t)
	kb.tapModifiers(tCtrl, nil)
	kb.tapModifiers(tCtrl|tWin, nil)
	rec.waitFor(t, notchKeyTalkStart, 1)
	// The release never reaches the tap.
	var w notchKeysWatchdog
	at := time.Now()
	if kb.watchdogStep(&w, at, 0, fixedKeys(0), direct) || kb.watchdogStep(&w, at.Add(notchKeysWatchdogAfter/2), 0, fixedKeys(0), direct) {
		t.Fatal("let go too soon")
	}
	if !kb.watchdogStep(&w, at.Add(notchKeysWatchdogAfter), 0, fixedKeys(0), direct) {
		t.Fatal("not let go after the wait")
	}
	if got := rec.all(); len(got) != 2 || got[1] != notchKeyTalkEnd {
		t.Fatalf("said %v, want the talking ended", got)
	}
	if len(*lines) != 1 || !strings.Contains((*lines)[0], "talk pair coming up") || !strings.Contains((*lines)[0], "delivered 2 events") {
		t.Fatalf("lines %q", *lines)
	}
	kb.tapModifiers(tCtrl, nil)
	kb.tapModifiers(tCtrl|tWin, nil)
	rec.waitFor(t, notchKeyTalkStart, 2)
}

// The watchdog never presses a key: a press the tap never delivered starts
// nothing, however long the keyboard shows it (W1, W4).
func TestNotchKeysWatchdogNeverCarriesAPress(t *testing.T) {
	kb, rec, _ := newWatchedKeyboard(t)
	var w notchKeysWatchdog
	at := time.Now()
	for i := 0; i < 20; i++ {
		if kb.watchdogStep(&w, at.Add(time.Duration(i)*notchKeysWatchdogEvery), tCtrl|tWin, fixedKeys(tCtrl|tWin), direct) {
			t.Fatal("a press was carried")
		}
	}
	time.Sleep(notchTalkHoldMs * 2 * time.Millisecond)
	if got := rec.all(); len(got) != 0 {
		t.Fatalf("said %v", got)
	}
	// Nor does it turn a release that came with another key down into a press.
	kb.tapModifiers(tCtrl|tWin, nil)
	rec.waitFor(t, notchKeyTalkStart, 1)
	w = notchKeysWatchdog{}
	kb.watchdogStep(&w, at, tCtrl|tShift, fixedKeys(tCtrl|tShift), direct)
	if kb.watchdogStep(&w, at.Add(time.Second), tCtrl|tShift, fixedKeys(tCtrl|tShift), direct) {
		t.Fatal("a change with a key down the keys do not believe is not a release")
	}
}

// A tap that runs late, behind a slow filter: every event arrives after the
// keyboard has moved on. The watchdog lets the pair go; then the tap's late
// "pair down" and "pair up" arrive. The late press is dropped, so there is
// one recording, never a second (W1).
func TestNotchKeysLateTapEventsAfterACorrectionStartNothing(t *testing.T) {
	kb, rec, lines := newWatchedKeyboard(t)
	hardware := tCtrl | tWin
	hw := func() (notchMods, bool, bool) { return hardware, false, true }
	// The press, heard in time.
	kb.tapModifiers(tCtrl|tWin, hw)
	rec.waitFor(t, notchKeyTalkStart, 1)
	// Let go on the keyboard; the tap is late, so the watchdog lets go.
	hardware = 0
	var w notchKeysWatchdog
	at := time.Now()
	kb.watchdogStep(&w, at, hardware, hw, direct)
	kb.watchdogStep(&w, at.Add(notchKeysWatchdogAfter), hardware, hw, direct)
	rec.waitFor(t, notchKeyTalkEnd, 1)
	// The tap's late events land: the release, then (a stuttering filter) a
	// replayed press and its release.
	kb.tapModifiers(tCtrl, hw)
	kb.tapModifiers(0, hw)
	kb.tapModifiers(tCtrl|tWin, hw)
	time.Sleep(notchTalkHoldMs * 2 * time.Millisecond)
	kb.tapModifiers(0, hw)
	if n := rec.count(notchKeyTalkStart); n != 1 {
		t.Fatalf("%d recordings started, want 1: %v", n, rec.all())
	}
	found := false
	for _, l := range *lines {
		found = found || strings.Contains(l, "dropped, not replayed")
	}
	if !found {
		t.Fatalf("the dropped press was not written: %q", *lines)
	}
	// A real press afterwards, which the keyboard shows, is heard.
	hardware = tCtrl | tWin
	kb.tapModifiers(tCtrl|tWin, hw)
	rec.waitFor(t, notchKeyTalkStart, 2)
}

// A working but slow tap (a filter in front of it, 400 ms behind), driven
// alongside the watchdog through one queue as on the Mac: each hold makes
// one recording, never two. Run with -race.
func TestNotchKeysSlowTapWithTheWatchdogMakesOneRecordingAHold(t *testing.T) {
	kb, rec, _ := newWatchedKeyboard(t)
	var hwMu sync.Mutex
	hardware := notchMods(0)
	setHW := func(m notchMods) { hwMu.Lock(); hardware = m; hwMu.Unlock() }
	hw := func() (notchMods, bool, bool) { hwMu.Lock(); defer hwMu.Unlock(); return hardware, false, true }
	// One thread for the tap and the corrections, as the Mac's input thread.
	queue := make(chan func(), 64)
	done := make(chan struct{})
	go func() {
		defer close(done)
		for job := range queue {
			job()
		}
	}()
	run := func(job func()) { queue <- job }
	stop := make(chan struct{})
	watched := make(chan struct{})
	go func() {
		defer close(watched)
		var w notchKeysWatchdog
		ticker := time.NewTicker(10 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-stop:
				return
			case now := <-ticker.C:
				m, _, _ := hw()
				// Compressed clock: each 10 ms tick counts as a watchdog step 100 ms on.
				kb.watchdogStep(&w, now, m, hw, run)
			}
		}
	}()
	const lag = 400 * time.Millisecond
	tapLate := func(m notchMods) {
		time.AfterFunc(lag, func() { run(func() { kb.tapModifiers(m, hw) }) })
	}
	for i := 0; i < 2; i++ {
		setHW(tCtrl | tWin)
		tapLate(tCtrl | tWin)
		time.Sleep(600 * time.Millisecond)
		setHW(0)
		tapLate(0)
		time.Sleep(900 * time.Millisecond)
	}
	close(stop)
	<-watched
	time.Sleep(lag + 50*time.Millisecond)
	close(queue)
	<-done
	if n := rec.count(notchKeyTalkStart); n != 2 {
		t.Fatalf("%d recordings for two holds: %v", n, rec.all())
	}
}

// While the tap and the keyboard agree, or disagree only for a moment, the
// watchdog does nothing; and the clock starts again whenever either side
// changes (W2).
func TestNotchKeysWatchdogClock(t *testing.T) {
	var w notchKeysWatchdog
	at := time.Now()
	for i := 0; i < 10; i++ {
		if w.step(at.Add(time.Duration(i)*notchKeysWatchdogEvery), tCtrl, tCtrl) {
			t.Fatal("agreement let go")
		}
	}
	// Release-shaped disagreements that keep changing never add up.
	steps := []struct{ keyboard, believed notchMods }{
		{tCtrl, tCtrl | tShift}, {0, tCtrl | tShift}, {tShift, tCtrl | tShift}, {0, tShift}, {tCtrl, tCtrl | tWin},
	}
	for i, s := range steps {
		if w.step(at.Add(time.Duration(i)*200*time.Millisecond), s.keyboard, s.believed) {
			t.Fatalf("step %d: changing disagreements added up", i)
		}
	}
	// The same one, held for the wait, does.
	w = notchKeysWatchdog{}
	w.step(at, 0, tCtrl)
	if !w.step(at.Add(notchKeysWatchdogAfter), 0, tCtrl) {
		t.Fatal("a steady release was not let go")
	}
}

// T1: the tap's thread stands still while a lost release is being let go.
// Only one correction waits, however long it stands still, and when it runs
// it reads the keyboard again: the person who has pressed and holds the pair
// by then keeps talking, and is not cut short by an old reading.
func TestNotchKeysLetGoReadsTheKeyboardWhenItRuns(t *testing.T) {
	kb, rec, _ := newWatchedKeyboard(t)
	var hwMu sync.Mutex
	hardware := tCtrl | tWin
	hw := func() (notchMods, bool, bool) { hwMu.Lock(); defer hwMu.Unlock(); return hardware, false, true }
	setHW := func(m notchMods) { hwMu.Lock(); hardware = m; hwMu.Unlock() }
	kb.tapModifiers(tCtrl|tWin, hw)
	rec.waitFor(t, notchKeyTalkStart, 1)

	// The release is lost, and the tap's thread stands still: corrections
	// are put on it and none runs.
	setHW(0)
	var parked []func()
	stuck := func(job func()) { parked = append(parked, job) }
	var w notchKeysWatchdog
	at := time.Now()
	asked := 0
	for i := 0; i < 30; i++ {
		if kb.watchdogStep(&w, at.Add(time.Duration(i)*notchKeysWatchdogEvery), 0, hw, stuck) {
			asked++
		}
	}
	if asked != 1 || len(parked) != 1 {
		t.Fatalf("%d corrections asked, %d waiting: want one", asked, len(parked))
	}
	// Meanwhile the person presses the pair again and holds it; for the tap
	// nothing changed (it believes the pair down), so it delivers nothing.
	setHW(tCtrl | tWin)
	// The thread runs again.
	parked[0]()
	time.Sleep(50 * time.Millisecond)
	if n := rec.count(notchKeyTalkEnd); n != 0 {
		t.Fatalf("an old reading cut the held pair short: %v", rec.all())
	}
	// A correction may be asked for again once that one ran.
	setHW(0)
	w = notchKeysWatchdog{}
	kb.watchdogStep(&w, at, 0, hw, direct)
	if !kb.watchdogStep(&w, at.Add(notchKeysWatchdogAfter), 0, hw, direct) {
		t.Fatal("no correction after the waiting one ran")
	}
	rec.waitFor(t, notchKeyTalkEnd, 1)
}
