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
	}
	return nil, fmt.Errorf("not a verb of this table: %s", act.Do)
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
	}
	return nil, fmt.Errorf("not a verb of this table: %s", act.Do)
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
	result, err, handled := notchActor{p: p, hands: w.lookHands(), away: actAway}.run(act)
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
	if front, ok := p.w.macFront(); ok && front.ID == uint32(win.ref) {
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

// The verbs not yet shared are left to the platform, untouched.
func TestNotchActSharedLeavesTheRestToThePlatform(t *testing.T) {
	w := actDesk()
	for _, do := range []string{"click", "keys", "type", "copy", "paste"} {
		if result, err, handled := (notchActor{p: actWinFake{w}, hands: w.lookHands(), away: actAway}).run(notchAct{Do: do, Screen: true}); handled || result != nil || err != nil {
			t.Errorf("%s was done by the shared verbs: %v %v", do, result, err)
		}
	}
	if len(w.did) != 0 {
		t.Errorf("something was done: %q", w.did)
	}
}
