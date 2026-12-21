package main

import (
	"log"
	"time"
)

// notch.act once for every platform: what each verb does, in what order it
// asks, what it refuses and what it answers. A platform only finds windows,
// moves and reads the system's own pointer, and copies the screen.
//
// What stays a platform's own:
//   - which windows a step may be done in (Windows refuses Jarvis's own and
//     one that is put away when it is named; the Mac only one that is gone),
//     and which window is in front (the Mac passes over Jarvis's own);
//   - how a program's window of the same size is looked for, and how a
//     window is brought forward and waited for;
//   - the screen's pixels (Windows reads them through the look's copy of a
//     display, the Mac one pixel to a point) and what they are counted in;
//   - a press, keys and typing as the system makes them, and whether a
//     window can be reached at all (Windows sends nothing to a window run as
//     administrator);
//   - Ctrl or Cmd, a Mac's line ends, and the clipboard, which the Mac
//     counts the changes of: a copy is waited for until the count moves.

// actWin is a window a step can be done in, as it is now.
type actWin struct {
	watchWindow
	// Where it is on the screen.
	Rect lookRect
	// The platform's own handle for it: the window on Windows, its number on
	// the Mac.
	ref uintptr
	// What it called itself when it was found, where the platform reads that
	// with the window (the Mac); Windows asks when it is needed (Title).
	title string
}

// actPlatform is what a platform gives the verbs.
type actPlatform interface {
	// WindowNow is the window a step named, as it is now, or why it cannot
	// be done in.
	WindowNow(act notchAct) (actWin, *notchActError)
	// Front is the window the person is in.
	Front() (actWin, bool)
	// Find is a program's window of about that size, when the one a step
	// named is gone.
	Find(app string, w, h int) (actWin, bool)
	// BringForward brings a window forward when it is not in front already
	// and waits a moment for it. asked: it was not in front; front: it is now.
	BringForward(w actWin) (asked, front bool)
	// Title is what a window calls itself now.
	Title(w actWin) string
	// Pointer is where the system's own pointer is.
	Pointer() lookPoint
	// Pixels is a copy of a part of the screen, each pixel as 0xRRGGBB, row
	// by row.
	Pixels(strip lookRect) (pixels []uint32, width, height int, ok bool)
	// PitchUnit is what a distance on the screen is counted in, for the log.
	PitchUnit() string

	// WaitFront waits a moment for a window to be the one in front: a click
	// that brings a window forward is answered a little before it is there.
	WaitFront(w actWin) bool
	// Reach is why keys cannot be sent to a window that is in front, or nil.
	Reach(w actWin) *notchActError
	// Press sends Jarvis's pointer to a place and presses there, for the
	// window it is meant for (none: whatever is at the place).
	Press(act notchAct, at lookPoint, w actWin) *notchActError
	// Keys presses keys ("ctrl,s"); Type types words.
	Keys(spec string) error
	Type(text string) error
	// CopyKeys and PasteKeys are the keys a copy and a paste are made with.
	CopyKeys(asked string) string
	PasteKeys() string
	// PlainText is words as the clipboard here holds them.
	PlainText(text string) string
	Clip() actClip
	// PasteFront is the window in front a paste at the caret goes to, or why
	// none may.
	PasteFront() (actWin, *notchActError)
	// AppAt is the program whose window is at a place.
	AppAt(at lookPoint) string
	// AppOf is the program a window is of, named as the where-observer names
	// it, which is how the "never watch" list holds it: on Windows a Store
	// app's frame is the program inside it, not ApplicationFrameHost.
	AppOf(w actWin) string
	// WindowAt is the window at a place; Again reads a window once more,
	// where the platform reads it after the paste.
	WindowAt(at lookPoint) (actWin, bool)
	Again(w actWin) actWin
}

// actClip is the clipboard.
type actClip interface {
	// Text is the words on it; ok false when it holds none.
	Text() (string, bool)
	Set(plain, html string) bool
	// SetText puts words back as they were.
	SetText(text string) bool
	Clear() bool
	// Seq is how often it has changed; counted false where the system does
	// not count.
	Seq() (seq int64, counted bool)
}

// notchActor does the verbs over a platform.
type notchActor struct {
	p     actPlatform
	hands lookHands
	// away says where the look looks away (notchLookAway).
	away func(app, title string) string
	// acts says where nothing is done (notchActAway): a click, keys, words,
	// a copy or a paste. Nil: anywhere.
	acts func(app, title string) string
	// sleep waits (time.Sleep; nil is time.Sleep).
	sleep func(time.Duration)
}

func (a notchActor) wait(d time.Duration) {
	if a.sleep != nil {
		a.sleep(d)
		return
	}
	time.Sleep(d)
}

func actDone(more map[string]any) (*RPCResult, error) {
	result := map[string]any{"done": true}
	for key, value := range more {
		result[key] = value
	}
	return &RPCResult{Result: result}, nil
}

func actRefuse(act notchAct, err *notchActError) (*RPCResult, error) {
	// The word, never a place or a name.
	log.Printf("[notch] act: %s was not done: %s", act.Do, err.Why)
	return notchActRefusal(err), nil
}

// actsIn is why nothing may be done in a window, or nil when it may (owner,
// 10 Dec 2026): not while Jarvis is paused or watching is off, as nothing is
// looked at then, and not in an app or on a site the person said never to
// watch. The brain says the reason (jobs.ts actRefusal).
func (a notchActor) actsIn(app, title string) *notchActError {
	if a.acts == nil {
		return nil
	}
	switch a.acts(notchAppKey(app), title) {
	case "":
		return nil
	case "paused":
		return &notchActError{"paused", "nothing is done while Jarvis is paused or watching is off"}
	default:
		return &notchActError{"never", "nothing is done where the person said never to watch"}
	}
}

// actsInWin is actsIn for a window a step named, or the one in front.
func (a notchActor) actsInWin(win actWin) *notchActError {
	if a.acts == nil {
		return nil
	}
	return a.actsIn(a.p.AppOf(win), a.p.Title(win))
}

// actsAt is actsIn for a place: the window a step named, or for a place on
// the screen, whatever window is there.
func (a notchActor) actsAt(act notchAct, at lookPoint, win actWin) *notchActError {
	if a.acts == nil {
		return nil
	}
	if !act.Screen {
		return a.actsInWin(win)
	}
	title := ""
	if there, ok := a.p.WindowAt(at); ok {
		title = a.p.Title(there)
	}
	return a.actsIn(a.p.AppAt(at), title)
}

// sameSize is whether a window is the size a step saw it at, give or take.
func (w actWin) sameSize(act notchAct) bool {
	return absInt(w.W-act.Win.W) <= 2 && absInt(w.H-act.Win.H) <= 2
}

// place is where a step lands on the screen, and the window it is meant for
// (none for a place given on the screen).
func (a notchActor) place(act notchAct) (lookPoint, actWin, *notchActError) {
	var win actWin
	if !act.Screen {
		var refusal *notchActError
		if win, refusal = a.p.WindowNow(act); refusal != nil {
			return lookPoint{}, actWin{}, refusal
		}
	}
	at, err := notchActPlace(act, win.Rect)
	if err != nil {
		return lookPoint{}, actWin{}, err.(*notchActError)
	}
	return at, win, nil
}

// run does one verb. handled is false for a verb this does not do (yet):
// the platform does it.
func (a notchActor) run(act notchAct) (result *RPCResult, err error, handled bool) {
	switch act.Do {
	case "home":
		result, err = a.home(act)
	case "front":
		result, err = a.front(act)
	case "find":
		result, err = a.find(act)
	case "hand":
		result, err = a.hand(act)
	case "count":
		result, err = a.count(act)
	case "pitch":
		result, err = a.pitch(act)
	case "click":
		result, err = a.click(act)
	case "keys":
		result, err = a.keys(act)
	case "type":
		result, err = a.typeIn(act)
	case "copy":
		result, err = a.copy(act)
	case "paste":
		result, err = a.paste(act)
	default:
		return nil, nil, false
	}
	return result, err, true
}

func (a notchActor) home(act notchAct) (*RPCResult, error) {
	if a.hands != nil {
		a.hands.HandsHome()
	}
	return actDone(nil)
}

func (a notchActor) front(act notchAct) (*RPCResult, error) {
	win, ok := a.p.Front()
	if !ok {
		return actRefuse(act, &notchActError{"gone", "no window is in front"})
	}
	return actDone(map[string]any{"win": win.payload(), "app": win.App})
}

// find is the window a step named, as it is now; or, when its program was
// started again since, that program's topmost window of the same size.
func (a notchActor) find(act notchAct) (*RPCResult, error) {
	// front: it is also brought forward, for a job whose first step is a key
	// or words to type: those go to whichever window is in front. The system
	// may refuse, and then the step that needs it says so.
	found := func(win actWin) (*RPCResult, error) {
		if act.Front {
			// Bringing a window forward is acting on it (S8).
			if refusal := a.actsInWin(win); refusal != nil {
				return actRefuse(act, refusal)
			}
			if asked, front := a.p.BringForward(win); asked {
				log.Printf("[notch] act: the window of a job was brought forward: %v", front)
			}
		}
		return actDone(map[string]any{"win": win.payload(), "app": win.App})
	}
	if win, refusal := a.p.WindowNow(act); refusal == nil && win.sameSize(act) {
		return found(win)
	}
	if win, ok := a.p.Find(act.App, act.Win.W, act.Win.H); ok {
		return found(win)
	}
	return actRefuse(act, &notchActError{"gone", "no window of that program is there at that size"})
}

func (a notchActor) hand(act notchAct) (*RPCResult, error) {
	if a.hands == nil {
		return actRefuse(act, &notchActError{"failed", "no pointer here"})
	}
	var at lookPoint
	if act.Beside && !act.Screen && act.Win.ID == "" {
		here := a.p.Pointer()
		at = lookPoint{here.X + 18, here.Y + 14}
	} else {
		var refusal *notchActError
		if at, _, refusal = a.place(act); refusal != nil {
			return actRefuse(act, refusal)
		}
	}
	took := a.hands.HandTo(act.Hand, at, act.Beside)
	return actDone(map[string]any{"ms": took.Milliseconds()})
}

// count is how many more there are, read from what the window says about
// itself. Counts only: nothing that was read leaves this function.
func (a notchActor) count(act notchAct) (*RPCResult, error) {
	win, refusal := a.p.WindowNow(act)
	if refusal != nil {
		return actRefuse(act, refusal)
	}
	// Where this program looks away it does not count either.
	if a.hands == nil || a.away(notchAppKey(win.App), a.p.Title(win)) != "" {
		return actDone(map[string]any{"known": false, "left": 0})
	}
	left, known := watchCountLeft(func(k int) (lookThing, bool) {
		x, y := act.X+k*act.Dx, act.Y+k*act.Dy
		if x < 0 || y < 0 || x >= win.Rect.W || y >= win.Rect.H {
			return lookThing{}, false
		}
		return a.hands.ThingAt(lookPoint{win.Rect.X + x, win.Rect.Y + y}, false)
	}, act.Most)
	log.Printf("[notch] act: counted what is left: %d (could tell: %v)", left, known)
	return actDone(map[string]any{"known": known, "left": left})
}

// pitch is how far apart the rows really are at a place, read from the
// screen (watchRowStep). A number leaves this function, and nothing else.
func (a notchActor) pitch(act notchAct) (*RPCResult, error) {
	win, refusal := a.p.WindowNow(act)
	if refusal != nil {
		return actRefuse(act, refusal)
	}
	unknown := map[string]any{"known": false, "dy": 0}
	if a.away(notchAppKey(win.App), a.p.Title(win)) != "" {
		return actDone(unknown)
	}
	at, err := notchActPlace(act, win.Rect)
	if err != nil {
		return actRefuse(act, err.(*notchActError))
	}
	strip := watchStrip(win.Rect, at, float64(act.Dy))
	pixels, width, height, ok := a.p.Pixels(strip)
	if !ok {
		return actDone(unknown)
	}
	exact, why, ok := watchRowStep(pixels, width, height, float64(act.Dy), at.Y-strip.Y)
	if !ok {
		// Numbers only: how large the strip was and what repeated in it.
		log.Printf("[notch] act: no rows could be seen at that place: %s (the hand went %d)", why, act.Dy)
		return actDone(unknown)
	}
	if act.Dy < 0 {
		exact = -exact
	}
	log.Printf("[notch] act: the rows there are %.2f %s apart a step (the hand went %d)", exact, a.p.PitchUnit(), act.Dy)
	return actDone(map[string]any{"known": true, "dy": exact})
}

func (a notchActor) click(act notchAct) (*RPCResult, error) {
	at, win, refusal := a.place(act)
	if refusal != nil {
		return actRefuse(act, refusal)
	}
	if refusal := a.actsAt(act, at, win); refusal != nil {
		return actRefuse(act, refusal)
	}
	if refusal := a.p.Press(act, at, win); refusal != nil {
		return actRefuse(act, refusal)
	}
	return actDone(nil)
}

// inFront is why keys pressed now would not reach the window a step named,
// or nil when they would: it is there, in front, and can take them.
func (a notchActor) inFront(act notchAct) *notchActError {
	win, refusal := a.p.WindowNow(act)
	if refusal != nil {
		return refusal
	}
	if refusal := a.actsInWin(win); refusal != nil {
		return refusal
	}
	if !a.p.WaitFront(win) {
		return &notchActError{"front", "another window is in front"}
	}
	return a.p.Reach(win)
}

// keysIn presses keys in a window a step named: only when that window is the
// one in front, because the keys go to whatever is.
func (a notchActor) keysIn(act notchAct, keys string) *notchActError {
	if refusal := a.inFront(act); refusal != nil {
		return refusal
	}
	if err := a.p.Keys(keys); err != nil {
		return &notchActError{"failed", err.Error()}
	}
	return nil
}

func (a notchActor) keys(act notchAct) (*RPCResult, error) {
	if refusal := a.keysIn(act, act.Keys); refusal != nil {
		return actRefuse(act, refusal)
	}
	return actDone(nil)
}

// typeIn types words where the keyboard is, in the window they were typed in
// when the job was shown.
func (a notchActor) typeIn(act notchAct) (*RPCResult, error) {
	win, refusal := a.p.WindowNow(act)
	if refusal != nil {
		return actRefuse(act, refusal)
	}
	if refusal := a.actsInWin(win); refusal != nil {
		return actRefuse(act, refusal)
	}
	if !a.p.WaitFront(win) {
		return actRefuse(act, &notchActError{"front", "another window is in front"})
	}
	if refusal := a.p.Reach(win); refusal != nil {
		return actRefuse(act, refusal)
	}
	if err := a.p.Type(act.Text); err != nil {
		return actRefuse(act, &notchActError{"failed", err.Error()})
	}
	return actDone(nil)
}

// copy copies what is selected, and tells only its shape. The clipboard is
// emptied first, so that "nothing was copied" is not mistaken for the last
// thing that was; but only once the window is there and in front, so that a
// copy refused leaves the person's clipboard as it was.
func (a notchActor) copy(act notchAct) (*RPCResult, error) {
	for i := 0; i < act.Right; i++ {
		if refusal := a.keysIn(act, "shift,right"); refusal != nil {
			return actRefuse(act, refusal)
		}
	}
	for i := 0; i < act.Down; i++ {
		if refusal := a.keysIn(act, "shift,down"); refusal != nil {
			return actRefuse(act, refusal)
		}
	}
	if act.Right+act.Down > 0 {
		a.wait(60 * time.Millisecond)
	}
	if refusal := a.inFront(act); refusal != nil {
		return actRefuse(act, refusal)
	}
	clip := a.p.Clip()
	if !clip.Clear() {
		return actRefuse(act, &notchActError{"failed", "the clipboard could not be emptied"})
	}
	before, counted := clip.Seq()
	if refusal := a.keysIn(act, a.p.CopyKeys(act.Keys)); refusal != nil {
		return actRefuse(act, refusal)
	}
	text := ""
	for try := 0; try < 36; try++ {
		a.wait(25 * time.Millisecond)
		// Where the clipboard counts its changes, nothing is read until it
		// has changed, and then it is read once.
		if counted {
			if now, _ := clip.Seq(); now == before {
				continue
			}
		}
		got, ok := clip.Text()
		if ok {
			text = got
			break
		}
		if counted {
			break
		}
	}
	return actDone(clipShapeOf(text).payload())
}

// paste puts words or rows where a step says: at the caret of the window in
// front, or at a place, pressed first. Never into Jarvis's own window, and
// never at a place another program has come to since it was pointed at.
func (a notchActor) paste(act notchAct) (*RPCResult, error) {
	plain, html, shape := pasteFlavours(act)
	plain = a.p.PlainText(plain)
	clip := a.p.Clip()
	if act.Front {
		front, refusal := a.p.PasteFront()
		if refusal != nil {
			return actRefuse(act, refusal)
		}
		if refusal := a.actsInWin(front); refusal != nil {
			return actRefuse(act, refusal)
		}
		if !clip.Set(plain, html) {
			return actRefuse(act, &notchActError{"failed", "the clipboard could not be written"})
		}
		if err := a.p.Keys(a.p.PasteKeys()); err != nil {
			return actRefuse(act, &notchActError{"failed", err.Error()})
		}
		a.wait(120 * time.Millisecond)
		front = a.p.Again(front)
		return actDone(map[string]any{"win": front.payload(), "app": front.App, "shape": clipShapeOf(shape).payload()})
	}
	at, win, refusal := a.place(act)
	if refusal != nil {
		return actRefuse(act, refusal)
	}
	// A place on the screen that was pointed at a while ago: the program
	// that was there is asked for again, before the clipboard is touched.
	if act.Screen && !notchActStillIn(act.In, notchAppKey(a.p.AppAt(at))) {
		return actRefuse(act, &notchActError{"changed", "another program is at that place now"})
	}
	if refusal := a.actsAt(act, at, win); refusal != nil {
		return actRefuse(act, refusal)
	}
	before, had := clip.Text()
	if !clip.Set(plain, html) {
		return actRefuse(act, &notchActError{"failed", "the clipboard could not be written"})
	}
	restore := func() {
		if had {
			clip.SetText(before)
		} else {
			clip.Clear()
		}
	}
	if refusal := a.p.Press(act, at, win); refusal != nil {
		restore()
		return actRefuse(act, refusal)
	}
	target, ok := a.p.WindowAt(at)
	if !ok || !a.p.WaitFront(target) || a.p.Reach(target) != nil {
		restore()
		return actRefuse(act, &notchActError{"front", "the window at that place did not come to the front"})
	}
	a.wait(80 * time.Millisecond)
	if err := a.p.Keys(a.p.PasteKeys()); err != nil {
		restore()
		return actRefuse(act, &notchActError{"failed", err.Error()})
	}
	// What was put stays on the clipboard. A program reads the clipboard
	// when it gets round to the paste, and a slow one that got round to it
	// after the person's own text was put back would paste that instead: the
	// wrong thing, in the right place. A changed clipboard is the smaller
	// harm.
	a.wait(120 * time.Millisecond)
	target = a.p.Again(target)
	return actDone(map[string]any{
		"win": target.payload(), "app": target.App,
		"pt":    map[string]any{"x": at.X - target.Rect.X, "y": at.Y - target.Rect.Y},
		"shape": clipShapeOf(shape).payload(),
	})
}
