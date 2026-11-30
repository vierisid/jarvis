package main

import (
	"fmt"
	"log"
	"strings"
	"sync"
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
	return &notchKeyboard{engine: newNotchKeys(pairs), start: time.Now(), say: say, mask: mask}
}

// now is the engine's clock. It never reads 0: the engine keeps "no time" as 0,
// so a key in the very first millisecond must not look like no key at all.
func (kb *notchKeyboard) now() int64 { return time.Since(kb.start).Milliseconds() + 1 }

// key is called by the platform for each thing it saw, from the thread that
// watches the keyboard. It must come back at once: the system waits on it
// before the key goes anywhere. It reports whether to keep the key from the
// app in front.
func (kb *notchKeyboard) key(kind notchKeyKind, mods notchMods) (swallow bool) {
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
	kb.mu.Unlock()
	if look != nil {
		look.Keys(armed)
	}
	kb.act(v)
	return v.Swallow || taken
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
		kb.key(notchKeyModifiers, mods)
	}
	if escStale {
		kb.key(notchKeyEscUp, mods)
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
