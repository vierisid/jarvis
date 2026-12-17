//go:build darwin

package main

// Watching what the hands do, and doing a step again, on the Mac
// (notch_watch.go says what both are for).
//
// NOT YET RUN. Written on a machine that cannot build for macOS; GitHub's Mac
// job compiles it and nothing more. It is to be tried by hand in pass 14 with
// everything else on the Mac.
//
// The watching is an event tap that sees the mouse buttons and the keys and
// keeps none of them. It is in for two things, which share it:
//
//   - a recording ("Watch me"): what is clicked is read from the program it
//     is in, what is typed is read from its field when the field is left, and
//     named keys and shortcuts are steps. The Mac had no recorder before.
//   - the notch watching by itself: the shape of what is done and nothing
//     else (a window, a place in it, a named key).
//
// Which key it was is decided in C, before Go is woken: a key that types is
// handed over as "a key that types" with no key in it, and its letter is only
// read off the event while Cmd or Ctrl is held. So nothing a person writes
// can be learned from what crosses into Go.
//
// Doing a step again presses with events posted to the system, as a hand
// would. A posted press carries the poster's process id, and the tap passes
// such events over: what Jarvis does is never taken for what the person did.

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Cocoa -framework ApplicationServices

#import <Cocoa/Cocoa.h>
#import <ApplicationServices/ApplicationServices.h>
#include <stdatomic.h>
#include <unistd.h>

extern void goNotchWatchMouse(int kind, int x, int y, int mods);
extern void goNotchWatchKey(int code, int letter, int mods, int repeat);

static CFMachPortRef jarvis_watch_tap = NULL;
static CFRunLoopSourceRef jarvis_watch_tap_source = NULL;
// Held off because the main thread stands still (jarvis_watch_tap_hold).
// While it is, the tap is not switched on. Written under macWatchTapMu, read
// by the tap, which takes no lock.
static _Atomic int jarvis_watch_tap_held = 0;
// Whether the tap only listens (1), or is active because the system refused
// one that only listens (0).
static _Atomic int jarvis_watch_tap_listens = 0;
static int jarvis_watch_tap_listens_only(void) { return jarvis_watch_tap_listens; }

// 1 Ctrl, 2 Option, 4 Cmd, 8 Shift.
static int jarvis_watch_mods(CGEventFlags flags) {
	int mods = 0;
	if (flags & kCGEventFlagMaskControl) mods |= 1;
	if (flags & kCGEventFlagMaskAlternate) mods |= 2;
	if (flags & kCGEventFlagMaskCommand) mods |= 4;
	if (flags & kCGEventFlagMaskShift) mods |= 8;
	return mods;
}

// Whether a key has a name of its own: Return, Tab, the arrows and their
// kind, the function keys. These are steps whatever is held with them.
static int jarvis_watch_named(int64_t code) {
	switch (code) {
		case 36: case 76: case 48: case 117: case 114:
		case 116: case 121: case 119: case 115:
		case 123: case 124: case 125: case 126:
		case 122: case 120: case 99: case 118: case 96: case 97:
		case 98: case 100: case 101: case 109: case 103: case 111:
			return 1;
	}
	return 0;
}

// The system's notices that this tap was switched off, by timeout [0] and by
// user input [1], since Go last asked (jarvis_watch_tap_offs).
static _Atomic int jarvis_watch_tap_off[2];

static void jarvis_watch_tap_offs(int* timeout, int* user) {
	*timeout = atomic_exchange(&jarvis_watch_tap_off[0], 0);
	*user = atomic_exchange(&jarvis_watch_tap_off[1], 0);
}

static CGEventRef jarvis_watch_tap_callback(CGEventTapProxy proxy, CGEventType type, CGEventRef event, void *info) {
	if (type == kCGEventTapDisabledByTimeout || type == kCGEventTapDisabledByUserInput) {
		atomic_fetch_add(&jarvis_watch_tap_off[type == kCGEventTapDisabledByTimeout ? 0 : 1], 1);
		if (jarvis_watch_tap != NULL && !jarvis_watch_tap_held) CGEventTapEnable(jarvis_watch_tap, true);
		return event;
	}
	// What a program posted is not what the person did: Jarvis's own presses above all.
	if (CGEventGetIntegerValueField(event, kCGEventSourceUnixProcessID) != 0) return event;
	CGEventFlags flags = CGEventGetFlags(event);
	int mods = jarvis_watch_mods(flags);
	if (type == kCGEventLeftMouseDown || type == kCGEventLeftMouseUp) {
		CGPoint p = CGEventGetLocation(event);
		goNotchWatchMouse(type == kCGEventLeftMouseDown ? 1 : 2, (int)p.x, (int)p.y, mods);
		return event;
	}
	if (type != kCGEventKeyDown) return event;
	int64_t code = CGEventGetIntegerValueField(event, kCGKeyboardEventKeycode);
	int repeat = CGEventGetIntegerValueField(event, kCGKeyboardEventAutorepeat) != 0 ? 1 : 0;
	int chord = (flags & (kCGEventFlagMaskCommand | kCGEventFlagMaskControl)) != 0;
	if (code == 53) {
		// Esc is the notch's own, and no step.
		return event;
	}
	if (jarvis_watch_named(code)) {
		goNotchWatchKey((int)code, 0, mods, repeat);
		return event;
	}
	if (!chord) {
		// A key that types. Which one is not looked at, and not handed on.
		goNotchWatchKey(-1, 0, mods, repeat);
		return event;
	}
	// A shortcut: the letter or digit it is made with, and nothing else. With
	// Ctrl held the system gives the letter as its place in the alphabet.
	int letter = 0;
	UniChar chars[4];
	UniCharCount n = 0;
	CGEventKeyboardGetUnicodeString(event, 4, &n, chars);
	if (n == 1) {
		UniChar c = chars[0];
		if (c >= 1 && c <= 26) c = (UniChar)('a' + c - 1);
		if (c >= 'A' && c <= 'Z') c = (UniChar)(c - 'A' + 'a');
		if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) letter = (int)c;
	}
	// Backspace and Space are told by their key, for Cmd + Backspace and the like.
	goNotchWatchKey((code == 51 || code == 49) ? (int)code : -2, letter, mods, repeat);
	return event;
}

// Returns 1 when the tap is in, 0 when the system refused it. On the input
// thread only: a tap is served by the run loop of the thread that makes it.
static int jarvis_watch_tap_start(void) {
	if (jarvis_watch_tap != NULL) return 1;
	CGEventMask mask = CGEventMaskBit(kCGEventLeftMouseDown) | CGEventMaskBit(kCGEventLeftMouseUp) | CGEventMaskBit(kCGEventKeyDown);
	// A tap that only listens: it keeps nothing, so nothing need wait on it.
	// Should the system refuse that kind (it may want Input Monitoring beside
	// Accessibility), an active tap that keeps nothing, which Accessibility
	// covers, as before.
	CFMachPortRef tap = CGEventTapCreate(kCGSessionEventTap, kCGTailAppendEventTap, kCGEventTapOptionListenOnly,
		mask, jarvis_watch_tap_callback, NULL);
	jarvis_watch_tap_listens = tap != NULL ? 1 : 0;
	if (tap == NULL) {
		tap = CGEventTapCreate(kCGSessionEventTap, kCGTailAppendEventTap, kCGEventTapOptionDefault,
			mask, jarvis_watch_tap_callback, NULL);
	}
	if (tap == NULL) return 0;
	CFRunLoopSourceRef source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0);
	if (source == NULL) {
		CFRelease(tap);
		return 0;
	}
	jarvis_watch_tap = tap;
	jarvis_watch_tap_source = source;
	// On the input thread's run loop (notch_input_darwin.go), not the main
	// thread's.
	CFRunLoopAddSource(CFRunLoopGetCurrent(), source, kCFRunLoopCommonModes);
	CGEventTapEnable(tap, jarvis_watch_tap_held ? false : true);
	return 1;
}

// Holds the tap off, or lets it go again, while the main thread stands still.
// It only tells the system, so it is safe from any thread; the pulse's
// goroutine calls it, not the input thread.
static void jarvis_watch_tap_hold(int hold) {
	jarvis_watch_tap_held = hold;
	CFMachPortRef tap = jarvis_watch_tap;
	if (tap != NULL) CGEventTapEnable(tap, hold ? false : true);
}

static void jarvis_watch_tap_stop(void) {
	CFMachPortRef tap = jarvis_watch_tap;
	CFRunLoopSourceRef source = jarvis_watch_tap_source;
	jarvis_watch_tap = NULL;
	jarvis_watch_tap_source = NULL;
	if (tap != NULL) CGEventTapEnable(tap, false);
	if (source != NULL) {
		CFRunLoopRemoveSource(CFRunLoopGetCurrent(), source, kCFRunLoopCommonModes);
		CFRelease(source);
	}
	if (tap != NULL) {
		CFMachPortInvalidate(tap);
		CFRelease(tap);
	}
}

// 1 when this program is the one in front: the notch has the keyboard, and
// what is typed or pressed is said to it, not done in another app.
static int jarvis_watch_front_is_own(void) {
	__block int own = 0;
	void (^ask)(void) = ^{
		NSRunningApplication *app = [[NSWorkspace sharedWorkspace] frontmostApplication];
		own = (app != nil && app.processIdentifier == getpid()) ? 1 : 0;
	};
	if ([NSThread isMainThread]) ask(); else dispatch_sync(dispatch_get_main_queue(), ask);
	return own;
}
*/
import "C"

import (
	"fmt"
	"log"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

func init() {
	inputHookStart = macStartRecording
	inputHookStop = macStopRecording
	notchWatchSet = macSetWatching
	platformNotchAct = notchActMac
}

// macWatchEvent is one thing the tap saw, on its way to the worker.
type macWatchEvent struct {
	// down, up, key, record_end
	kind string
	at   lookPoint
	mods watchMods
	// key: the key's code when it has a name, -1 for a key that types, -2 for
	// a shortcut on a letter or a digit (then letter says which).
	code   int
	letter byte
	repeat bool
	// What the tap was in for when this happened. A recording comes first.
	rec, watch bool
}

var (
	// Why the tap is in. Either or both. Read on every event.
	macRecording atomic.Bool
	macWatching  atomic.Bool

	// macHookMu puts the callers of the four calls below one after another.
	macHookMu sync.Mutex
	// Under macWatchTapMu: whether the tap is in. The tap is put in and taken
	// out on the input thread, and held off by the pulse's goroutine.
	macWatchTapMu sync.Mutex
	macHookIn     bool

	// What the tap saw, on its way to the worker, which is started with the
	// first use. Made once, so that the tap never has to wait for a lock to
	// find it.
	macHookEvents = make(chan macWatchEvent, 64)
	macHookWorker sync.Once
)

// macHooksWanted has the input thread put the tap in when either use wants
// it and take it out when neither does. With macHookMu held. Putting it in
// waits for the thread's answer, for a while at most, so that a refusal is
// told to the caller; taking it out does not wait. The callers are the
// brain's requests, on goroutines that hold no lock the taps take, never the
// main thread.
func macHooksWanted() error {
	want := macRecording.Load() || macWatching.Load()
	if want && !macAXTrusted() {
		return fmt.Errorf("watching needs the Accessibility permission (System Settings, Privacy & Security, Accessibility; newer versions of macOS call the list Device Control and Data Access); grant it and start Jarvis again")
	}
	if want {
		macHookWorker.Do(func() { go macWatchWorker(macHookEvents) })
	}
	answer := make(chan bool, 1)
	gen := macHookGen.Load()
	notchInput.Do(func() { answer <- macWatchTapSettleOrForget(gen) })
	if !want {
		return nil
	}
	in, answered := notchInputAnswer(answer, notchInputAnswerWithin)
	if !answered {
		log.Printf("[notch] watch: the input thread has not put the tap in after %v; it will when it gets there", notchInputAnswerWithin)
		return nil
	}
	if !in {
		return fmt.Errorf("the system refused the tap that watches the mouse and the keys")
	}
	return nil
}

// macWatchTapSettleOrForget is macWatchTapSettle, and when the system
// refused the tap, neither use is taken to have it any more: a caller that
// stopped waiting for the answer (macHooksWanted) was told nothing went
// wrong, and must not be left believing the mouse and the keys are watched.
// The recorder is not told; the log says so. Only when no caller has said
// anything since this look was asked for (gen): a newer word is the newer
// caller's, and its own look answers it.
func macWatchTapSettleOrForget(gen uint64) bool {
	if macWatchTapSettle() {
		return true
	}
	macHookFlagsMu.Lock()
	forget := macHookGen.Load() == gen
	if forget {
		macRecording.Store(false)
		macWatching.Store(false)
	}
	macHookFlagsMu.Unlock()
	if forget {
		log.Printf("[notch] watch: the system refused the tap that watches the mouse and the keys; nothing is watched")
	}
	return false
}

// macHookFlagsMu and macHookGen: every word of a caller on what it wants is
// counted, so that a look that was asked for before it cannot undo it.
var (
	macHookFlagsMu sync.Mutex
	macHookGen     atomic.Uint64
)

// macHookFlag is a caller saying what one use wants.
func macHookFlag(flag *atomic.Bool, on bool) {
	macHookFlagsMu.Lock()
	flag.Store(on)
	macHookGen.Add(1)
	macHookFlagsMu.Unlock()
}

// macWatchTapSettle makes the tap as the two uses want it now, on the input
// thread. False when it is wanted and the system refused it.
func macWatchTapSettle() bool {
	want := macRecording.Load() || macWatching.Load()
	macWatchTapMu.Lock()
	defer macWatchTapMu.Unlock()
	switch {
	case want == macHookIn:
	case !want:
		C.jarvis_watch_tap_stop()
		macHookIn = false
	case C.jarvis_watch_tap_start() == 0:
		return false
	default:
		macHookIn = true
		if C.jarvis_watch_tap_listens_only() == 0 {
			log.Printf("[notch] watch: the system refused a tap that only listens; watching with a tap that keeps nothing, as before")
		}
	}
	return true
}

// notchWatchTapHold holds the tap off while the main thread stands still, and
// lets it go when it runs again (platformNotchInputStalled). The lock is the
// one the tap is put in and taken out under on the input thread, and nothing
// that holds it waits for anything.
func notchWatchTapHold(hold bool) {
	macWatchTapMu.Lock()
	defer macWatchTapMu.Unlock()
	C.jarvis_watch_tap_hold(boolToCInt(hold))
}

func macStartRecording() error {
	macHookMu.Lock()
	defer macHookMu.Unlock()
	macHookFlag(&macRecording, true)
	if err := macHooksWanted(); err != nil {
		macHookFlag(&macRecording, false)
		return err
	}
	return nil
}

func macStopRecording() {
	macHookMu.Lock()
	defer macHookMu.Unlock()
	macHookFlag(&macRecording, false)
	// The field that was being typed into is let go: the tap may stay in, for the notch.
	select {
	case macHookEvents <- macWatchEvent{kind: "record_end"}:
	default:
	}
	_ = macHooksWanted()
}

func macSetWatching(on bool) error {
	macHookMu.Lock()
	defer macHookMu.Unlock()
	macHookFlag(&macWatching, on)
	if err := macHooksWanted(); err != nil {
		macHookFlag(&macWatching, false)
		return err
	}
	return nil
}

func macModsOf(bits int) watchMods {
	return watchMods{Ctrl: bits&1 != 0, Alt: bits&2 != 0, Cmd: bits&4 != 0, Shift: bits&8 != 0}
}

// macWatchSend hands an event to the worker and never waits: the tap is on
// the input thread with the notch's other taps, and every key and click on
// the machine goes through it.
func macWatchSend(e macWatchEvent) {
	e.rec, e.watch = macRecording.Load(), macWatching.Load()
	if !e.rec && !e.watch {
		return
	}
	select {
	case macHookEvents <- e:
	default:
		// A dropped event is a missed step the person can show again; a stall is not.
	}
}

func macWatchMouse(kind, x, y, mods int) {
	which := "up"
	if kind == 1 {
		which = "down"
	}
	macWatchSend(macWatchEvent{kind: which, at: lookPoint{x, y}, mods: macModsOf(mods)})
}

func macWatchKey(code, letter, mods int, repeat bool) {
	macWatchSend(macWatchEvent{kind: "key", code: code, letter: byte(letter), mods: macModsOf(mods), repeat: repeat})
}

// macWatchWindow is a window as a step names it.
func macWatchWindow(win macWin) watchWindow {
	return watchWindow{ID: fmt.Sprintf("0x%x", win.ID), Pid: uint32(win.Pid), App: win.App, W: win.Rect.W, H: win.Rect.H}
}

// macWatchState is what the worker keeps between events. It is the worker's
// alone.
type macWatchState struct {
	flow watchFlow
	// Where the button last went down: the window there, and whether that was
	// one of this program's own.
	down struct {
		at      lookPoint
		win     macWin
		ok, own bool
		sampled bool
	}
	// A recording: typing has begun in a field, which is held until it is left.
	typing  bool
	field   macElem
	fieldIn macWin
	// The notch watching by itself was told "typed" and has seen no step since.
	toldTyped bool
}

// looksAt says whether this program looks at a window now. Where it does
// not, the brain hears "gap" once and nothing else.
func (s *macWatchState) looksAt(win macWin) bool {
	if why := notchLookAway(notchAppKey(win.App), win.Title); why != "" {
		if s.flow.Away() {
			recorderEmit(notchWatchEvent, map[string]any{"kind": "gap", "ts": time.Now().UnixMilli()})
		}
		return false
	}
	s.flow.Looking()
	return true
}

// macWatchWorker takes what the tap saw, in order, and does the reading the
// tap could not afford to.
func macWatchWorker(events <-chan macWatchEvent) {
	state := &macWatchState{}
	for e := range events {
		switch e.kind {
		case "record_end":
			state.dropField()
		case "down":
			// The window is read at the press, not at the release: a press can
			// close what was pressed, and bring another window up under it.
			state.down.at = e.at
			state.down.own = macOwnAt(e.at)
			state.down.win, state.down.ok = macWinAt(e.at)
			state.down.sampled = true
			if e.rec && state.typing {
				state.flushField()
			}
		case "up":
			site := state.down
			state.down.sampled = false
			if !pressSiteStillApplies(site.at.X, site.at.Y, site.sampled, e.at.X, e.at.Y) {
				// A drag, or a release whose press was not seen: where it was let go is what is meant.
				site.at = e.at
				site.own = macOwnAt(e.at)
				site.win, site.ok = macWinAt(e.at)
			}
			// A click on the notch itself is not part of any job.
			if site.own || !site.ok {
				continue
			}
			state.toldTyped = false
			if e.rec {
				state.recordClick(site.at, site.win, watchClickMods(e.mods))
			} else if e.watch {
				state.tellClick(site.at, site.win, watchClickMods(e.mods))
			}
		case "key":
			state.key(e)
		}
	}
}

func (s *macWatchState) key(e macWatchEvent) {
	// Said to the notch, not done in another app.
	if C.jarvis_watch_front_is_own() == 1 {
		return
	}
	kind, spec := watchKeyTyped, ""
	if e.code != -1 {
		code := e.code
		if code == -2 {
			code = -1
		}
		kind, spec = watchKeyMac(code, e.letter, e.mods)
	}
	switch kind {
	case watchKeyStep:
		// A shortcut that is held repeats itself: it was told when it went down.
		if e.repeat && (e.mods.Cmd || e.mods.Ctrl) {
			return
		}
		win, ok := macWinFront()
		if !ok {
			return
		}
		if e.rec {
			if (spec == "enter" || spec == "tab") && s.typing {
				s.flushField()
			}
			s.recordKeys(win, spec)
		} else if e.watch && s.looksAt(win) {
			s.flow.Step()
			s.toldTyped = false
			recorderEmit(notchWatchEvent, watchKeysPayload(macWatchWindow(win), spec, time.Now().UnixMilli()))
		}
	case watchKeyTyped:
		if e.rec {
			if !s.typing {
				s.startField()
			}
			return
		}
		if !e.watch || s.toldTyped {
			return
		}
		win, ok := macWinFront()
		if !ok || !s.looksAt(win) {
			return
		}
		s.toldTyped = true
		if s.flow.Typed() {
			recorderEmit(notchWatchEvent, map[string]any{"kind": "typed", "ts": time.Now().UnixMilli()})
		}
	}
}

// tellClick tells the brain the shape of a click: the window, and the place in it.
func (s *macWatchState) tellClick(at lookPoint, win macWin, mods string) {
	if !s.looksAt(win) {
		return
	}
	s.flow.Step()
	recorderEmit(notchWatchEvent, watchClickPayload(macWatchWindow(win), at.X-win.Rect.X, at.Y-win.Rect.Y, mods, time.Now().UnixMilli()))
}

// macPath is what a thing stands in, from the window down to its nearest
// container, as the recorder writes a path.
func macPath(e macElem) []map[string]any {
	var up []map[string]any
	cur, ok := macElemParent(e, true)
	for climb := 0; ok; climb++ {
		up = append(up, map[string]any{"role": cur.kind, "name": truncateRunes(cur.name, 40)})
		if cur.kind == "Window" || climb >= 11 {
			cur.release()
			break
		}
		next, more := macElemParent(cur, true)
		cur.release()
		cur, ok = next, more
	}
	path := make([]map[string]any, 0, len(up))
	for i := len(up) - 1; i >= 0; i-- {
		path = append(path, up[i])
	}
	return path
}

// macRef is a thing as a recorded step names it.
func macRef(e macElem) map[string]any {
	name := truncateRunes(e.name, 100)
	path := macPath(e)
	return map[string]any{
		"role": e.kind, "name": name, "stableId": "", "path": path, "ordinal": 0,
		"sig": semanticSig(e.kind, name, "", path, 0),
	}
}

func macInteraction(win macWin, action string) map[string]any {
	payload := map[string]any{"surface": "desktop", "ts": time.Now().UnixMilli(), "secure": false, "action": action}
	if win.App != "" {
		payload["app"] = win.App
	}
	if win.Title != "" {
		payload["title"] = win.Title
	}
	if win.ID != 0 {
		payload["win"] = macWatchWindow(win).payload()
	}
	return payload
}

// recordClick tells a click made during a recording: the thing that was
// clicked, as the program it is in describes it, and where in its window.
func (s *macWatchState) recordClick(at lookPoint, win macWin, mods string) {
	// A click in a never-watched app or site is left out before anything of
	// it is read (review3 S2): its window, and the ordinary window there (a
	// browser's popup is drawn over the page it belongs to), as
	// desktopNeverAtMac judges a click.
	named := [][2]string{{win.App, win.Title}}
	if under, ok := macWinAtOrdinary(at); ok {
		named = append(named, [2]string{under.App, under.Title})
	}
	if recorderLeaveOut(named...) {
		return
	}
	// A moment for the click to have done what it does, as on Windows.
	time.Sleep(60 * time.Millisecond)
	found, ok := macFound(at)
	if !ok {
		log.Printf("[recorder] dropped a click: the program it was in said nothing about what is there")
		return
	}
	defer found.release()
	// Judged again by what is at the place now, after the settle, as Windows
	// judges the element it read (review8 R3): the window there and its
	// program, as desktopNeverAtMac names a click's place.
	var again [][2]string
	if now, ok := macWinAt(at); ok {
		again = append(again, [2]string{now.App, now.Title})
		if app := macAppName(now.Pid); app != "" {
			again = append(again, [2]string{app, ""})
		}
	}
	if recorderLeaveOutAgain(again...) {
		return
	}
	payload := macInteraction(win, "click")
	payload["secure"] = found.secure
	payload["ref"] = macRef(found)
	payload["pt"] = map[string]any{"x": at.X - win.Rect.X, "y": at.Y - win.Rect.Y}
	if mods != "" {
		payload["mods"] = mods
	}
	// The kind of thing, never its name: a name is something read off the screen.
	log.Printf("[recorder] click: a %s", found.kind)
	emitInteraction(payload)
}

// recordKeys tells a named key or a shortcut pressed during a recording.
func (s *macWatchState) recordKeys(win macWin, keys string) {
	// Keys go to the frontmost app: judged by it, as the agent's are (review8 R2).
	if named, own := macRecordFrontNames(); !own && recorderLeaveOut(named...) {
		return
	}
	payload := macInteraction(win, "press_keys")
	payload["value"] = keys
	log.Printf("[recorder] press_keys: %s", keys)
	emitInteraction(payload)
}

// startField remembers the thing that has the keyboard at the first key that
// types, so that what it holds can be read when it is left.
func (s *macWatchState) startField() {
	win, ok := macWinFront()
	if !ok {
		return
	}
	// Typing in a never-watched app or site is left out, its field unread
	// (review3 S2), judged by the frontmost app the keys go to (review8 R2).
	if named, own := macRecordFrontNames(); !own && recorderLeaveOut(named...) {
		s.dropField()
		return
	}
	field, ok := macFocusedElem(win.Pid, true)
	if !ok {
		return
	}
	s.dropField()
	s.typing, s.field, s.fieldIn = true, field, win
}

// macRecordFrontNames is what keys and typing are judged by in a recording,
// as the agent's keys are (desktopNeverInFrontMac, review4 D3): the
// frontmost app and its top window's title, and the front ordinary window
// only when that cannot be read. own: Jarvis itself is in front.
func macRecordFrontNames() (named [][2]string, own bool) {
	if app, title, own, ok := macFrontApp(); ok {
		if own {
			return nil, true
		}
		return [][2]string{{app, title}}, false
	}
	if front, ok := macWinFront(); ok {
		return [][2]string{{front.App, front.Title}}, false
	}
	return nil, false
}

func (s *macWatchState) dropField() {
	if s.typing {
		s.field.release()
	}
	s.typing = false
	s.field = macElem{}
}

// The longest a field's words may be for a step that types them again
// (NOTCH_PLACED_TEXT_MAX in the brain's src/notch/teach.ts). A longer one is
// told one sign longer, and the brain then keeps no such step.
const macRecordValueMax = 2000

// flushField tells what was typed into the field that is being left: what
// the field holds now, read from the program. What is typed into a password
// field is never read, and is told as a field with no value.
func (s *macWatchState) flushField() {
	if !s.typing {
		return
	}
	field, win := s.field, s.fieldIn
	s.typing = false
	s.field = macElem{}
	defer field.release()
	// The field's window is judged again before its words are read and sent
	// (review8 R1): at the first key its site may not have been known.
	if recorderLeaveOut([2]string{win.App, win.Title}) {
		return
	}
	payload := macInteraction(win, "set_value")
	payload["secure"] = field.secure
	payload["ref"] = macRef(field)
	if !field.secure {
		// Whole, or longer than the brain takes: never a part passed off as the whole.
		payload["value"] = macElemHolds(field, macRecordValueMax)
	}
	log.Printf("[recorder] set_value: a %s (secure=%v)", field.kind, field.secure)
	emitInteraction(payload)
}

// ---------------------------------------------------------------------------
// notch.act
// ---------------------------------------------------------------------------

// One thing at a time: two jobs do not share the pointer.
var macActMu sync.Mutex

// macActWindow finds the window a step named, as it is now. It refuses a
// window that is gone or put away, or whose number another program now has.
func macActWindow(act notchAct) (macWin, *notchActError) {
	var id uint32
	if _, err := fmt.Sscanf(act.Win.ID, "0x%x", &id); err != nil || id == 0 {
		return macWin{}, &notchActError{"gone", "the window is not named as a step names one"}
	}
	win, ok := macWinByID(id)
	if !ok || uint32(win.Pid) != act.Win.Pid {
		return macWin{}, &notchActError{"gone", "the window is not there any more"}
	}
	return win, nil
}

// macActFront waits a moment for a window to be the one the person is in: a
// click that brings a window forward is answered a little before it is there.
func macActFront(id uint32) bool {
	for try := 0; try < 30; try++ {
		if front, ok := macWinFront(); ok && front.ID == id {
			return true
		}
		time.Sleep(20 * time.Millisecond)
	}
	return false
}

// macActPress sends Jarvis's pointer to a place and presses there. want is
// the window the press is meant for, or 0 for whatever is at the place.
func macActPress(act notchAct, at lookPoint, want uint32) *notchActError {
	if macOwnAt(at) {
		return &notchActError{"own", "one of Jarvis's own windows is at that place"}
	}
	under, ok := macWinAt(at)
	switch {
	case !ok:
		return &notchActError{"outside", "there is no window at that place"}
	case want != 0 && under.ID != want:
		return &notchActError{"covered", "another window is over that place"}
	}
	if hands := notchActHands(); hands != nil {
		// The pointer is seen to land before anything happens there.
		if took := hands.HandTo(act.Hand, at, false); took > 0 {
			time.Sleep(took + 40*time.Millisecond)
		}
	}
	// A sheet of Jarvis's own can have come up there meanwhile.
	if macOwnAt(at) {
		return &notchActError{"own", "one of Jarvis's own windows came up at that place"}
	}
	macClick(at, act.Mods, act.Double)
	return nil
}

// macActPlatform is what the Mac gives the verbs of notch.act (notch_act.go).
type macActPlatform struct{}

func macActWinOf(win macWin) actWin {
	return actWin{watchWindow: macWatchWindow(win), Rect: win.Rect, ref: uintptr(win.ID), title: win.Title}
}

func (macActPlatform) WindowNow(act notchAct) (actWin, *notchActError) {
	win, refusal := macActWindow(act)
	if refusal != nil {
		return actWin{}, refusal
	}
	return macActWinOf(win), nil
}

// Front: the window the person is in, past Jarvis's own (macWinFront).
func (macActPlatform) Front() (actWin, bool) {
	win, ok := macWinFront()
	if !ok {
		return actWin{}, false
	}
	return macActWinOf(win), true
}

func (macActPlatform) Find(app string, w, h int) (actWin, bool) {
	win, ok := macWinFind(app, w, h)
	if !ok {
		return actWin{}, false
	}
	return macActWinOf(win), true
}

// BringForward: its program is made the active one, and the window is waited for.
// macWinFront passes over Jarvis's own windows, so while Jarvis is the one in
// front the window is brought forward all the same.
func (macActPlatform) BringForward(w actWin) (bool, bool) {
	if front, ok := macWinFront(); ok && front.ID == uint32(w.ref) && !macOwnFront() {
		return false, false
	}
	macActivate(int(w.Pid))
	return true, macActFront(uint32(w.ref))
}

// Title is what the window called itself when it was found.
func (macActPlatform) Title(w actWin) string { return w.title }

func (macActPlatform) Pointer() lookPoint { return macPointer() }

// Pixels: one pixel to a point, so that what is measured is in the points
// every place is counted in.
func (macActPlatform) Pixels(strip lookRect) ([]uint32, int, int, bool) {
	shot := macCapture(strip, true)
	if shot == nil {
		return nil, 0, 0, false
	}
	pixels, width, height := shot.pixels()
	shot.close()
	return pixels, width, height, true
}

func (macActPlatform) PitchUnit() string { return "points" }

func (macActPlatform) WaitFront(w actWin) bool { return macActFront(uint32(w.ref)) }

// Reach: keys pressed while Jarvis is the program in front go to Jarvis's own
// window. macWinFront (and so WaitFront) passes over it and cannot say that,
// so the system is asked, as the paste in front asks it.
func (macActPlatform) Reach(w actWin) *notchActError {
	if macOwnFront() {
		return &notchActError{"own", "one of Jarvis's own windows is in front"}
	}
	return nil
}

func (macActPlatform) Press(act notchAct, at lookPoint, w actWin) *notchActError {
	return macActPress(act, at, uint32(w.ref))
}

func (macActPlatform) Keys(spec string) error { return macPressKeys(spec) }

// Type: words typed on the Mac cannot fail.
func (macActPlatform) Type(text string) error {
	macType(text)
	return nil
}

// CopyKeys: on a Mac a copy is Cmd + C, whatever the job that asks for one
// was shown on.
func (macActPlatform) CopyKeys(asked string) string {
	if asked == "" || asked == "ctrl,c" {
		return "cmd,c"
	}
	return asked
}

func (macActPlatform) PasteKeys() string { return "cmd,v" }

// PlainText: a Mac's line ends are one sign, not two.
func (macActPlatform) PlainText(text string) string { return strings.ReplaceAll(text, "\r\n", "\n") }

func (macActPlatform) Clip() actClip { return macClip{} }

// PasteFront: never into Jarvis's own window. macWinFront passes over it,
// Cmd + V would not, so the system is asked which program is in front.
func (macActPlatform) PasteFront() (actWin, *notchActError) {
	if macOwnFront() {
		return actWin{}, &notchActError{"own", "one of Jarvis's own windows is in front"}
	}
	front, ok := macWinFront()
	if !ok {
		return actWin{}, &notchActError{"gone", "no window is in front"}
	}
	win := macActWinOf(front)
	// Cmd + V goes to the frontmost application, which is what the "never
	// watch" check judges (review4 D3): when only a floating panel of it is
	// up, the top ordinary window is another program's.
	if app, title, own, known := macFrontApp(); known && !own && app != "" {
		win.App, win.title = app, title
	}
	return win, nil
}

func (macActPlatform) AppAt(at lookPoint) string {
	under, _ := macWinAt(at)
	return under.App
}

// AppOf: the Mac names a window's program as the where-observer does.
func (macActPlatform) AppOf(w actWin) string { return w.App }

func (macActPlatform) WindowAt(at lookPoint) (actWin, bool) {
	target, ok := macWinAt(at)
	return macActWinOf(target), ok
}

// Again: the window as it was found is what is told.
func (macActPlatform) Again(w actWin) actWin { return w }

// macClip is the Mac's pasteboard, which counts its changes.
type macClip struct{}

func (macClip) Text() (string, bool)        { return macClipText() }
func (macClip) Set(plain, html string) bool { return macClipSet(plain, html) }
func (macClip) SetText(text string) bool    { return macClipSet(text, "") }
func (macClip) Clear() bool                 { return macClipClear() }
func (macClip) Seq() (int64, bool)          { return macClipCount(), true }

func notchActMac(act notchAct) (*RPCResult, error) {
	if !macAXTrusted() {
		return nil, fmt.Errorf("notch.act: the Accessibility permission is not given")
	}
	macActMu.Lock()
	defer macActMu.Unlock()
	// Every verb is the same on every system (notch_act.go).
	if result, err, handled := (notchActor{p: macActPlatform{}, hands: notchActHands(), away: notchLookAway, acts: notchActAway}).run(act); handled {
		return result, err
	}
	return nil, fmt.Errorf("notch.act: do must be click, keys, type, copy, paste, hand, home, front, find, count or pitch")
}

// watchMacTapOffs is how many times the system switched this tap off, by
// timeout and by user input, since the last ask (notchLogTapsAndSecureInput).
func watchMacTapOffs() (timeout, user int) {
	var t, u C.int
	C.jarvis_watch_tap_offs(&t, &u)
	return int(t), int(u)
}
