package main

import (
	"bytes"
	"fmt"
	"log"
	"reflect"
	"strings"
	"testing"
	"time"
)

// notch.act, as tables: what each verb answers, what it does on the way
// (Jarvis's pointers, a window brought forward) and what it writes to the
// log, for each window and pointer a step can meet.
//
// The rows are Windows and the Mac as they are on notch/main (9e7baec27):
// notch_watch_windows.go notchActWindows and notch_watch_darwin.go
// notchActMac. actWinThen and actMacThen below are that code written out
// again over a fake desktop: the same calls in the same order, with Win32 and
// the Mac's window list swapped for the fake. Every table runs against both
// copies, so a row that does not hold there is a row that is wrong about
// today. The waits for a window to come forward are the same loops with no
// sleep.

// ---------------------------------------------------------------------------
// The fake desktop
// ---------------------------------------------------------------------------

type actFakeWin struct {
	id    uint32
	pid   uint32
	app   string
	title string
	rect  lookRect
	// One of Jarvis's own; put away; closed.
	own, small, gone bool
	// Runs as administrator: Windows sends it no keys.
	elevated bool
	// The program a Store app's frame (app: ApplicationFrameHost.exe) holds,
	// as the where-observer names it (whereAppOf).
	hosted string
}

type actWorld struct {
	// Top first.
	wins []*actFakeWin
	// The window in front (0: none).
	fg uint32
	// Whether a window asked to come forward does.
	raises bool
	// The system's own pointer.
	pointer lookPoint
	// Rows drawn on the screen this many pixels apart (0: none), from y 0.
	rows int
	// Where the rows begin, down the screen.
	rowsFrom int
	// What was done: Jarvis's pointers, windows brought forward.
	did []string
	// Jarvis's pointers; nil: the look has none.
	hands *actHands
	// The clipboard: what it holds, whether it holds words, and how often
	// it changed (the Mac counts that).
	clipText string
	clipHas  bool
	clipSeq  int64
	// It refuses to be written, or emptied.
	clipSetFails, clipClearFails bool
	// What a copy in the window in front puts on the clipboard ("" nothing),
	// and after how many looks at the clipboard it is there.
	selection string
	copyLate  int
	// A copy puts something on the clipboard that is not words.
	copiesNoWords bool
	// Keys and typing fail; a press is refused.
	keysFail, typeFail bool
	pressRefuse        *notchActError
}

// The fake's own clock: a wait is written down, not waited.
func (w *actWorld) sleep(d time.Duration) { w.did = append(w.did, fmt.Sprintf("sleep %v", d)) }

// at is the window at a place: the topmost that holds it.
func (w *actWorld) at(p lookPoint) uint32 {
	for _, f := range w.wins {
		if !f.gone && !f.small && f.rect.holds(p.X, p.Y) {
			return f.id
		}
	}
	return 0
}

// press is a platform's press (notchActPress, macActPress), which stays the
// platform's own: written down, refused when the test says so, and the
// window pressed in comes forward.
func (w *actWorld) press(act notchAct, at lookPoint, want uint32) *notchActError {
	w.did = append(w.did, fmt.Sprintf("press %d,%d for 0x%x mods %q twice %v", at.X, at.Y, want, act.Mods, act.Double))
	if w.pressRefuse != nil {
		return w.pressRefuse
	}
	if under := w.at(at); under != 0 && w.raises {
		w.fg = under
	}
	return nil
}

func (w *actWorld) keys(spec string) error {
	w.did = append(w.did, "keys "+spec)
	if w.keysFail {
		return fmt.Errorf("the keys could not be sent")
	}
	if (spec == "ctrl,c" || spec == "cmd,c" || spec == "ctrl,insert") && w.selection != "" {
		if w.copyLate == 0 {
			w.clipPut(w.selection)
		}
	}
	if (spec == "ctrl,c" || spec == "cmd,c") && w.copiesNoWords {
		// Something that is not words (a picture): the clipboard changes
		// and holds no text.
		w.clipSeq++
	}
	return nil
}

func (w *actWorld) typeText(text string) error {
	w.did = append(w.did, "type "+text)
	if w.typeFail {
		return fmt.Errorf("the words could not be typed")
	}
	return nil
}

func (w *actWorld) clipPut(text string) {
	w.clipText, w.clipHas = text, true
	w.clipSeq++
}

func (w *actWorld) clipSet(plain, html string) bool {
	w.did = append(w.did, fmt.Sprintf("clip set %q %q", plain, html))
	if w.clipSetFails {
		return false
	}
	w.clipPut(plain)
	return true
}

func (w *actWorld) clipClear() bool {
	w.did = append(w.did, "clip clear")
	if w.clipClearFails {
		return false
	}
	w.clipText, w.clipHas = "", false
	w.clipSeq++
	return true
}

// clipRead is a look at the clipboard: a late copy lands after so many.
func (w *actWorld) clipRead() (string, bool) {
	if w.copyLate > 0 {
		w.copyLate--
		if w.copyLate == 0 && w.selection != "" {
			w.clipPut(w.selection)
		}
	}
	return w.clipText, w.clipHas
}

func (w *actWorld) clipCount() int64 {
	if w.copyLate > 0 {
		w.copyLate--
		if w.copyLate == 0 && w.selection != "" {
			w.clipPut(w.selection)
		}
	}
	return w.clipSeq
}

func (w *actWorld) win(id uint32) *actFakeWin {
	for _, f := range w.wins {
		if f.id == id && !f.gone {
			return f
		}
	}
	return nil
}

// The screen as 0xRRGGBB: a dark line every `rows` pixels down.
func (w *actWorld) pixel(x, y int) uint32 {
	if w.rows > 0 && y >= w.rowsFrom && (y-w.rowsFrom)%w.rows == 0 {
		return 0x102030
	}
	return 0xf0f0f0
}

func (w *actWorld) capture(strip lookRect) ([]uint32, int, int) {
	out := make([]uint32, 0, strip.W*strip.H)
	for y := strip.Y; y < strip.Y+strip.H; y++ {
		for x := strip.X; x < strip.X+strip.W; x++ {
			out = append(out, w.pixel(x, y))
		}
	}
	return out, strip.W, strip.H
}

// actHands are Jarvis's pointers, and the look's reading for a count.
type actHands struct {
	*fakeHands
	w *actWorld
	// What the look reads at a place.
	thing func(at lookPoint) (lookThing, bool)
}

func (h *actHands) HandTo(n int, at lookPoint, beside bool) time.Duration {
	h.w.did = append(h.w.did, fmt.Sprintf("hand %d to %d,%d beside %v", n, at.X, at.Y, beside))
	return 120 * time.Millisecond
}
func (h *actHands) HandsHome() { h.w.did = append(h.w.did, "hands home") }
func (h *actHands) ThingAt(at lookPoint, light bool) (lookThing, bool) {
	// A light reading leaves out what a count goes by.
	if h.thing == nil || light {
		return lookThing{}, false
	}
	return h.thing(at)
}

// Snapshot is the look's copy of a display on Windows: blue, green, red and
// a byte that is not looked at.
func (h *actHands) Snapshot(r lookRect) lookSnapshot {
	if r.empty() {
		return nil
	}
	px, width, height := h.w.capture(r)
	shot := &lookShot{pixels: make([]byte, width*height*4), w: width, h: height, x: r.X, y: r.Y}
	for i, p := range px {
		shot.pixels[i*4], shot.pixels[i*4+1], shot.pixels[i*4+2], shot.pixels[i*4+3] = byte(p), byte(p>>8), byte(p>>16), 0x77
	}
	return shot
}

// lookHands of the world, nil when it has none (as an interface).
func (w *actWorld) lookHands() lookHands {
	if w.hands == nil {
		return nil
	}
	return w.hands
}

// ---- Windows' calls, over the fake ----

// actWatchWin is watchWin of notch_watch_windows.go.
type actWatchWin struct {
	watchWindow
	left, top int
}

func (w *actWorld) winFront() uint32 { return w.fg }
func (w *actWorld) winOf(id uint32) (actWatchWin, bool) {
	f := w.win(id)
	if f == nil {
		return actWatchWin{}, false
	}
	return actWatchWin{watchWindow: watchWindow{ID: fmt.Sprintf("0x%x", f.id), Pid: f.pid, App: f.app, W: f.rect.W, H: f.rect.H}, left: f.rect.X, top: f.rect.Y}, true
}
func (w *actWorld) winSetFront(id uint32) {
	w.did = append(w.did, fmt.Sprintf("raise 0x%x", id))
	if w.raises {
		w.fg = id
	}
}
func (w *actWorld) winTitle(id uint32) string {
	if f := w.win(id); f != nil {
		return f.title
	}
	return ""
}

// ---- the Mac's calls, over the fake ----

type actMacWin struct {
	ID    uint32
	Pid   int
	Rect  lookRect
	App   string
	Title string
}

func actMacOf(f *actFakeWin) actMacWin {
	return actMacWin{ID: f.id, Pid: int(f.pid), Rect: f.rect, App: f.app, Title: f.title}
}

func (w *actWorld) macByID(id uint32) (actMacWin, bool) {
	f := w.win(id)
	if f == nil {
		return actMacWin{}, false
	}
	return actMacOf(f), true
}

// macFront passes over Jarvis's own windows.
func (w *actWorld) macFront() (actMacWin, bool) {
	if f := w.win(w.fg); f != nil && !f.own {
		return actMacOf(f), true
	}
	for _, f := range w.wins {
		if !f.gone && !f.own && !f.small {
			return actMacOf(f), true
		}
	}
	return actMacWin{}, false
}

// macOwnFront is whether Jarvis is the program in front (macOwnFront).
func (w *actWorld) macOwnFront() bool {
	f := w.win(w.fg)
	return f != nil && f.own
}

func (w *actWorld) macFind(app string, width, height int) (actMacWin, bool) {
	for _, f := range w.wins {
		if app != "" && !f.gone && !f.own && !f.small && strings.EqualFold(f.app, app) && absInt(f.rect.W-width) <= 2 && absInt(f.rect.H-height) <= 2 {
			return actMacOf(f), true
		}
	}
	return actMacWin{}, false
}

func (w *actWorld) macActivate(pid int) {
	w.did = append(w.did, fmt.Sprintf("activate %d", pid))
	if !w.raises {
		return
	}
	for _, f := range w.wins {
		if !f.gone && int(f.pid) == pid {
			w.fg = f.id
			return
		}
	}
}

func (w *actWorld) macCapture(strip lookRect) ([]uint32, int, int, bool) {
	if strip.empty() {
		return nil, 0, 0, false
	}
	px, width, height := w.capture(strip)
	return px, width, height, true
}

// ---------------------------------------------------------------------------
// Windows as it is (notch_watch_windows.go: notchActWindowNow, notchActWindows)
// ---------------------------------------------------------------------------

func (w *actWorld) winThenWindowNow(act notchAct) (uint32, lookRect, *notchActError) {
	var id uint64
	if _, err := fmt.Sscanf(act.Win.ID, "0x%x", &id); err != nil {
		id = 0
	}
	hwnd := uint32(id)
	f := w.win(hwnd)
	if hwnd == 0 || f == nil || f.pid != act.Win.Pid {
		return 0, lookRect{}, &notchActError{"gone", "the window is not there any more"}
	}
	if f.own {
		return 0, lookRect{}, &notchActError{"own", "that is one of Jarvis's own windows"}
	}
	if f.small {
		return 0, lookRect{}, &notchActError{"gone", "the window is put away"}
	}
	win, ok := w.winOf(hwnd)
	if !ok {
		return 0, lookRect{}, &notchActError{"gone", "the window could not be read"}
	}
	return hwnd, lookRect{win.left, win.top, win.W, win.H}, nil
}

func (w *actWorld) winThenAct(act notchAct) (*RPCResult, error) {
	done := func(more map[string]any) (*RPCResult, error) {
		result := map[string]any{"done": true}
		for key, value := range more {
			result[key] = value
		}
		return &RPCResult{Result: result}, nil
	}
	refuse := func(err *notchActError) (*RPCResult, error) {
		log.Printf("[notch] act: %s was not done: %s", act.Do, err.Why)
		return notchActRefusal(err), nil
	}
	switch act.Do {
	case "home":
		if hands := w.lookHands(); hands != nil {
			hands.HandsHome()
		}
		return done(nil)

	case "front":
		hwnd := w.winFront()
		win, ok := w.winOf(hwnd)
		if !ok || w.win(hwnd).own {
			return refuse(&notchActError{"gone", "no window is in front"})
		}
		return done(map[string]any{"win": win.payload(), "app": win.App})

	case "find":
		same := func(win actWatchWin) bool {
			return absInt(win.W-act.Win.W) <= 2 && absInt(win.H-act.Win.H) <= 2
		}
		found := func(hwnd uint32, win actWatchWin) (*RPCResult, error) {
			if act.Front && w.winFront() != hwnd {
				w.winSetFront(hwnd)
				for try := 0; try < 15 && w.winFront() != hwnd; try++ {
				}
				log.Printf("[notch] act: the window of a job was brought forward: %v", w.winFront() == hwnd)
			}
			return done(map[string]any{"win": win.payload(), "app": win.App})
		}
		if hwnd, _, refusal := w.winThenWindowNow(act); refusal == nil {
			if win, ok := w.winOf(hwnd); ok && same(win) {
				return found(hwnd, win)
			}
		}
		if act.App != "" {
			for _, top := range w.wins {
				if top.gone || top.own {
					continue
				}
				if top.small {
					continue
				}
				if win, ok := w.winOf(top.id); ok && strings.EqualFold(win.App, act.App) && same(win) {
					return found(top.id, win)
				}
			}
		}
		return refuse(&notchActError{"gone", "no window of that program is there at that size"})

	case "hand":
		hands := w.lookHands()
		if hands == nil {
			return refuse(&notchActError{"failed", "no pointer here"})
		}
		var at lookPoint
		if act.Beside && !act.Screen && act.Win.ID == "" {
			p := w.pointer
			at = lookPoint{p.X + 18, p.Y + 14}
		} else {
			rect := lookRect{}
			if !act.Screen {
				var refusal *notchActError
				if _, rect, refusal = w.winThenWindowNow(act); refusal != nil {
					return refuse(refusal)
				}
			}
			var err error
			if at, err = notchActPlace(act, rect); err != nil {
				return refuse(err.(*notchActError))
			}
		}
		took := hands.HandTo(act.Hand, at, act.Beside)
		return done(map[string]any{"ms": took.Milliseconds()})

	case "count":
		hands := w.lookHands()
		if hands == nil {
			return done(map[string]any{"known": false, "left": 0})
		}
		hwnd, rect, refusal := w.winThenWindowNow(act)
		if refusal != nil {
			return refuse(refusal)
		}
		win, _ := w.winOf(hwnd)
		if actAway(notchAppKey(win.App), w.winTitle(hwnd)) != "" {
			return done(map[string]any{"known": false, "left": 0})
		}
		left, known := watchCountLeft(func(k int) (lookThing, bool) {
			x, y := act.X+k*act.Dx, act.Y+k*act.Dy
			if x < 0 || y < 0 || x >= rect.W || y >= rect.H {
				return lookThing{}, false
			}
			return hands.ThingAt(lookPoint{rect.X + x, rect.Y + y}, false)
		}, act.Most)
		log.Printf("[notch] act: counted what is left: %d (could tell: %v)", left, known)
		return done(map[string]any{"known": known, "left": left})

	case "pitch":
		hands := w.lookHands()
		hwnd, rect, refusal := w.winThenWindowNow(act)
		if refusal != nil {
			return refuse(refusal)
		}
		unknown := map[string]any{"known": false, "dy": 0}
		win, _ := w.winOf(hwnd)
		if hands == nil || actAway(notchAppKey(win.App), w.winTitle(hwnd)) != "" {
			return done(unknown)
		}
		at, err := notchActPlace(act, rect)
		if err != nil {
			return refuse(err.(*notchActError))
		}
		strip := watchStrip(rect, at, float64(act.Dy))
		shot, _ := hands.Snapshot(strip).(*lookShot)
		if strip.empty() || shot == nil || len(shot.pixels) < shot.w*shot.h*4 {
			return done(unknown)
		}
		pixels := make([]uint32, shot.w*shot.h)
		for i := range pixels {
			pixels[i] = uint32(shot.pixels[i*4+2])<<16 | uint32(shot.pixels[i*4+1])<<8 | uint32(shot.pixels[i*4])
		}
		exact, why, ok := watchRowStep(pixels, shot.w, shot.h, float64(act.Dy), at.Y-strip.Y)
		if !ok {
			log.Printf("[notch] act: no rows could be seen at that place: %s (the hand went %d)", why, act.Dy)
			return done(unknown)
		}
		if act.Dy < 0 {
			exact = -exact
		}
		log.Printf("[notch] act: the rows there are %.2f pixels apart a step (the hand went %d)", exact, act.Dy)
		return done(map[string]any{"known": true, "dy": exact})

	case "click":
		var hwnd uint32
		rect := lookRect{}
		if !act.Screen {
			var refusal *notchActError
			if hwnd, rect, refusal = w.winThenWindowNow(act); refusal != nil {
				return refuse(refusal)
			}
		}
		at, err := notchActPlace(act, rect)
		if err != nil {
			return refuse(err.(*notchActError))
		}
		if refusal := w.press(act, at, hwnd); refusal != nil {
			return refuse(refusal)
		}
		return done(nil)

	case "keys":
		if refusal := w.winThenKeysIn(act, act.Keys); refusal != nil {
			return refuse(refusal)
		}
		return done(nil)

	case "type":
		hwnd, _, refusal := w.winThenWindowNow(act)
		if refusal != nil {
			return refuse(refusal)
		}
		if !w.winThenFront(hwnd) {
			return refuse(&notchActError{"front", "another window is in front"})
		}
		if w.win(hwnd).elevated {
			return refuse(&notchActError{"elevated", "that window runs as administrator"})
		}
		if err := w.typeText(act.Text); err != nil {
			return refuse(&notchActError{"failed", err.Error()})
		}
		return done(nil)

	case "copy":
		for i := 0; i < act.Right; i++ {
			if refusal := w.winThenKeysIn(act, "shift,right"); refusal != nil {
				return refuse(refusal)
			}
		}
		for i := 0; i < act.Down; i++ {
			if refusal := w.winThenKeysIn(act, "shift,down"); refusal != nil {
				return refuse(refusal)
			}
		}
		if act.Right+act.Down > 0 {
			w.sleep(60 * time.Millisecond)
		}
		if !w.clipClear() {
			return refuse(&notchActError{"failed", "the clipboard could not be emptied"})
		}
		keys := act.Keys
		if keys == "" {
			keys = "ctrl,c"
		}
		if refusal := w.winThenKeysIn(act, keys); refusal != nil {
			return refuse(refusal)
		}
		text := ""
		for try := 0; try < 36; try++ {
			w.sleep(25 * time.Millisecond)
			if got, ok := w.clipRead(); ok {
				text = got
				break
			}
		}
		return done(clipShapeOf(text).payload())

	case "paste":
		plain, html, shape := pasteFlavours(act)
		if act.Front {
			front := w.fg
			switch {
			case front == 0:
				return refuse(&notchActError{"gone", "no window is in front"})
			case w.win(front).own:
				return refuse(&notchActError{"own", "one of Jarvis's own windows is in front"})
			case w.win(front).elevated:
				return refuse(&notchActError{"elevated", "that window runs as administrator"})
			}
			if !w.clipSet(plain, html) {
				return refuse(&notchActError{"failed", "the clipboard could not be written"})
			}
			if err := w.keys("ctrl,v"); err != nil {
				return refuse(&notchActError{"failed", err.Error()})
			}
			w.sleep(120 * time.Millisecond)
			win, _ := w.winOf(front)
			return done(map[string]any{"win": win.payload(), "app": win.App, "shape": clipShapeOf(shape).payload()})
		}
		var hwnd uint32
		rect := lookRect{}
		if !act.Screen {
			var refusal *notchActError
			if hwnd, rect, refusal = w.winThenWindowNow(act); refusal != nil {
				return refuse(refusal)
			}
		}
		at, err := notchActPlace(act, rect)
		if err != nil {
			return refuse(err.(*notchActError))
		}
		if act.Screen && !notchActStillIn(act.In, notchAppKey(w.appOf(w.at(at)))) {
			return refuse(&notchActError{"changed", "another program is at that place now"})
		}
		before, had := w.clipRead()
		if !w.clipSet(plain, html) {
			return refuse(&notchActError{"failed", "the clipboard could not be written"})
		}
		restore := func() {
			if had {
				w.did = append(w.did, fmt.Sprintf("clip put back %q", before))
				w.clipPut(before)
			} else {
				w.clipClear()
			}
		}
		if refusal := w.press(act, at, hwnd); refusal != nil {
			restore()
			return refuse(refusal)
		}
		target := w.at(at)
		if !w.winThenFront(target) || (w.win(target) != nil && w.win(target).elevated) {
			restore()
			return refuse(&notchActError{"front", "the window at that place did not come to the front"})
		}
		w.sleep(80 * time.Millisecond)
		if err := w.keys("ctrl,v"); err != nil {
			restore()
			return refuse(&notchActError{"failed", err.Error()})
		}
		w.sleep(120 * time.Millisecond)
		win, _ := w.winOf(target)
		return done(map[string]any{
			"win": win.payload(), "app": win.App,
			"pt":    map[string]any{"x": at.X - win.left, "y": at.Y - win.top},
			"shape": clipShapeOf(shape).payload(),
		})
	}
	return nil, fmt.Errorf("not a verb of this table: %s", act.Do)
}

// winThenFront is notchActFront: the window is in front, or comes there in
// a moment.
func (w *actWorld) winThenFront(hwnd uint32) bool {
	for try := 0; try < 30; try++ {
		if w.fg == hwnd {
			return true
		}
	}
	return false
}

// winThenKeysIn is notchActKeysIn.
func (w *actWorld) winThenKeysIn(act notchAct, keys string) *notchActError {
	hwnd, _, refusal := w.winThenWindowNow(act)
	if refusal != nil {
		return refusal
	}
	if !w.winThenFront(hwnd) {
		return &notchActError{"front", "another window is in front"}
	}
	if w.win(hwnd).elevated {
		return &notchActError{"elevated", "that window runs as administrator"}
	}
	if err := w.keys(keys); err != nil {
		return &notchActError{"failed", err.Error()}
	}
	return nil
}

func (w *actWorld) appOf(id uint32) string {
	if f := w.win(id); f != nil {
		if f.hosted != "" {
			return f.hosted
		}
		return f.app
	}
	return ""
}

// ---------------------------------------------------------------------------
// The Mac as it is (notch_watch_darwin.go: macActWindow, notchActMac)
// ---------------------------------------------------------------------------

func (w *actWorld) macThenWindow(act notchAct) (actMacWin, *notchActError) {
	var id uint32
	if _, err := fmt.Sscanf(act.Win.ID, "0x%x", &id); err != nil || id == 0 {
		return actMacWin{}, &notchActError{"gone", "the window is not named as a step names one"}
	}
	win, ok := w.macByID(id)
	if !ok || uint32(win.Pid) != act.Win.Pid {
		return actMacWin{}, &notchActError{"gone", "the window is not there any more"}
	}
	return win, nil
}

func (w *actWorld) macThenFront(id uint32) bool {
	for try := 0; try < 30; try++ {
		if front, ok := w.macFront(); ok && front.ID == id {
			return true
		}
	}
	return false
}

func actMacPayload(win actMacWin) watchWindow {
	return watchWindow{ID: fmt.Sprintf("0x%x", win.ID), Pid: uint32(win.Pid), App: win.App, W: win.Rect.W, H: win.Rect.H}
}

func (w *actWorld) macThenAct(act notchAct) (*RPCResult, error) {
	done := func(more map[string]any) (*RPCResult, error) {
		result := map[string]any{"done": true}
		for key, value := range more {
			result[key] = value
		}
		return &RPCResult{Result: result}, nil
	}
	refuse := func(err *notchActError) (*RPCResult, error) {
		log.Printf("[notch] act: %s was not done: %s", act.Do, err.Why)
		return notchActRefusal(err), nil
	}
	place := func() (lookPoint, uint32, *notchActError) {
		rect, want := lookRect{}, uint32(0)
		if !act.Screen {
			win, refusal := w.macThenWindow(act)
			if refusal != nil {
				return lookPoint{}, 0, refusal
			}
			rect, want = win.Rect, win.ID
		}
		at, err := notchActPlace(act, rect)
		if err != nil {
			return lookPoint{}, 0, err.(*notchActError)
		}
		return at, want, nil
	}
	switch act.Do {
	case "home":
		if hands := w.lookHands(); hands != nil {
			hands.HandsHome()
		}
		return done(nil)

	case "front":
		win, ok := w.macFront()
		if !ok {
			return refuse(&notchActError{"gone", "no window is in front"})
		}
		return done(map[string]any{"win": actMacPayload(win).payload(), "app": win.App})

	case "find":
		same := func(win actMacWin) bool {
			return absInt(win.Rect.W-act.Win.W) <= 2 && absInt(win.Rect.H-act.Win.H) <= 2
		}
		found := func(win actMacWin) (*RPCResult, error) {
			if act.Front {
				if front, ok := w.macFront(); !ok || front.ID != win.ID {
					w.macActivate(win.Pid)
					log.Printf("[notch] act: the window of a job was brought forward: %v", w.macThenFront(win.ID))
				}
			}
			return done(map[string]any{"win": actMacPayload(win).payload(), "app": win.App})
		}
		if win, refusal := w.macThenWindow(act); refusal == nil && same(win) {
			return found(win)
		}
		if win, ok := w.macFind(act.App, act.Win.W, act.Win.H); ok {
			return found(win)
		}
		return refuse(&notchActError{"gone", "no window of that program is there at that size"})

	case "hand":
		hands := w.lookHands()
		if hands == nil {
			return refuse(&notchActError{"failed", "no pointer here"})
		}
		var at lookPoint
		if act.Beside && !act.Screen && act.Win.ID == "" {
			here := w.pointer
			at = lookPoint{here.X + 18, here.Y + 14}
		} else {
			var refusal *notchActError
			if at, _, refusal = place(); refusal != nil {
				return refuse(refusal)
			}
		}
		took := hands.HandTo(act.Hand, at, act.Beside)
		return done(map[string]any{"ms": took.Milliseconds()})

	case "count":
		hands := w.lookHands()
		win, refusal := w.macThenWindow(act)
		if refusal != nil {
			return refuse(refusal)
		}
		if hands == nil || actAway(notchAppKey(win.App), win.Title) != "" {
			return done(map[string]any{"known": false, "left": 0})
		}
		left, known := watchCountLeft(func(k int) (lookThing, bool) {
			x, y := act.X+k*act.Dx, act.Y+k*act.Dy
			if x < 0 || y < 0 || x >= win.Rect.W || y >= win.Rect.H {
				return lookThing{}, false
			}
			return hands.ThingAt(lookPoint{win.Rect.X + x, win.Rect.Y + y}, false)
		}, act.Most)
		log.Printf("[notch] act: counted what is left: %d (could tell: %v)", left, known)
		return done(map[string]any{"known": known, "left": left})

	case "pitch":
		win, refusal := w.macThenWindow(act)
		if refusal != nil {
			return refuse(refusal)
		}
		unknown := map[string]any{"known": false, "dy": 0}
		if actAway(notchAppKey(win.App), win.Title) != "" {
			return done(unknown)
		}
		at, err := notchActPlace(act, win.Rect)
		if err != nil {
			return refuse(err.(*notchActError))
		}
		strip := watchStrip(win.Rect, at, float64(act.Dy))
		pixels, width, height, ok := w.macCapture(strip)
		if !ok {
			return done(unknown)
		}
		exact, why, ok := watchRowStep(pixels, width, height, float64(act.Dy), at.Y-strip.Y)
		if !ok {
			log.Printf("[notch] act: no rows could be seen at that place: %s (the hand went %d)", why, act.Dy)
			return done(unknown)
		}
		if act.Dy < 0 {
			exact = -exact
		}
		log.Printf("[notch] act: the rows there are %.2f points apart a step (the hand went %d)", exact, act.Dy)
		return done(map[string]any{"known": true, "dy": exact})

	case "click":
		at, want, refusal := place()
		if refusal != nil {
			return refuse(refusal)
		}
		if refusal := w.press(act, at, want); refusal != nil {
			return refuse(refusal)
		}
		return done(nil)

	case "keys":
		if refusal := w.macThenKeysIn(act, act.Keys); refusal != nil {
			return refuse(refusal)
		}
		return done(nil)

	case "type":
		win, refusal := w.macThenWindow(act)
		if refusal != nil {
			return refuse(refusal)
		}
		if !w.macThenFront(win.ID) {
			return refuse(&notchActError{"front", "another window is in front"})
		}
		w.did = append(w.did, "type "+act.Text)
		return done(nil)

	case "copy":
		for i := 0; i < act.Right; i++ {
			if refusal := w.macThenKeysIn(act, "shift,right"); refusal != nil {
				return refuse(refusal)
			}
		}
		for i := 0; i < act.Down; i++ {
			if refusal := w.macThenKeysIn(act, "shift,down"); refusal != nil {
				return refuse(refusal)
			}
		}
		if act.Right+act.Down > 0 {
			w.sleep(60 * time.Millisecond)
		}
		if !w.clipClear() {
			return refuse(&notchActError{"failed", "the clipboard could not be emptied"})
		}
		before := w.clipCount()
		keys := act.Keys
		if keys == "" || keys == "ctrl,c" {
			keys = "cmd,c"
		}
		if refusal := w.macThenKeysIn(act, keys); refusal != nil {
			return refuse(refusal)
		}
		text := ""
		for try := 0; try < 36; try++ {
			w.sleep(25 * time.Millisecond)
			if w.clipCount() == before {
				continue
			}
			if got, ok := w.clipRead(); ok {
				text = got
			}
			break
		}
		return done(clipShapeOf(text).payload())

	case "paste":
		plain, html, shape := pasteFlavours(act)
		plain = strings.ReplaceAll(plain, "\r\n", "\n")
		if act.Front {
			if f := w.win(w.fg); f != nil && f.own {
				return refuse(&notchActError{"own", "one of Jarvis's own windows is in front"})
			}
			front, ok := w.macFront()
			if !ok {
				return refuse(&notchActError{"gone", "no window is in front"})
			}
			if !w.clipSet(plain, html) {
				return refuse(&notchActError{"failed", "the clipboard could not be written"})
			}
			if err := w.keys("cmd,v"); err != nil {
				return refuse(&notchActError{"failed", err.Error()})
			}
			w.sleep(120 * time.Millisecond)
			return done(map[string]any{"win": actMacPayload(front).payload(), "app": front.App, "shape": clipShapeOf(shape).payload()})
		}
		at, want, refusal := place()
		if refusal != nil {
			return refuse(refusal)
		}
		if act.Screen {
			if under, _ := w.macByID(w.at(at)); !notchActStillIn(act.In, notchAppKey(under.App)) {
				return refuse(&notchActError{"changed", "another program is at that place now"})
			}
		}
		before, had := w.clipRead()
		if !w.clipSet(plain, html) {
			return refuse(&notchActError{"failed", "the clipboard could not be written"})
		}
		restore := func() {
			if had {
				w.clipSet(before, "")
			} else {
				w.clipClear()
			}
		}
		if refusal := w.press(act, at, want); refusal != nil {
			restore()
			return refuse(refusal)
		}
		target, ok := w.macByID(w.at(at))
		if !ok || !w.macThenFront(target.ID) {
			restore()
			return refuse(&notchActError{"front", "the window at that place did not come to the front"})
		}
		w.sleep(80 * time.Millisecond)
		if err := w.keys("cmd,v"); err != nil {
			restore()
			return refuse(&notchActError{"failed", err.Error()})
		}
		w.sleep(120 * time.Millisecond)
		return done(map[string]any{
			"win": actMacPayload(target).payload(), "app": target.App,
			"pt":    map[string]any{"x": at.X - target.Rect.X, "y": at.Y - target.Rect.Y},
			"shape": clipShapeOf(shape).payload(),
		})
	}
	return nil, fmt.Errorf("not a verb of this table: %s", act.Do)
}

// macThenKeysIn is macActKeysIn.
func (w *actWorld) macThenKeysIn(act notchAct, keys string) *notchActError {
	win, refusal := w.macThenWindow(act)
	if refusal != nil {
		return refusal
	}
	if !w.macThenFront(win.ID) {
		return &notchActError{"front", "another window is in front"}
	}
	if err := w.keys(keys); err != nil {
		return &notchActError{"failed", err.Error()}
	}
	return nil
}

// actAway stands for notchLookAway: the look looks away from a window whose
// title says "private".
func actAway(app, title string) string {
	if strings.Contains(title, "private") {
		return "private"
	}
	return ""
}

// ---------------------------------------------------------------------------
// The readers, and what a row expects
// ---------------------------------------------------------------------------

type actReader struct {
	name string
	mac  bool
	// now: the shared verbs, not a copy of today.
	now bool
	run func(w *actWorld, act notchAct) (*RPCResult, error)
}

var actReaders = []actReader{
	{name: "windows then", run: (*actWorld).winThenAct},
	{name: "mac then", mac: true, run: (*actWorld).macThenAct},
	{name: "windows shared", now: true, run: func(w *actWorld, act notchAct) (*RPCResult, error) {
		return actSharedRun(actWinFake{w}, w, act)
	}},
	{name: "mac shared", mac: true, now: true, run: func(w *actWorld, act notchAct) (*RPCResult, error) {
		return actSharedRun(actMacFake{w}, w, act)
	}},
}

func actSharedRun(p actPlatform, w *actWorld, act notchAct) (*RPCResult, error) {
	result, err, handled := notchActor{p: p, hands: w.lookHands(), away: actAway, sleep: w.sleep}.run(act)
	if !handled {
		return nil, fmt.Errorf("not a verb of the shared ones: %s", act.Do)
	}
	return result, err
}

// ---------------------------------------------------------------------------
// The shared verbs (notch_act.go) over each platform's way: what
// winActPlatform (notch_watch_windows.go) and macActPlatform
// (notch_watch_darwin.go) do, over the fake.
// ---------------------------------------------------------------------------

type actWinFake struct{ w *actWorld }

func actWinOf(id uint32, win actWatchWin) actWin {
	return actWin{watchWindow: win.watchWindow, Rect: lookRect{win.left, win.top, win.W, win.H}, ref: uintptr(id)}
}

func (p actWinFake) WindowNow(act notchAct) (actWin, *notchActError) {
	hwnd, _, refusal := p.w.winThenWindowNow(act)
	if refusal != nil {
		return actWin{}, refusal
	}
	win, _ := p.w.winOf(hwnd)
	return actWinOf(hwnd, win), nil
}

func (p actWinFake) Front() (actWin, bool) {
	hwnd := p.w.winFront()
	win, ok := p.w.winOf(hwnd)
	if !ok || p.w.win(hwnd).own {
		return actWin{}, false
	}
	return actWinOf(hwnd, win), true
}

func (p actWinFake) Find(app string, width, height int) (actWin, bool) {
	if app == "" {
		return actWin{}, false
	}
	for _, top := range p.w.wins {
		if top.gone || top.own || top.small {
			continue
		}
		if win, ok := p.w.winOf(top.id); ok && strings.EqualFold(win.App, app) && absInt(win.W-width) <= 2 && absInt(win.H-height) <= 2 {
			return actWinOf(top.id, win), true
		}
	}
	return actWin{}, false
}

func (p actWinFake) BringForward(win actWin) (bool, bool) {
	hwnd := uint32(win.ref)
	if p.w.winFront() == hwnd {
		return false, false
	}
	p.w.winSetFront(hwnd)
	return true, p.w.winFront() == hwnd
}

func (p actWinFake) Title(win actWin) string { return p.w.winTitle(uint32(win.ref)) }
func (p actWinFake) Pointer() lookPoint      { return p.w.pointer }
func (p actWinFake) Pixels(strip lookRect) ([]uint32, int, int, bool) {
	hands := p.w.lookHands()
	if hands == nil {
		return nil, 0, 0, false
	}
	shot, _ := hands.Snapshot(strip).(*lookShot)
	if strip.empty() || shot == nil || len(shot.pixels) < shot.w*shot.h*4 {
		return nil, 0, 0, false
	}
	pixels := make([]uint32, shot.w*shot.h)
	for i := range pixels {
		pixels[i] = uint32(shot.pixels[i*4+2])<<16 | uint32(shot.pixels[i*4+1])<<8 | uint32(shot.pixels[i*4])
	}
	return pixels, shot.w, shot.h, true
}
func (p actWinFake) PitchUnit() string { return "pixels" }
func (p actWinFake) WaitFront(win actWin) bool {
	return p.w.winThenFront(uint32(win.ref))
}
func (p actWinFake) Reach(win actWin) *notchActError {
	if f := p.w.win(uint32(win.ref)); f != nil && f.elevated {
		return &notchActError{"elevated", "that window runs as administrator"}
	}
	return nil
}
func (p actWinFake) Press(act notchAct, at lookPoint, win actWin) *notchActError {
	return p.w.press(act, at, uint32(win.ref))
}
func (p actWinFake) Keys(spec string) error { return p.w.keys(spec) }
func (p actWinFake) Type(text string) error { return p.w.typeText(text) }
func (p actWinFake) CopyKeys(asked string) string {
	if asked == "" {
		return "ctrl,c"
	}
	return asked
}
func (p actWinFake) PasteKeys() string            { return "ctrl,v" }
func (p actWinFake) PlainText(text string) string { return text }
func (p actWinFake) Clip() actClip                { return actWinClip{p.w} }
func (p actWinFake) PasteFront() (actWin, *notchActError) {
	front := p.w.fg
	switch {
	case front == 0:
		return actWin{}, &notchActError{"gone", "no window is in front"}
	case p.w.win(front).own:
		return actWin{}, &notchActError{"own", "one of Jarvis's own windows is in front"}
	case p.w.win(front).elevated:
		return actWin{}, &notchActError{"elevated", "that window runs as administrator"}
	}
	got, _ := p.w.winOf(front)
	return actWinOf(front, got), nil
}
func (p actWinFake) AppAt(at lookPoint) string { return p.w.appOf(p.w.at(at)) }
func (p actWinFake) AppOf(win actWin) string   { return p.w.appOf(uint32(win.ref)) }
func (p actWinFake) WindowAt(at lookPoint) (actWin, bool) {
	return actWin{ref: uintptr(p.w.at(at))}, true
}
func (p actWinFake) Again(win actWin) actWin {
	got, _ := p.w.winOf(uint32(win.ref))
	return actWinOf(uint32(win.ref), got)
}

type actWinClip struct{ w *actWorld }

func (c actWinClip) Text() (string, bool)        { return c.w.clipRead() }
func (c actWinClip) Set(plain, html string) bool { return c.w.clipSet(plain, html) }
func (c actWinClip) SetText(text string) bool {
	c.w.did = append(c.w.did, fmt.Sprintf("clip put back %q", text))
	c.w.clipPut(text)
	return true
}
func (c actWinClip) Clear() bool        { return c.w.clipClear() }
func (c actWinClip) Seq() (int64, bool) { return 0, false }

type actMacFake struct{ w *actWorld }

func actMacWinOf(win actMacWin) actWin {
	return actWin{watchWindow: actMacPayload(win), Rect: win.Rect, ref: uintptr(win.ID), title: win.Title}
}

func (p actMacFake) WindowNow(act notchAct) (actWin, *notchActError) {
	win, refusal := p.w.macThenWindow(act)
	if refusal != nil {
		return actWin{}, refusal
	}
	return actMacWinOf(win), nil
}

func (p actMacFake) Front() (actWin, bool) {
	win, ok := p.w.macFront()
	if !ok {
		return actWin{}, false
	}
	return actMacWinOf(win), true
}

func (p actMacFake) Find(app string, width, height int) (actWin, bool) {
	win, ok := p.w.macFind(app, width, height)
	if !ok {
		return actWin{}, false
	}
	return actMacWinOf(win), true
}

func (p actMacFake) BringForward(win actWin) (bool, bool) {
	if front, ok := p.w.macFront(); ok && front.ID == uint32(win.ref) && !p.w.macOwnFront() {
		return false, false
	}
	p.w.macActivate(int(win.Pid))
	return true, p.w.macThenFront(uint32(win.ref))
}

func (p actMacFake) Title(win actWin) string { return win.title }
func (p actMacFake) Pointer() lookPoint      { return p.w.pointer }
func (p actMacFake) Pixels(strip lookRect) ([]uint32, int, int, bool) {
	return p.w.macCapture(strip)
}
func (p actMacFake) PitchUnit() string { return "points" }
func (p actMacFake) WaitFront(win actWin) bool {
	return p.w.macThenFront(uint32(win.ref))
}
func (p actMacFake) Reach(win actWin) *notchActError {
	if p.w.macOwnFront() {
		return &notchActError{"own", "one of Jarvis's own windows is in front"}
	}
	return nil
}
func (p actMacFake) Press(act notchAct, at lookPoint, win actWin) *notchActError {
	return p.w.press(act, at, uint32(win.ref))
}
func (p actMacFake) Keys(spec string) error { return p.w.keys(spec) }
func (p actMacFake) Type(text string) error {
	p.w.did = append(p.w.did, "type "+text)
	return nil
}
func (p actMacFake) CopyKeys(asked string) string {
	if asked == "" || asked == "ctrl,c" {
		return "cmd,c"
	}
	return asked
}
func (p actMacFake) PasteKeys() string { return "cmd,v" }
func (p actMacFake) PlainText(text string) string {
	return strings.ReplaceAll(text, "\r\n", "\n")
}
func (p actMacFake) Clip() actClip { return actMacClip{p.w} }
func (p actMacFake) PasteFront() (actWin, *notchActError) {
	if f := p.w.win(p.w.fg); f != nil && f.own {
		return actWin{}, &notchActError{"own", "one of Jarvis's own windows is in front"}
	}
	front, ok := p.w.macFront()
	if !ok {
		return actWin{}, &notchActError{"gone", "no window is in front"}
	}
	return actMacWinOf(front), nil
}
func (p actMacFake) AppAt(at lookPoint) string {
	under, _ := p.w.macByID(p.w.at(at))
	return under.App
}
func (p actMacFake) WindowAt(at lookPoint) (actWin, bool) {
	target, ok := p.w.macByID(p.w.at(at))
	return actMacWinOf(target), ok
}
func (p actMacFake) Again(win actWin) actWin { return win }
func (p actMacFake) AppOf(win actWin) string { return win.App }

type actMacClip struct{ w *actWorld }

func (c actMacClip) Text() (string, bool)        { return c.w.clipRead() }
func (c actMacClip) Set(plain, html string) bool { return c.w.clipSet(plain, html) }
func (c actMacClip) SetText(text string) bool    { return c.w.clipSet(text, "") }
func (c actMacClip) Clear() bool                 { return c.w.clipClear() }
func (c actMacClip) Seq() (int64, bool)          { return c.w.clipCount(), true }

// actGot is all that is seen of one verb: its answer, what it did and what
// it wrote to the log.
type actGot struct {
	result map[string]any
	did    []string
	logs   []string
}

func actRun(t *testing.T, r actReader, w *actWorld, act notchAct) actGot {
	t.Helper()
	var buf bytes.Buffer
	flags, out := log.Flags(), log.Writer()
	log.SetFlags(0)
	log.SetOutput(&buf)
	res, err := r.run(w, act)
	log.SetOutput(out)
	log.SetFlags(flags)
	if err != nil {
		t.Fatalf("%s: %v", r.name, err)
	}
	var logs []string
	for _, line := range strings.Split(strings.TrimSpace(buf.String()), "\n") {
		if line != "" {
			logs = append(logs, line)
		}
	}
	return actGot{result: res.Result.(map[string]any), did: w.did, logs: logs}
}

// The desktop most rows start from: a sheet in front, its second window, a
// window of Jarvis's own and a mail window.
func actDesk() *actWorld {
	w := &actWorld{
		wins: []*actFakeWin{
			{id: 0x10, pid: 100, app: "excel.exe", title: "Payouts - Excel", rect: lookRect{100, 50, 800, 600}},
			{id: 0x11, pid: 100, app: "excel.exe", title: "Book2 - Excel", rect: lookRect{120, 70, 640, 480}},
			{id: 0x20, pid: 7, app: "jarvis.exe", title: "Jarvis", rect: lookRect{0, 0, 400, 40}, own: true},
			{id: 0x30, pid: 300, app: "outlook.exe", title: "Inbox - Outlook", rect: lookRect{0, 0, 1200, 900}},
		},
		fg:      0x10,
		raises:  true,
		pointer: lookPoint{500, 400},
	}
	w.hands = &actHands{fakeHands: &fakeHands{}, w: w}
	return w
}

func actIn(id uint32, pid uint32, wid, ht int) watchWindow {
	return watchWindow{ID: fmt.Sprintf("0x%x", id), Pid: pid, W: wid, H: ht}
}

func actWinPayload(id uint32, pid uint32, wid, ht int) map[string]any {
	return map[string]any{"id": fmt.Sprintf("0x%x", id), "pid": pid, "w": wid, "h": ht}
}

type actWant struct {
	result map[string]any
	did    []string
	logs   []string
}

type actRow struct {
	name  string
	world func() *actWorld
	act   notchAct
	win   actWant
	// The Mac where it is not the same as Windows.
	mac *actWant
	// Windows once the verbs are shared, where that is not Windows today:
	// each one a change, said in the handback.
	winNow *actWant
	// The same for the Mac.
	macNow *actWant
}

func actCheck(t *testing.T, rows []actRow) {
	t.Helper()
	for _, r := range actReaders {
		for _, row := range rows {
			want := row.win
			if r.mac && row.mac != nil {
				want = *row.mac
			}
			if !r.mac && r.now && row.winNow != nil {
				want = *row.winNow
			}
			if r.mac && r.now && row.macNow != nil {
				want = *row.macNow
			}
			got := actRun(t, r, row.world(), row.act)
			if !reflect.DeepEqual(got.result, want.result) || !reflect.DeepEqual(got.did, want.did) || !reflect.DeepEqual(got.logs, want.logs) {
				t.Errorf("%s: %s:\n got %v did %q logs %q\nwant %v did %q logs %q", r.name, row.name,
					got.result, got.did, got.logs, want.result, want.did, want.logs)
			}
		}
	}
}

func actRefused(do, why string) actWant {
	return actWant{result: map[string]any{"done": false, "why": why}, logs: []string{fmt.Sprintf("[notch] act: %s was not done: %s", do, why)}}
}

// ---------------------------------------------------------------------------
// The tables
// ---------------------------------------------------------------------------

func TestNotchActHomeFrontTable(t *testing.T) {
	noHands := func() *actWorld { w := actDesk(); w.hands = nil; return w }
	ownInFront := func() *actWorld { w := actDesk(); w.fg = 0x20; return w }
	nothingInFront := func() *actWorld { w := actDesk(); w.fg = 0; w.wins = w.wins[2:3]; return w }
	actCheck(t, []actRow{
		{name: "home sends the pointers home", world: actDesk, act: notchAct{Do: "home"},
			win: actWant{result: map[string]any{"done": true}, did: []string{"hands home"}}},
		{name: "home with no pointers is done", world: noHands, act: notchAct{Do: "home"},
			win: actWant{result: map[string]any{"done": true}}},
		{name: "front is the window in front", world: actDesk, act: notchAct{Do: "front"},
			win: actWant{result: map[string]any{"done": true, "win": actWinPayload(0x10, 100, 800, 600), "app": "excel.exe"}}},
		{name: "front with Jarvis in front: Windows refuses, the Mac passes over it", world: ownInFront, act: notchAct{Do: "front"},
			win: actRefused("front", "gone"),
			mac: &actWant{result: map[string]any{"done": true, "win": actWinPayload(0x10, 100, 800, 600), "app": "excel.exe"}}},
		{name: "front with nothing in front", world: nothingInFront, act: notchAct{Do: "front"},
			win: actRefused("front", "gone")},
	})
}

func TestNotchActFindTable(t *testing.T) {
	book2 := actWinPayload(0x11, 100, 640, 480)
	payouts := actWinPayload(0x10, 100, 800, 600)
	foundBook2 := actWant{result: map[string]any{"done": true, "win": book2, "app": "excel.exe"}}
	gone := actRefused("find", "gone")
	stubborn := func() *actWorld { w := actDesk(); w.raises = false; return w }
	book2Closed := func() *actWorld { w := actDesk(); w.wins[1].gone = true; return w }
	book2Away := func() *actWorld { w := actDesk(); w.wins[1].small = true; return w }
	restarted := func() *actWorld {
		w := actDesk()
		w.wins[1].gone = true
		w.wins = append(w.wins, &actFakeWin{id: 0x40, pid: 400, app: "EXCEL.EXE", title: "Book2 - Excel", rect: lookRect{0, 0, 641, 479}})
		return w
	}
	actCheck(t, []actRow{
		{name: "the window named, the size it was", world: actDesk, act: notchAct{Do: "find", Win: actIn(0x11, 100, 640, 480)},
			win: foundBook2},
		{name: "brought forward when asked", world: actDesk, act: notchAct{Do: "find", Win: actIn(0x11, 100, 640, 480), Front: true},
			win: actWant{result: foundBook2.result, did: []string{"raise 0x11"}, logs: []string{"[notch] act: the window of a job was brought forward: true"}},
			mac: &actWant{result: foundBook2.result, did: []string{"activate 100"}, logs: []string{"[notch] act: the window of a job was brought forward: false"}}},
		{name: "not brought forward when it is in front", world: actDesk, act: notchAct{Do: "find", Win: actIn(0x10, 100, 800, 600), Front: true},
			win: actWant{result: map[string]any{"done": true, "win": payouts, "app": "excel.exe"}}},
		{name: "the system will not bring it forward", world: stubborn, act: notchAct{Do: "find", Win: actIn(0x11, 100, 640, 480), Front: true},
			win: actWant{result: foundBook2.result, did: []string{"raise 0x11"}, logs: []string{"[notch] act: the window of a job was brought forward: false"}},
			mac: &actWant{result: foundBook2.result, did: []string{"activate 100"}, logs: []string{"[notch] act: the window of a job was brought forward: false"}}},
		{name: "the window named is another size: the program's window of that size", world: actDesk, act: notchAct{Do: "find", App: "excel.exe", Win: actIn(0x10, 100, 640, 480)},
			win: foundBook2},
		{name: "the window named is closed and no program is named", world: book2Closed, act: notchAct{Do: "find", Win: actIn(0x11, 100, 640, 480)},
			win: gone},
		{name: "a program started again: its window of the same size, by any case of its name", world: restarted, act: notchAct{Do: "find", App: "excel.exe", Win: actIn(0x11, 100, 640, 480)},
			win: actWant{result: map[string]any{"done": true, "win": actWinPayload(0x40, 400, 641, 479), "app": "EXCEL.EXE"}}},
		{name: "a window put away: Windows looks for another, the Mac takes it", world: book2Away, act: notchAct{Do: "find", App: "excel.exe", Win: actIn(0x11, 100, 640, 480)},
			win: gone,
			mac: &foundBook2},
		{name: "a window of Jarvis's own named: Windows refuses it, the Mac takes it", world: actDesk, act: notchAct{Do: "find", Win: actIn(0x20, 7, 400, 40)},
			win: gone,
			mac: &actWant{result: map[string]any{"done": true, "win": actWinPayload(0x20, 7, 400, 40), "app": "jarvis.exe"}}},
		{name: "three pixels off is another size", world: actDesk, act: notchAct{Do: "find", App: "excel.exe", Win: actIn(0x11, 100, 643, 480)},
			win: gone},
		{name: "the height counts as well", world: actDesk, act: notchAct{Do: "find", App: "excel.exe", Win: actIn(0x11, 100, 640, 500)},
			win: gone},
		{name: "two pixels off is the same size", world: actDesk, act: notchAct{Do: "find", Win: actIn(0x11, 100, 642, 478)},
			win: foundBook2},
		{name: "another program has the window's number now", world: actDesk, act: notchAct{Do: "find", Win: actIn(0x11, 999, 640, 480)},
			win: gone},
	})
}

func TestNotchActHandTable(t *testing.T) {
	noHands := func() *actWorld { w := actDesk(); w.hands = nil; return w }
	ms := map[string]any{"done": true, "ms": int64(120)}
	actCheck(t, []actRow{
		{name: "beside the person's own pointer", world: actDesk, act: notchAct{Do: "hand", Beside: true, Hand: 1},
			win: actWant{result: ms, did: []string{"hand 1 to 518,414 beside true"}}},
		{name: "a place in a window", world: actDesk, act: notchAct{Do: "hand", Win: actIn(0x11, 100, 640, 480), X: 10, Y: 20},
			win: actWant{result: ms, did: []string{"hand 0 to 130,90 beside false"}}},
		{name: "beside, at a place in a window", world: actDesk, act: notchAct{Do: "hand", Beside: true, Win: actIn(0x11, 100, 640, 480), X: 10, Y: 20, Hand: 2},
			win: actWant{result: ms, did: []string{"hand 2 to 130,90 beside true"}}},
		{name: "beside, at a place on the screen: the place, not the person's pointer", world: actDesk, act: notchAct{Do: "hand", Beside: true, Screen: true, X: 5, Y: 6},
			win: actWant{result: ms, did: []string{"hand 0 to 5,6 beside true"}}},
		{name: "a place on the screen", world: actDesk, act: notchAct{Do: "hand", Screen: true, X: 5, Y: 6},
			win: actWant{result: ms, did: []string{"hand 0 to 5,6 beside false"}}},
		{name: "the window is gone", world: actDesk, act: notchAct{Do: "hand", Win: actIn(0x99, 100, 640, 480), X: 10, Y: 20},
			win: actRefused("hand", "gone")},
		{name: "the window is another size", world: actDesk, act: notchAct{Do: "hand", Win: actIn(0x11, 100, 600, 480), X: 10, Y: 20},
			win: actRefused("hand", "moved")},
		{name: "the place is outside the window", world: actDesk, act: notchAct{Do: "hand", Win: actIn(0x11, 100, 640, 480), X: 700, Y: 20},
			win: actRefused("hand", "outside")},
		{name: "Jarvis's own window: Windows refuses it", world: actDesk, act: notchAct{Do: "hand", Win: actIn(0x20, 7, 400, 40), X: 10, Y: 10},
			win: actRefused("hand", "own"),
			mac: &actWant{result: ms, did: []string{"hand 0 to 10,10 beside false"}}},
		{name: "no pointers", world: noHands, act: notchAct{Do: "hand", Screen: true, X: 5, Y: 6},
			win: actRefused("hand", "failed")},
	})
}

func TestNotchActCountTable(t *testing.T) {
	// Rows of a list 20 pixels apart from y 100 in the window, six of them
	// with words, then an empty one.
	rows := func(w *actWorld) {
		win := w.wins[0].rect
		w.hands.thing = func(at lookPoint) (lookThing, bool) {
			k := (at.Y - win.Y - 100) / 20
			if k < 0 || k > 6 {
				return lookThing{}, false
			}
			name := fmt.Sprintf("row %d", k)
			if k == 6 {
				name = ""
			}
			return lookThing{Kind: "row", Role: "ListItem", Name: name, Rect: lookRect{win.X, win.Y + 100 + 20*k, 600, 20}}, true
		}
	}
	listed := func() *actWorld { w := actDesk(); rows(w); return w }
	private := func() *actWorld { w := actDesk(); rows(w); w.wins[0].title = "Salaries (private) - Excel"; return w }
	noHands := func() *actWorld { w := actDesk(); w.hands = nil; return w }
	// A row with words at every place, the window's bottom or not.
	endless := func() *actWorld {
		w := actDesk()
		w.hands.thing = func(at lookPoint) (lookThing, bool) {
			return lookThing{Kind: "row", Role: "ListItem", Name: "row", Rect: lookRect{at.X, at.Y, 20, 20}}, true
		}
		return w
	}
	unknown := actWant{result: map[string]any{"done": true, "known": false, "left": 0}}
	act := notchAct{Do: "count", Win: actIn(0x10, 100, 800, 600), X: 50, Y: 110, Dy: 20, Most: 40}
	gone := act
	gone.Win = actIn(0x99, 100, 800, 600)
	actCheck(t, []actRow{
		{name: "the rows left below, up to the empty one", world: listed, act: act,
			win: actWant{result: map[string]any{"done": true, "known": true, "left": 5}, logs: []string{"[notch] act: counted what is left: 5 (could tell: true)"}}},
		{name: "at most so many", world: listed, act: notchAct{Do: "count", Win: act.Win, X: 50, Y: 110, Dy: 20, Most: 3},
			win: actWant{result: map[string]any{"done": true, "known": true, "left": 3}, logs: []string{"[notch] act: counted what is left: 3 (could tell: true)"}}},
		{name: "nothing read at the place", world: actDesk, act: act,
			win: actWant{result: map[string]any{"done": true, "known": false, "left": 0}, logs: []string{"[notch] act: counted what is left: 0 (could tell: false)"}}},
		{name: "where the look looks away it does not count", world: private, act: act, win: unknown},
		{name: "the window is gone", world: listed, act: gone, win: actRefused("count", "gone")},
		{name: "no pointers: not known", world: noHands, act: act, win: unknown},
		{name: "things that go on past the window's right edge are counted to it", world: endless,
			act: notchAct{Do: "count", Win: act.Win, X: 700, Y: 50, Dx: 40, Most: 40},
			win: actWant{result: map[string]any{"done": true, "known": true, "left": 2}, logs: []string{"[notch] act: counted what is left: 2 (could tell: true)"}}},
		{name: "rows that go on past the window's bottom are counted to it", world: endless,
			act: notchAct{Do: "count", Win: act.Win, X: 50, Y: 500, Dy: 40, Most: 40},
			win: actWant{result: map[string]any{"done": true, "known": true, "left": 2}, logs: []string{"[notch] act: counted what is left: 2 (could tell: true)"}}},
		{name: "no pointers and the window gone: Windows does not ask for the window", world: noHands, act: gone,
			win:    unknown,
			mac:    ptrActWant(actRefused("count", "gone")),
			winNow: ptrActWant(actRefused("count", "gone"))},
	})
}

func ptrActWant(w actWant) *actWant { return &w }

func TestNotchActPitchTable(t *testing.T) {
	ruled := func(step int) func() *actWorld {
		return func() *actWorld { w := actDesk(); w.rows = step; return w }
	}
	private := func() *actWorld { w := ruled(22)(); w.wins[0].title = "Salaries (private) - Excel"; return w }
	noHands := func() *actWorld { w := ruled(22)(); w.hands = nil; return w }
	unknown := actWant{result: map[string]any{"done": true, "known": false, "dy": 0}}
	act := notchAct{Do: "pitch", Win: actIn(0x10, 100, 800, 600), X: 300, Y: 200, Dy: 21}
	up := act
	up.Dy = -21
	outside := act
	outside.X = 900
	actCheck(t, []actRow{
		{name: "rows 22 pixels apart, the hand went 21", world: ruled(22), act: act,
			win: actWant{result: map[string]any{"done": true, "known": true, "dy": 22.0}, logs: []string{"[notch] act: the rows there are 22.00 pixels apart a step (the hand went 21)"}},
			mac: &actWant{result: map[string]any{"done": true, "known": true, "dy": 22.0}, logs: []string{"[notch] act: the rows there are 22.00 points apart a step (the hand went 21)"}}},
		{name: "the rows must be the ones by the place clicked", world: func() *actWorld { w := ruled(22)(); w.rowsFrom = 245; return w }, act: act,
			win: actWant{result: map[string]any{"done": true, "known": true, "dy": 22.0}, logs: []string{"[notch] act: the rows there are 22.00 pixels apart a step (the hand went 21)"}},
			mac: &actWant{result: map[string]any{"done": true, "known": true, "dy": 22.0}, logs: []string{"[notch] act: the rows there are 22.00 points apart a step (the hand went 21)"}}},
		{name: "going up", world: ruled(22), act: up,
			win: actWant{result: map[string]any{"done": true, "known": true, "dy": -22.0}, logs: []string{"[notch] act: the rows there are -22.00 pixels apart a step (the hand went -21)"}},
			mac: &actWant{result: map[string]any{"done": true, "known": true, "dy": -22.0}, logs: []string{"[notch] act: the rows there are -22.00 points apart a step (the hand went -21)"}}},
		{name: "no rows to be seen", world: ruled(0), act: act,
			win: actWant{result: unknown.result, logs: []string{"[notch] act: no rows could be seen at that place: a strip 180x442 that is 0.00 like itself a row down (the hand went 21)"}}},
		{name: "where the look looks away it does not measure", world: private, act: act, win: unknown},
		{name: "the place is outside the window", world: ruled(22), act: outside, win: actRefused("pitch", "outside")},
		{name: "the window is gone", world: ruled(22), act: notchAct{Do: "pitch", Win: actIn(0x99, 100, 800, 600), X: 300, Y: 200, Dy: 21},
			win: actRefused("pitch", "gone")},
		{name: "no pointers: Windows cannot copy the screen, the Mac can", world: noHands, act: act,
			win: unknown,
			mac: &actWant{result: map[string]any{"done": true, "known": true, "dy": 22.0}, logs: []string{"[notch] act: the rows there are 22.00 points apart a step (the hand went 21)"}}},
		{name: "no pointers and a place outside: Windows says not known before it looks at the place", world: noHands, act: outside,
			win:    unknown,
			mac:    ptrActWant(actRefused("pitch", "outside")),
			winNow: ptrActWant(actRefused("pitch", "outside"))},
	})
}

// A verb the shared code does not know is left to the platform, and nothing
// is done.
func TestNotchActSharedLeavesAnUnknownVerb(t *testing.T) {
	w := actDesk()
	if result, err, handled := (notchActor{p: actWinFake{w}, hands: w.lookHands(), away: actAway, sleep: w.sleep}).run(notchAct{Do: "dance", Screen: true}); handled || result != nil || err != nil {
		t.Errorf("an unknown verb was done: %v %v", result, err)
	}
	if len(w.did) != 0 {
		t.Errorf("something was done: %q", w.did)
	}
}

// ---------------------------------------------------------------------------
// click, keys, type, copy, paste
// ---------------------------------------------------------------------------

func actOK() actWant { return actWant{result: map[string]any{"done": true}} }

func (a actWant) doing(did ...string) actWant { a.did = did; return a }

func TestNotchActClickTable(t *testing.T) {
	refused := func() *actWorld {
		w := actDesk()
		w.pressRefuse = &notchActError{"covered", "another window is over that place"}
		return w
	}
	in := actIn(0x10, 100, 800, 600)
	actCheck(t, []actRow{
		{name: "a place in a window", world: actDesk, act: notchAct{Do: "click", Win: in, X: 10, Y: 20},
			win: actOK().doing(`press 110,70 for 0x10 mods "" twice false`)},
		{name: "twice, with keys held", world: actDesk, act: notchAct{Do: "click", Win: in, X: 10, Y: 20, Mods: "ctrl,shift", Double: true},
			win: actOK().doing(`press 110,70 for 0x10 mods "ctrl,shift" twice true`)},
		{name: "a place on the screen is for whatever is there", world: actDesk, act: notchAct{Do: "click", Screen: true, X: 5, Y: 6},
			win: actOK().doing(`press 5,6 for 0x0 mods "" twice false`)},
		{name: "the window is gone", world: actDesk, act: notchAct{Do: "click", Win: actIn(0x99, 100, 800, 600), X: 10, Y: 20},
			win: actRefused("click", "gone")},
		{name: "the place is outside", world: actDesk, act: notchAct{Do: "click", Win: in, X: 900, Y: 20},
			win: actRefused("click", "outside")},
		{name: "Jarvis's own window named: Windows refuses, the Mac leaves it to the press", world: actDesk, act: notchAct{Do: "click", Win: actIn(0x20, 7, 400, 40), X: 10, Y: 10},
			win: actRefused("click", "own"),
			mac: ptrActWant(actOK().doing(`press 10,10 for 0x20 mods "" twice false`))},
		{name: "the press is refused", world: refused, act: notchAct{Do: "click", Win: in, X: 10, Y: 20},
			win: actRefused("click", "covered").doing(`press 110,70 for 0x10 mods "" twice false`)},
	})
}

func TestNotchActKeysTypeTable(t *testing.T) {
	in := actIn(0x10, 100, 800, 600)
	behind := actIn(0x11, 100, 640, 480)
	admin := func() *actWorld { w := actDesk(); w.wins[0].elevated = true; return w }
	adminBehind := func() *actWorld { w := actDesk(); w.wins[1].elevated = true; return w }
	failing := func() *actWorld { w := actDesk(); w.keysFail = true; w.typeFail = true; return w }
	ownFront := func() *actWorld { w := actDesk(); w.fg = 0x20; return w }
	actCheck(t, []actRow{
		{name: "keys in the window in front", world: actDesk, act: notchAct{Do: "keys", Win: in, Keys: "ctrl,s"},
			win: actOK().doing("keys ctrl,s")},
		{name: "keys for a window behind", world: actDesk, act: notchAct{Do: "keys", Win: behind, Keys: "ctrl,s"},
			win: actRefused("keys", "front")},
		{name: "keys for a window behind that runs as administrator: it is not in front, first", world: adminBehind, act: notchAct{Do: "keys", Win: behind, Keys: "ctrl,s"},
			win: actRefused("keys", "front")},
		{name: "keys for a window run as administrator: Windows cannot send them", world: admin, act: notchAct{Do: "keys", Win: in, Keys: "ctrl,s"},
			win: actRefused("keys", "elevated"),
			mac: ptrActWant(actOK().doing("keys ctrl,s"))},
		{name: "the keys could not be sent", world: failing, act: notchAct{Do: "keys", Win: in, Keys: "ctrl,s"},
			win: actRefused("keys", "failed").doing("keys ctrl,s")},
		{name: "keys for a window that is gone", world: actDesk, act: notchAct{Do: "keys", Win: actIn(0x99, 100, 800, 600), Keys: "enter"},
			win: actRefused("keys", "gone")},
		{name: "words typed in the window in front", world: actDesk, act: notchAct{Do: "type", Win: in, Text: "hello"},
			win: actOK().doing("type hello")},
		{name: "words for a window behind", world: actDesk, act: notchAct{Do: "type", Win: behind, Text: "hello"},
			win: actRefused("type", "front")},
		{name: "words for a window run as administrator", world: admin, act: notchAct{Do: "type", Win: in, Text: "hello"},
			win: actRefused("type", "elevated"),
			mac: ptrActWant(actOK().doing("type hello"))},
		{name: "typing that fails: on the Mac it cannot", world: failing, act: notchAct{Do: "type", Win: in, Text: "hello"},
			win: actRefused("type", "failed").doing("type hello"),
			mac: ptrActWant(actOK().doing("type hello"))},
		{name: "words for a window that is gone", world: actDesk, act: notchAct{Do: "type", Win: actIn(0x99, 100, 800, 600), Text: "hello"},
			win: actRefused("type", "gone")},
		// The Mac passes over Jarvis's own window to find the one in front,
		// but keys and words go to Jarvis's window while it is: refused, as
		// on Windows (R9-1).
		{name: "keys while Jarvis's own window is in front", world: ownFront, act: notchAct{Do: "keys", Win: in, Keys: "enter"},
			win: actRefused("keys", "front"),
			mac: ptrActWant(actOK().doing("keys enter")), macNow: ptrActWant(actRefused("keys", "own"))},
		{name: "words while Jarvis's own window is in front", world: ownFront, act: notchAct{Do: "type", Win: in, Text: "hello"},
			win: actRefused("type", "front"),
			mac: ptrActWant(actOK().doing("type hello")), macNow: ptrActWant(actRefused("type", "own"))},
	})
}

func TestNotchActCopyTable(t *testing.T) {
	in := actIn(0x10, 100, 800, 600)
	sel := "a\tb\nc\td"
	selected := func() *actWorld { w := actDesk(); w.selection = sel; return w }
	late := func() *actWorld { w := selected(); w.copyLate = 3; return w }
	stuck := func() *actWorld { w := selected(); w.clipClearFails = true; return w }
	picture := func() *actWorld { w := actDesk(); w.copiesNoWords = true; return w }
	shape := clipShapeOf(sel).payload()
	empty := clipShapeOf("").payload()
	shaped := func(p map[string]any) map[string]any {
		out := map[string]any{"done": true}
		for k, v := range p {
			out[k] = v
		}
		return out
	}
	var waits []string
	for i := 0; i < 36; i++ {
		waits = append(waits, "sleep 25ms")
	}
	actCheck(t, []actRow{
		{name: "what is selected, as its shape only", world: selected, act: notchAct{Do: "copy", Win: in},
			win: actWant{result: shaped(shape), did: []string{"clip clear", "keys ctrl,c", "sleep 25ms"}},
			mac: &actWant{result: shaped(shape), did: []string{"clip clear", "keys cmd,c", "sleep 25ms"}}},
		{name: "Ctrl + C asked for is Cmd + C on the Mac", world: selected, act: notchAct{Do: "copy", Win: in, Keys: "ctrl,c"},
			win: actWant{result: shaped(shape), did: []string{"clip clear", "keys ctrl,c", "sleep 25ms"}},
			mac: &actWant{result: shaped(shape), did: []string{"clip clear", "keys cmd,c", "sleep 25ms"}}},
		{name: "other keys asked for are those keys", world: selected, act: notchAct{Do: "copy", Win: in, Keys: "ctrl,insert"},
			win: actWant{result: shaped(shape), did: []string{"clip clear", "keys ctrl,insert", "sleep 25ms"}}},
		{name: "the selection stretched first", world: selected, act: notchAct{Do: "copy", Win: in, Right: 2, Down: 1},
			win: actWant{result: shaped(shape), did: []string{"keys shift,right", "keys shift,right", "keys shift,down", "sleep 60ms", "clip clear", "keys ctrl,c", "sleep 25ms"}},
			mac: &actWant{result: shaped(shape), did: []string{"keys shift,right", "keys shift,right", "keys shift,down", "sleep 60ms", "clip clear", "keys cmd,c", "sleep 25ms"}}},
		{name: "a copy that lands late is waited for", world: late, act: notchAct{Do: "copy", Win: in},
			win: actWant{result: shaped(shape), did: []string{"clip clear", "keys ctrl,c", "sleep 25ms", "sleep 25ms", "sleep 25ms"}},
			mac: &actWant{result: shaped(shape), did: []string{"clip clear", "keys cmd,c", "sleep 25ms", "sleep 25ms"}}},
		{name: "nothing copied is said as nothing, after the whole wait", world: actDesk, act: notchAct{Do: "copy", Win: in},
			win: actWant{result: shaped(empty), did: append([]string{"clip clear", "keys ctrl,c"}, waits...)},
			mac: &actWant{result: shaped(empty), did: append([]string{"clip clear", "keys cmd,c"}, waits...)}},
		{name: "a copy that is not words: the Mac sees the clipboard change and stops, Windows waits it out", world: picture, act: notchAct{Do: "copy", Win: in},
			win: actWant{result: shaped(empty), did: append([]string{"clip clear", "keys ctrl,c"}, waits...)},
			mac: &actWant{result: shaped(empty), did: []string{"clip clear", "keys cmd,c", "sleep 25ms"}}},
		{name: "the clipboard cannot be emptied", world: stuck, act: notchAct{Do: "copy", Win: in},
			win: actRefused("copy", "failed").doing("clip clear")},
		{name: "the window is not in front", world: selected, act: notchAct{Do: "copy", Win: actIn(0x11, 100, 640, 480), Right: 1},
			win: actRefused("copy", "front")},
		// The window is asked for before the clipboard is emptied: a copy
		// refused leaves the person's clipboard as it was (R9-6).
		{name: "the window is not in front, nothing stretched", world: selected, act: notchAct{Do: "copy", Win: actIn(0x11, 100, 640, 480)},
			win:    actRefused("copy", "front").doing("clip clear"),
			winNow: ptrActWant(actRefused("copy", "front")), macNow: ptrActWant(actRefused("copy", "front"))},
		{name: "the window is gone, nothing stretched", world: selected, act: notchAct{Do: "copy", Win: actIn(0x99, 100, 640, 480)},
			win:    actRefused("copy", "gone").doing("clip clear"),
			winNow: ptrActWant(actRefused("copy", "gone")), macNow: ptrActWant(actRefused("copy", "gone"))},
	})
}

func TestNotchActPasteTable(t *testing.T) {
	in := actIn(0x10, 100, 800, 600)
	text := "a\r\nb"
	shape := clipShapeOf(text).payload()
	had := func() *actWorld { w := actDesk(); w.clipPut("old"); return w }
	ownFront := func() *actWorld { w := actDesk(); w.fg = 0x20; return w }
	nobody := func() *actWorld { w := actDesk(); w.fg = 0; w.wins = w.wins[2:3]; return w }
	admin := func() *actWorld { w := had(); w.wins[0].elevated = true; return w }
	stuck := func() *actWorld { w := had(); w.clipSetFails = true; return w }
	refused := func() *actWorld {
		w := had()
		w.pressRefuse = &notchActError{"own", "one of Jarvis's own windows came up at that place"}
		return w
	}
	refusedEmpty := func() *actWorld {
		w := actDesk()
		w.pressRefuse = &notchActError{"pointer", "the pointer was moved away from that place"}
		return w
	}
	stays := func() *actWorld { w := had(); w.raises = false; w.fg = 0x30; return w }
	failing := func() *actWorld { w := had(); w.keysFail = true; return w }
	front := func(pid uint32, id uint32, wid, ht int, app string, sh map[string]any) map[string]any {
		return map[string]any{"done": true, "win": actWinPayload(id, pid, wid, ht), "app": app, "shape": sh}
	}
	placed := func(x, y int, sh map[string]any) map[string]any {
		return map[string]any{"done": true, "win": actWinPayload(0x10, 100, 800, 600), "app": "excel.exe", "pt": map[string]any{"x": x, "y": y}, "shape": sh}
	}
	rows := notchAct{Do: "paste", Win: in, X: 10, Y: 20, Rows: [][]string{{"=1+1", "x"}, {"y", "z"}}, As: "cells"}
	cellsPlain, cellsHTML, cellsShape := pasteFlavours(rows)
	excel := notchAppKey("excel.exe")
	actCheck(t, []actRow{
		{name: "at the caret of the window in front", world: had, act: notchAct{Do: "paste", Front: true, Text: text},
			win: actWant{result: front(100, 0x10, 800, 600, "excel.exe", shape), did: []string{`clip set "a\r\nb" ""`, "keys ctrl,v", "sleep 120ms"}},
			mac: &actWant{result: front(100, 0x10, 800, 600, "excel.exe", shape), did: []string{`clip set "a\nb" ""`, "keys cmd,v", "sleep 120ms"}}},
		{name: "never into Jarvis's own window in front", world: ownFront, act: notchAct{Do: "paste", Front: true, Text: text},
			win: actRefused("paste", "own")},
		{name: "no window in front", world: nobody, act: notchAct{Do: "paste", Front: true, Text: text},
			win: actRefused("paste", "gone")},
		{name: "in front and run as administrator: Windows cannot", world: admin, act: notchAct{Do: "paste", Front: true, Text: text},
			win: actRefused("paste", "elevated"),
			mac: &actWant{result: front(100, 0x10, 800, 600, "excel.exe", shape), did: []string{`clip set "a\nb" ""`, "keys cmd,v", "sleep 120ms"}}},
		{name: "in front, the clipboard cannot be written", world: stuck, act: notchAct{Do: "paste", Front: true, Text: text},
			win: actRefused("paste", "failed").doing(`clip set "a\r\nb" ""`),
			mac: ptrActWant(actRefused("paste", "failed").doing(`clip set "a\nb" ""`))},
		{name: "at a place in a window, cells as cells and never a formula", world: had, act: rows,
			win: actWant{result: placed(10, 20, clipShapeOf(cellsShape).payload()), did: []string{fmt.Sprintf("clip set %q %q", cellsPlain, cellsHTML), `press 110,70 for 0x10 mods "" twice false`, "sleep 80ms", "keys ctrl,v", "sleep 120ms"}},
			mac: &actWant{result: placed(10, 20, clipShapeOf(cellsShape).payload()), did: []string{fmt.Sprintf("clip set %q %q", strings.ReplaceAll(cellsPlain, "\r\n", "\n"), cellsHTML), `press 110,70 for 0x10 mods "" twice false`, "sleep 80ms", "keys cmd,v", "sleep 120ms"}}},
		{name: "at a place on the screen, the same program still there", world: had, act: notchAct{Do: "paste", Screen: true, X: 300, Y: 300, Text: "w", In: excel},
			win: actWant{result: placed(200, 250, clipShapeOf("w").payload()), did: []string{`clip set "w" ""`, `press 300,300 for 0x0 mods "" twice false`, "sleep 80ms", "keys ctrl,v", "sleep 120ms"}},
			mac: &actWant{result: placed(200, 250, clipShapeOf("w").payload()), did: []string{`clip set "w" ""`, `press 300,300 for 0x0 mods "" twice false`, "sleep 80ms", "keys cmd,v", "sleep 120ms"}}},
		{name: "another program is at that place now: nothing is touched", world: had, act: notchAct{Do: "paste", Screen: true, X: 300, Y: 300, Text: "w", In: "outlook"},
			win: actRefused("paste", "changed")},
		{name: "the press is refused: what the clipboard held is put back", world: refused, act: notchAct{Do: "paste", Win: in, X: 10, Y: 20, Text: "w"},
			win: actRefused("paste", "own").doing(`clip set "w" ""`, `press 110,70 for 0x10 mods "" twice false`, `clip put back "old"`),
			mac: ptrActWant(actRefused("paste", "own").doing(`clip set "w" ""`, `press 110,70 for 0x10 mods "" twice false`, `clip set "old" ""`))},
		{name: "the press is refused and the clipboard held nothing: it is emptied", world: refusedEmpty, act: notchAct{Do: "paste", Win: in, X: 10, Y: 20, Text: "w"},
			win: actRefused("paste", "pointer").doing(`clip set "w" ""`, `press 110,70 for 0x10 mods "" twice false`, "clip clear")},
		{name: "the window does not come to the front", world: stays, act: notchAct{Do: "paste", Win: in, X: 10, Y: 20, Text: "w"},
			win: actRefused("paste", "front").doing(`clip set "w" ""`, `press 110,70 for 0x10 mods "" twice false`, `clip put back "old"`),
			mac: ptrActWant(actRefused("paste", "front").doing(`clip set "w" ""`, `press 110,70 for 0x10 mods "" twice false`, `clip set "old" ""`))},
		{name: "the window at the place runs as administrator: Windows cannot", world: admin, act: notchAct{Do: "paste", Win: in, X: 10, Y: 20, Text: "w"},
			win: actRefused("paste", "front").doing(`clip set "w" ""`, `press 110,70 for 0x10 mods "" twice false`, `clip put back "old"`),
			mac: &actWant{result: placed(10, 20, clipShapeOf("w").payload()), did: []string{`clip set "w" ""`, `press 110,70 for 0x10 mods "" twice false`, "sleep 80ms", "keys cmd,v", "sleep 120ms"}}},
		{name: "the paste keys fail: what the clipboard held is put back", world: failing, act: notchAct{Do: "paste", Win: in, X: 10, Y: 20, Text: "w"},
			win: actRefused("paste", "failed").doing(`clip set "w" ""`, `press 110,70 for 0x10 mods "" twice false`, "sleep 80ms", "keys ctrl,v", `clip put back "old"`),
			mac: ptrActWant(actRefused("paste", "failed").doing(`clip set "w" ""`, `press 110,70 for 0x10 mods "" twice false`, "sleep 80ms", "keys cmd,v", `clip set "old" ""`))},
		{name: "at a place, the clipboard cannot be written", world: stuck, act: notchAct{Do: "paste", Win: in, X: 10, Y: 20, Text: "w"},
			win: actRefused("paste", "failed").doing(`clip set "w" ""`)},
		{name: "at a place, the window is gone", world: had, act: notchAct{Do: "paste", Win: actIn(0x99, 100, 800, 600), X: 10, Y: 20, Text: "w"},
			win: actRefused("paste", "gone")},
	})
}
