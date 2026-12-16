package main

import (
	"fmt"
	"log"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// notchKeyboard stands between the platform's watch on the keyboard and the
// notch. The platform calls key for what it sees; this asks notchKeys what it
// means, tells the page what was said, and tells the platform whether to keep
// the key from the app and whether to send the harmless key.
//
// The watch runs only while the notch's page is up. No page, no watch: it
// cannot outlive the switch, because the page cannot.
type notchKeyboard struct {
	mu     sync.Mutex
	engine *notchKeys
	start  time.Time
	timer  *time.Timer
	// say delivers one action to the page. mask sends the harmless key.
	say  func(notchKeyAction)
	mask func()
	stop func()
	// The look (notch_looker.go): told whether the talk pair alone is down,
	// and asked first about Esc while a line is being drawn. Nil: no looking.
	look notchKeysLook
	// Told when whether an Esc could be kept may have changed (escTap,
	// notch_keys_esc.go). Hung by a platform that keeps Esc with a watch of
	// its own (the Mac); nil elsewhere.
	escHook notchKeyboardEsc
	// Why talk presses were not taken, said in the log at a bounded rate.
	rejects notchRejectLog
	// When the keys were put right from the keyboard's own state.
	recovered notchEveryLog
	// Keyboard events the tap delivered since the watchdog last let keys go,
	// for its line: none at all says the tap, or its thread, is dead. Not
	// the system's notices, nor changes a program posted (dropped).
	tapEvents atomic.Int64
	// A correction is waiting for the tap's thread.
	letGoPending atomic.Bool
	// The watchdog has had to let keys go: the tap runs behind, and a late
	// press it delivers is checked against the keyboard (tapModifiers).
	lagging atomic.Bool
	// Told after the watchdog let keys go, and at the first talk start (the
	// Mac logs its own taps' state then). Set before the watch starts.
	onCorrected func()
	onFirstTalk func()
	firstTalk   sync.Once
	// Told, without blocking, when the keys come to believe a modifier is
	// down: the watchdog sleeps otherwise.
	downs chan struct{}
}

// notchRejectLog writes why a press of the talk pair was not taken: the
// reason, and for a hold let go too soon how long it was. Never which key.
// At most one line per reason per notchRejectLogEvery; the presses that were
// not written are counted into the next line. The lines are for finding out
// why the talk keys are "not heard" on one machine (the Mac audit of December
// 2026: another app filtering the modifiers), so they are written at all
// times, marked as debug.
type notchRejectLog struct {
	mu     sync.Mutex
	last   map[notchTalkReject]time.Time
	hidden map[notchTalkReject]int
	// Where the lines go. Nil: the log.
	out func(line string)
}

const notchRejectLogEvery = 10 * time.Second

// note is one press not taken, at now. It reports the line it wrote, if any.
func (l *notchRejectLog) note(reason notchTalkReject, heldMs int64, now time.Time) string {
	if reason == notchRejectNone {
		return ""
	}
	l.mu.Lock()
	if l.last == nil {
		l.last, l.hidden = map[notchTalkReject]time.Time{}, map[notchTalkReject]int{}
	}
	if last, ok := l.last[reason]; ok && now.Sub(last) < notchRejectLogEvery {
		l.hidden[reason]++
		l.mu.Unlock()
		return ""
	}
	hidden := l.hidden[reason]
	l.last[reason], l.hidden[reason] = now, 0
	out := l.out
	l.mu.Unlock()
	line := "[notch] keys (debug): a talk press was not taken: " + reason.String()
	if reason == notchRejectTooShort {
		line += fmt.Sprintf(" (held %d ms of %d)", heldMs, notchTalkHoldMs)
	}
	if hidden > 0 {
		line += fmt.Sprintf("; %d more like it since the last such line", hidden)
	}
	if out != nil {
		out(line)
	} else {
		log.Print(line)
	}
	return line
}

// notchKeysLook is what the keyboard tells the look, and asks of it.
type notchKeysLook interface {
	// The talk pair, and nothing else, is down (or no longer is).
	Keys(armed bool)
	// Esc went down. True when it threw a line away: the key is the look's.
	Esc() bool
	// Esc came up. True when its going down was the look's.
	EscUp() bool
}

// The pairs a machine has until its settings say otherwise.
func notchDefaultPairs(goos string) notchKeyPairs {
	if goos == "darwin" {
		return notchKeyPairs{Talk: notchPair{notchModCtrl, notchModAlt}, Yes: notchPair{notchModAlt, notchModMeta}}
	}
	return notchKeyPairs{Talk: notchPair{notchModCtrl, notchModMeta}, Yes: notchPair{notchModMeta, notchModAlt}}
}

var notchModNames = map[string]notchMods{"ctrl": notchModCtrl, "alt": notchModAlt, "meta": notchModMeta, "shift": notchModShift}

func notchModName(m notchMods) string {
	for name, mod := range notchModNames {
		if mod == m {
			return name
		}
	}
	return ""
}

// notchParsePair reads a pair as the settings write it: two modifier names
// joined by "+", such as "ctrl+meta". "win", "cmd" and "option" are accepted
// for the keys people call by those names.
func notchParsePair(text string) (notchPair, error) {
	parts := strings.Split(strings.ToLower(strings.ReplaceAll(text, " ", "")), "+")
	if len(parts) != 2 {
		return notchPair{}, fmt.Errorf("a pair is two keys joined by +, got %q", text)
	}
	var pair notchPair
	for i, part := range parts {
		switch part {
		case "win", "cmd", "super":
			part = "meta"
		case "option", "opt":
			part = "alt"
		case "control":
			part = "ctrl"
		}
		mod, ok := notchModNames[part]
		if !ok {
			return notchPair{}, fmt.Errorf("%q is not ctrl, alt, meta or shift", parts[i])
		}
		pair[i] = mod
	}
	if !pair.valid() {
		return notchPair{}, fmt.Errorf("a pair needs two different keys, got %q", text)
	}
	return pair, nil
}

// notchPairsWanted is the two pairs after a change that names one of them, or
// both. One that is not named stays as it is. Each must be two different
// modifier keys, and the two pairs cannot be the same two keys: a tap would
// then be a yes and the start of talking at once.
func notchPairsWanted(now notchKeyPairs, talk, yes string) (notchKeyPairs, error) {
	pairs := now
	if talk != "" {
		t, err := notchParsePair(talk)
		if err != nil {
			return now, fmt.Errorf("the talk keys: %v", err)
		}
		pairs.Talk = t
	}
	if yes != "" {
		y, err := notchParsePair(yes)
		if err != nil {
			return now, fmt.Errorf("the yes keys: %v", err)
		}
		pairs.Yes = y
	}
	if !pairs.valid() {
		return now, fmt.Errorf("talk and yes cannot be the same two keys")
	}
	return pairs, nil
}

// notchPairsAnswer is the pairs as the brain is told them: the names of the
// two keys of each, and whether this is a Mac, where they are called and
// drawn differently.
func notchPairsAnswer(pairs notchKeyPairs, goos string) map[string]any {
	return map[string]any{
		"talk": []string{notchModName(pairs.Talk[0]), notchModName(pairs.Talk[1])},
		"yes":  []string{notchModName(pairs.Yes[0]), notchModName(pairs.Yes[1])},
		"mac":  goos == "darwin",
	}
}

// String writes a pair the way notchParsePair reads it.
func (p notchPair) String() string {
	return notchModName(p[0]) + "+" + notchModName(p[1])
}

// notchPairsScript tells the page which keys its hints should show.
func notchPairsScript(pairs notchKeyPairs) string {
	quoted := func(p notchPair) string {
		return fmt.Sprintf(`["%s","%s"]`, notchModName(p[0]), notchModName(p[1]))
	}
	return fmt.Sprintf(`window.__notch_pairs&&window.__notch_pairs({"talk":%s,"yes":%s});`, quoted(pairs.Talk), quoted(pairs.Yes))
}

// notchKeyScript tells the page what the keys said.
func notchKeyScript(action notchKeyAction) string {
	return fmt.Sprintf(`window.__notch_key&&window.__notch_key("%s");`, action.String())
}

func newNotchKeyboard(pairs notchKeyPairs, say func(notchKeyAction), mask func()) *notchKeyboard {
	return &notchKeyboard{engine: newNotchKeys(pairs), start: time.Now(), say: say, mask: mask, downs: make(chan struct{}, 1)}
}

// now is the engine's clock. It never reads 0: the engine keeps "no time" as 0,
// so a key in the very first millisecond must not look like no key at all.
func (kb *notchKeyboard) now() int64 { return time.Since(kb.start).Milliseconds() + 1 }

// key is called by the platform for each thing it saw, from the thread that
// watches the keyboard. It must come back at once: the system waits on it
// before the key goes anywhere. It reports whether to keep the key from the
// app in front.
func (kb *notchKeyboard) key(kind notchKeyKind, mods notchMods) (swallow bool) {
	return kb.feed(kind, mods, true)
}

// feed is key, and says whether a press not taken is written down: not for
// the keys being put right after keys came and went unseen (resync), where
// the "press" is only the correction.
func (kb *notchKeyboard) feed(kind notchKeyKind, mods notchMods, sayRejects bool) (swallow bool) {
	if kind == notchKeyEscDown || kind == notchKeyEscUp {
		// An Esc taken, or let go, changes whether the next can be kept.
		defer kb.escMayChange()
	}
	look, taken := kb.look, false
	if look != nil {
		switch kind {
		case notchKeyEscDown:
			// A line that is being drawn is thrown away by Esc, and that is all
			// Esc does then: it reaches no app (with the pair held it would be
			// Windows' own Ctrl + Esc), and to the keys it is "another key",
			// which ends the talking as a slip. What was being said round a
			// thing that was let go is not an instruction.
			if look.Esc() {
				kind, taken = notchKeyOther, true
			}
		case notchKeyEscUp:
			if look.EscUp() {
				return true
			}
		}
	}
	kb.mu.Lock()
	v := kb.engine.Feed(notchKeyEvent{Kind: kind, Mods: mods, At: kb.now()})
	kb.arm(v.WakeAt)
	// The pointer is the look's from the moment the pair is down, not from
	// when the hold has become talking: a click is quicker than that.
	armed := kb.engine.mods != 0 && kb.engine.mods == kb.engine.pairs.Talk.mask() && !kb.engine.spent
	anyDown := kb.engine.mods != 0
	kb.mu.Unlock()
	if anyDown && kb.downs != nil {
		select {
		case kb.downs <- struct{}{}:
		default:
		}
	}
	if look != nil {
		look.Keys(armed)
	}
	if sayRejects {
		kb.rejects.note(v.Rejected, v.HeldMs, time.Now())
	}
	kb.act(v)
	return v.Swallow || taken
}

// posted is the platform saying it dropped a change of the modifiers that a
// program posted rather than the keyboard (the Mac's tap does: only a person
// talks to the notch). It is never fed to the keys. It is written down:
//
//   - when it held the talk pair: a program pressing the pair is not heard;
//   - when the keys believe the pair is down and it lifts the pair: a filter
//     swallowed the keyboard's own release and posted its own, so the keys
//     would stay "held" for good, and every later press would change
//     nothing. That is the shape of "heard once, then never again".
//
// In the second case the keyboard itself is asked (hardware: the state of
// the keys as the keyboard has them, which no program can post; nil where
// there is none). Only when it agrees that the pair is up are the keys put
// right from it, exactly as after a held-off watch (resync): what a program
// posted is never what decides.
func (kb *notchKeyboard) posted(mods notchMods, hardware func() (mods notchMods, esc bool, ok bool)) {
	kb.mu.Lock()
	talk := kb.engine.pairs.Talk.mask()
	believed := kb.engine.mods
	kb.mu.Unlock()
	switch {
	case mods&talk == talk:
		kb.rejects.note(notchRejectPosted, 0, time.Now())
	case believed&talk == talk:
		kb.rejects.note(notchRejectPostedRelease, 0, time.Now())
		if hardware == nil {
			return
		}
		hw, _, ok := hardware()
		// Only ever a release: keys the keyboard shows down that the keys
		// do not believe are left to the tap.
		if !ok || hw&talk == talk || hw&^believed != 0 {
			return
		}
		kb.recovered.say("posted-release", "[notch] keys: the keyboard says the pair is up: the keys were put right from it", time.Now())
		kb.lagging.Store(true)
		kb.feed(notchKeyModifiers, hw, false)
	}
}

// arm sets the one timer the keys need: the moment a hold becomes talking.
// Called with the lock held.
func (kb *notchKeyboard) arm(wakeAt int64) {
	if kb.timer != nil {
		kb.timer.Stop()
		kb.timer = nil
	}
	if wakeAt == 0 {
		return
	}
	delay := time.Duration(wakeAt-kb.now()) * time.Millisecond
	if delay < 0 {
		delay = 0
	}
	kb.timer = time.AfterFunc(delay, kb.tick)
}

func (kb *notchKeyboard) tick() {
	kb.mu.Lock()
	v := kb.engine.Tick(kb.now())
	kb.arm(v.WakeAt)
	kb.mu.Unlock()
	kb.act(v)
}

func (kb *notchKeyboard) act(v notchKeyVerdict) {
	if v.Mask && kb.mask != nil {
		kb.mask()
	}
	for _, action := range v.Actions {
		if action == notchKeyTalkStart && kb.onFirstTalk != nil {
			kb.firstTalk.Do(func() { go kb.onFirstTalk() })
		}
		if kb.say != nil {
			kb.say(action)
		}
	}
}

// wantEsc is the page saying whether Esc would do anything on the notch now.
func (kb *notchKeyboard) wantEsc(want bool) { kb.wantEscUntil(want, time.Time{}) }

// wantEscUntil is wantEsc with the moment the claim lapses (the zero time: it
// does not), put on the engine's clock.
func (kb *notchKeyboard) wantEscUntil(want bool, until time.Time) {
	kb.mu.Lock()
	kb.engine.WantEscUntil(want, kb.at(until))
	kb.mu.Unlock()
	kb.escMayChange()
}

// at puts a moment on the engine's clock, as now does. The zero time is 0,
// "no moment"; a moment before the clock began is -1, already past.
func (kb *notchKeyboard) at(t time.Time) int64 {
	if t.IsZero() {
		return 0
	}
	if ms := t.Sub(kb.start).Milliseconds() + 1; ms >= 1 {
		return ms
	}
	return -1
}

// reset forgets every key: the keyboard cannot be trusted any more (the
// session was locked, the watch was put back). If the person was talking,
// that ends.
func (kb *notchKeyboard) reset() {
	kb.mu.Lock()
	ended := kb.engine.Reset()
	kb.arm(0)
	kb.mu.Unlock()
	if kb.look != nil {
		kb.look.Keys(false)
	}
	kb.act(notchKeyVerdict{Actions: ended})
	kb.escMayChange()
}

// resync is for after the watch on the keyboard was held off for a while
// (notch_pulse.go): it is told which modifiers are down now and whether Esc
// is. Only what went stale is put right. Keys that are as they were believed
// to be change nothing, so somebody who was talking through it is still
// talking; a pair let go meanwhile ends the talking as letting go does.
func (kb *notchKeyboard) resync(mods notchMods, escDown bool) {
	kb.mu.Lock()
	sameMods := kb.engine.mods == mods
	kb.mu.Unlock()
	// An Esc taken by the keys or by the look and let go unseen: its coming
	// up is put right, or the next Esc would be taken for its repeat and the
	// Mac's Esc tap would stay on.
	escStale := !escDown && kb.escHeldAnywhere()
	if !sameMods {
		kb.feed(notchKeyModifiers, mods, false)
	}
	if escStale {
		kb.feed(notchKeyEscUp, mods, false)
	}
}

func (kb *notchKeyboard) setPairs(pairs notchKeyPairs) {
	kb.mu.Lock()
	ended := kb.engine.SetPairs(pairs)
	kb.arm(0)
	kb.mu.Unlock()
	if kb.look != nil {
		kb.look.Keys(false)
	}
	kb.act(notchKeyVerdict{Actions: ended})
}

// watch starts the platform's watch on the keyboard. close ends it.
func (kb *notchKeyboard) watch() error {
	stop, err := platformNotchKeysStart(kb)
	if err != nil {
		return err
	}
	kb.mu.Lock()
	kb.stop = stop
	kb.mu.Unlock()
	log.Printf("[notch] keys: watching for %s to talk and %s for yes", kb.engine.pairs.Talk, kb.engine.pairs.Yes)
	return nil
}

func (kb *notchKeyboard) close() {
	kb.mu.Lock()
	stop := kb.stop
	kb.stop = nil
	kb.mu.Unlock()
	if stop != nil {
		stop()
	}
	kb.reset()
}

// The keys' watchdog, for a platform that hears the keys from a tap (the
// Mac). The tap is the only source the keys trust, but a tap can miss a
// change: a filter in front of it swallows the keyboard's own release and
// posts its own (which the tap drops), its queue overflows while its thread
// is busy, or it runs late. Then the keys believe the pair is still down
// after it came up, and every later press changes nothing: "heard once, then
// never again".
//
// The watchdog only ever lets keys go. While the keys believe a modifier is
// down, it looks at the keyboard's own state (which no program can post) a
// few times a second; when the keyboard has shown that modifier up, and
// nothing else changed, for notchKeysWatchdogAfter, the keys are told it came
// up, and it says so. It never presses a key: a press only ever comes from
// the tap. And once it has let keys go, a press the tap delivers late, that
// the keyboard no longer shows, is dropped (tapModifiers), so a tap that runs
// behind cannot replay a press after the correction.
const (
	notchKeysWatchdogEvery = 100 * time.Millisecond
	notchKeysWatchdogAfter = 300 * time.Millisecond
)

// notchKeysWatchdog is the deciding half, with no platform in it.
type notchKeysWatchdog struct {
	since              time.Time // when this disagreement began; zero with none
	keyboard, believed notchMods // the disagreement being timed
}

// step takes the keyboard's state and what the keys believe, and reports
// whether to let keys go now. Only a release counts: the keyboard shows
// fewer modifiers down than the keys believe, and none they do not. The clock
// starts again whenever either side changes.
func (w *notchKeysWatchdog) step(now time.Time, keyboard, believed notchMods) bool {
	release := keyboard != believed && keyboard&^believed == 0
	if !release {
		*w = notchKeysWatchdog{}
		return false
	}
	if w.since.IsZero() || w.keyboard != keyboard || w.believed != believed {
		*w = notchKeysWatchdog{since: now, keyboard: keyboard, believed: believed}
		return false
	}
	if now.Sub(w.since) < notchKeysWatchdogAfter {
		return false
	}
	*w = notchKeysWatchdog{}
	return true
}

// believed is which modifiers the keys believe are down, and the talk pair.
func (kb *notchKeyboard) believed() (mods, talk notchMods) {
	kb.mu.Lock()
	defer kb.mu.Unlock()
	return kb.engine.mods, kb.engine.pairs.Talk.mask()
}

// watchdogStep is one look of the watchdog at the keyboard's own state
// (keyboard, read now; hardware reads it again later). When keys are to be
// let go, run does it: on the Mac it puts the work on the tap's own thread,
// so the correction and the tap's events reach the keys, the talker and the
// look in one order. At most one correction waits at a time: a thread that
// stands still does not collect a queue of them. It reports whether a
// correction was asked for.
func (kb *notchKeyboard) watchdogStep(w *notchKeysWatchdog, now time.Time, keyboard notchMods, hardware func() (notchMods, bool, bool), run func(func())) bool {
	believed, _ := kb.believed()
	if !w.step(now, keyboard, believed) {
		return false
	}
	if !kb.letGoPending.CompareAndSwap(false, true) {
		return false
	}
	run(func() {
		defer kb.letGoPending.Store(false)
		kb.letGo(hardware)
	})
	return true
}

// letGo tells the keys that the modifiers the keyboard shows up are up, if
// they still believe otherwise: only ever fewer keys down. The keyboard is
// read again here, when it runs, and not taken from when it was asked for:
// on the tap's thread, which may have stood still meanwhile while the person
// pressed the pair again.
func (kb *notchKeyboard) letGo(hardware func() (notchMods, bool, bool)) {
	keyboard, _, ok := hardware()
	if !ok {
		return
	}
	believed, talk := kb.believed()
	if believed == keyboard || keyboard&^believed != 0 {
		return // the tap caught up meanwhile, or something went down: not a release
	}
	what := "a modifier coming up"
	if believed&talk == talk && keyboard&talk != talk {
		what = "the talk pair coming up"
	}
	delivered := kb.tapEvents.Swap(0)
	written := kb.recovered.say("watchdog", fmt.Sprintf("[notch] keys: the keyboard tap missed %s for %v (it delivered %d events since the last such correction); the keys were let go from the keyboard's own state",
		what, notchKeysWatchdogAfter, delivered), time.Now())
	kb.lagging.Store(true)
	kb.feed(notchKeyModifiers, keyboard, false)
	// At the correction line's own rate.
	if hook := kb.onCorrected; hook != nil && written {
		hook()
	}
}

// tapModifiers is a change of the modifiers as the tap delivered it, with
// the keyboard's own state at hand (hardware; nil where there is none). Once
// the watchdog has let keys go, the tap is known to run behind: a change that
// has the talk pair down while the keyboard shows it up is a press already
// over, delivered late, and is dropped rather than replayed. Every other
// change is the tap's to tell.
func (kb *notchKeyboard) tapModifiers(mods notchMods, hardware func() (notchMods, bool, bool)) bool {
	kb.tapEvents.Add(1)
	if kb.lagging.Load() && hardware != nil {
		_, talk := kb.believed()
		if mods&talk == talk {
			if hw, _, ok := hardware(); ok && hw&talk != talk {
				kb.recovered.say("late", "[notch] keys: the tap delivered the talk pair going down after the keyboard had it up again: dropped, not replayed", time.Now())
				return false
			}
		}
	}
	return kb.key(notchKeyModifiers, mods)
}
