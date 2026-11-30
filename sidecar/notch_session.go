package main

import (
	"log"
	"sync"
	"sync/atomic"
	"time"
)

// The notch's part of one connection to the brain.
//
// With the notch off nothing of it polls, listens or draws: nothing is heard
// about where the person is or what goes on around them, the pointer is not
// watched and the look's ink has no thread. Before this file the two polls
// (where and around) were started once, the first time a brain with the
// notch on connected, and then ran for as long as this program did; on the
// Mac that kept an osascript going for every new page in a browser.
//
// What is made once and stays for the life of the program, idle while the
// notch is off: on Windows the icon thread (an STA that waits in GetMessage
// for a call, notch_where_windows.go) and the UI Automation thread (shared
// with the rest of the program, uia_windows.go); everywhere the look's reader
// goroutine (it waits on a channel that only a line fills); on the Mac the
// look's hands, which have no thread of their own and whose tap is off
// while nothing is wanted. None of them is asked anything with the notch off.
//
// A notchSession is made for each connection. SetOn(true) starts the polls
// and gives the look its hands; SetOn(false) takes all of it away again and
// waits until it has stopped. Close is SetOn(false) for good: the connection
// has ended, and a late word from it starts nothing.

// lookStopper is hands whose threads can be ended. Hands that cannot (the
// Mac's, which live on the main thread's taps) are made once and kept, as
// they always were.
type lookStopper interface {
	Stop()
}

// notchStarts are the things on this system that a session starts. The
// default is the platform's; a test counts them with its own.
type notchStarts struct {
	where  func(w *NotchWhere) (stop func())
	around func(a *NotchAround) (stop func())
	hands  func(l *NotchLook) lookHands
}

func platformNotchStarts() notchStarts {
	return notchStarts{where: platformNotchWhereStart, around: platformNotchAroundStart, hands: notchLookHandsStart}
}

// notchStartsHere is what a connection's session starts. A test swaps it.
var notchStartsHere = platformNotchStarts

// What the session tells the brain, on its connection.
type notchSessionSays struct {
	look   func(payload map[string]any, body []byte)
	around func(payload map[string]any)
	where  func(payload map[string]any, icon []byte)
}

type notchSession struct {
	// Held across every start and stop, so that two words about the switch
	// never overlap and a stop has ended before the next start begins.
	mu     sync.Mutex
	on     bool
	closed bool

	starts notchStarts
	says   notchSessionSays

	where    *NotchWhere
	around   *NotchAround
	look     *NotchLook
	lookAway func(app, title string) string
	watchOff func()

	whereStop  func()
	aroundStop func()
	hands      lookHands
}

func newNotchSession(starts notchStarts, says notchSessionSays) *notchSession {
	return &notchSession{
		starts: starts, says: says,
		where: notchWhere, around: notchAround, look: notchLooker,
		lookAway: notchLookAway, watchOff: notchWatchOff,
	}
}

// SetOn is the brain saying whether it has the notch on.
func (s *notchSession) SetOn(on bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return
	}
	if on {
		s.start()
	} else {
		s.stop()
	}
}

// Close ends the session with its connection.
func (s *notchSession) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.stop()
	s.closed = true
}

func (s *notchSession) start() {
	if s.on {
		return
	}
	s.on = true
	// Looking at a thing on the screen (notch_looker.go): what a line held
	// goes out on this connection.
	if notchStoppedYet("look") {
		s.hands = s.starts.hands(s.look)
	}
	if s.hands != nil {
		setNotchLookHands(s.hands)
		s.look.Use(s.hands, s.lookAway, s.says.look)
	}
	// Whether the person is on a call, and whether this machine has a
	// connection (notch_around.go): told on the same terms.
	if notchStoppedYet("around") {
		s.aroundStop = s.starts.around(s.around)
	}
	s.around.Use(s.says.around)
	if notchStoppedYet("where") {
		s.whereStop = s.starts.where(s.where)
	}
	s.where.Use(s.says.where)
}

// stop forgets first, so that nothing more is said, and then stops, so
// that nothing more is heard. It is done even when the session is not on:
// a brain that says "off" is never left with anything held.
func (s *notchSession) stop() {
	s.where.Forget()
	s.around.Forget()
	s.look.Forget()
	s.watchOff()
	if s.whereStop != nil {
		notchStopWithin("where", s.whereStop)
		s.whereStop = nil
	}
	if s.aroundStop != nil {
		notchStopWithin("around", s.aroundStop)
		s.aroundStop = nil
	}
	if s.hands != nil {
		if stopper, ok := s.hands.(lookStopper); ok {
			clearNotchLookHands(s.hands)
			notchStopWithin("look", stopper.Stop)
		}
		s.hands = nil
	}
	// Nothing heard before is said to the next brain (notch_where.go,
	// notch_around.go): only what is heard after the next start.
	s.where.clearHeard()
	s.around.clearHeard()
	s.on = false
}

// A stop is waited for this long. Each one ends by itself in far less (the
// slowest, the where, waits at most for an icon and a site); one that does
// not, an asking of the system that hangs, is left to end on its own, with a
// line in the log, so that the connection's read loop goes on.
var notchStopWait = 5 * time.Second

// The stops still under way, by part: across sessions, since a stop that ran
// past its wait can still be under way when the next connection starts.
var (
	notchStoppingMu sync.Mutex
	notchStopping   = map[string]chan struct{}{}
)

// notchStopWithin runs a part's stop and waits for it, but not past
// notchStopWait.
func notchStopWithin(part string, stop func()) {
	done := make(chan struct{})
	notchStoppingMu.Lock()
	notchStopping[part] = done
	notchStoppingMu.Unlock()
	go func() {
		stop()
		notchStoppingMu.Lock()
		if notchStopping[part] == done {
			delete(notchStopping, part)
		}
		notchStoppingMu.Unlock()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(notchStopWait):
		log.Printf("[notch] the %s did not stop within %v; it is left to end by itself", part, notchStopWait)
	}
}

// notchStoppedYet says whether a part may start: no stop of it is under
// way, or the one that is ends within notchStopWait. A part still stopping
// after that is not started again (two of it would run at once); the next
// switch on tries again.
func notchStoppedYet(part string) bool {
	notchStoppingMu.Lock()
	done := notchStopping[part]
	notchStoppingMu.Unlock()
	if done == nil {
		return true
	}
	select {
	case <-done:
		return true
	case <-time.After(notchStopWait):
		log.Printf("[notch] the %s is still stopping; it is not started again this time", part)
		return false
	}
}

// The look's hands of the moment, which also move Jarvis's pointers for a
// job (notchActHands). Nil while the notch is off on a system whose hands
// stop, and where the look has none.
type lookHandsHeld struct{ hands lookHands }

var notchLookHandsNow atomic.Pointer[lookHandsHeld]

func currentNotchLookHands() lookHands {
	if held := notchLookHandsNow.Load(); held != nil {
		return held.hands
	}
	return nil
}

// setNotchLookHands makes hands the look's hands of the moment and gives
// back the ones before.
func setNotchLookHands(hands lookHands) lookHands {
	var held *lookHandsHeld
	if hands != nil {
		held = &lookHandsHeld{hands}
	}
	if was := notchLookHandsNow.Swap(held); was != nil {
		return was.hands
	}
	return nil
}

// clearNotchLookHands takes hands away, if they are still the ones of the moment.
func clearNotchLookHands(hands lookHands) {
	if held := notchLookHandsNow.Load(); held != nil && held.hands == hands {
		notchLookHandsNow.CompareAndSwap(held, nil)
	}
}

// Hands that cannot stop are made once for the life of the program, as they
// were before sessions: so is the answer "none here".
var (
	notchLookKeptMu   sync.Mutex
	notchLookKeptMade bool
	notchLookKept     lookHands
)

// notchLookHandsStart gives the look its hands: new ones each time on a
// system whose hands stop, the same ones every time elsewhere.
func notchLookHandsStart(l *NotchLook) lookHands {
	notchLookKeptMu.Lock()
	defer notchLookKeptMu.Unlock()
	if notchLookKeptMade {
		return notchLookKept
	}
	hands := platformNotchLookHands(l)
	if _, stops := hands.(lookStopper); stops {
		return hands
	}
	notchLookKept, notchLookKeptMade = hands, true
	return hands
}
