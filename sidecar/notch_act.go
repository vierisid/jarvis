package main

import "log"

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
//     display, the Mac one pixel to a point) and what they are counted in.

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
}

// notchActor does the verbs over a platform.
type notchActor struct {
	p     actPlatform
	hands lookHands
	// away says where the look looks away (notchLookAway).
	away func(app, title string) string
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
