package main

import (
	"context"
	"encoding/json"
	"fmt"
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
// A notchSession is made for each connection (newNotchConnSession). It owns
// what the notch says on that connection: the one queue everything goes out
// through, and the senders of the talk, the call, the look, the around and
// the where. SetOn(true) starts the polls and gives the look its hands;
// SetOn(false) takes all of it away again and waits until it has stopped.
// Close is SetOn(false) for good: the talk and the call are forgotten, the
// queue ends, and a late word from the connection starts nothing.
//
// The session of the moment is the one thing kept about the connection
// outside it (notchSessionNow). What lives across connections (the never
// list, the icons, the pen and the line on screen) stays in notchWhere,
// notchAround, notchLooker, notchTalk and notchCalls, which a session is
// given.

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

	// The connection's queue and its way to the brain (newNotchConnSession);
	// nil in a session a test makes with its own says.
	out    *notchOut
	outEnd context.CancelFunc
	send   func(evt SidecarEvent, body []byte) error
	talk   *notchTalker
	calls  *NotchCall

	starts notchStarts
	says   notchSessionSays

	where    *NotchWhere
	around   *NotchAround
	look     *NotchLook
	lookAway func(app, title string) string
	watchOff func()

	whereStop  func()
	aroundStop func()
	// Read by jobs (notchActHands) from any goroutine: written under mu,
	// read with its own lock.
	handsMu sync.Mutex
	hands   lookHands
}

func newNotchSession(starts notchStarts, says notchSessionSays) *notchSession {
	return &notchSession{
		starts: starts, says: says,
		where: notchWhere, around: notchAround, look: notchLooker,
		talk: notchTalk, calls: notchCalls,
		lookAway: notchLookAway, watchOff: notchWatchOff,
	}
}

// The session of the connection of the moment, or nil with none.
var notchSessionNow atomic.Pointer[notchSession]

// newNotchConnSession makes a connection's session and makes it the one of
// the moment. Everything it says goes out through one queue of its own
// (notch_out.go), which ends with ctx or with Close. Until a microphone is
// given (UseMic), a hold of the talk keys is answered "refused".
func newNotchConnSession(ctx context.Context, send func(ctx context.Context, evt SidecarEvent, body []byte) error) *notchSession {
	s := newNotchSession(notchStartsHere(), notchSessionSays{})
	outCtx, outEnd := context.WithCancel(ctx)
	s.out, s.outEnd = newNotchOut(outCtx, notchOutRoom), outEnd
	s.send = func(evt SidecarEvent, body []byte) error { return send(ctx, evt, body) }
	s.says = notchSessionSays{
		look: func(payload map[string]any, body []byte) {
			s.say(notchLookEvent, payload, body, "application/x-notch-look", fmt.Sprintf("look: %v", payload["phase"]))
		},
		around: func(payload map[string]any) {
			s.say(notchAroundEvent, payload, nil, "", "what is going on around the person")
		},
		where: func(payload map[string]any, icon []byte) {
			// "Looking away" must not be the event a full queue drops: every
			// event the notch sends is high.
			s.say(notchWhereEvent, payload, icon, "image/png", "where the person is")
		},
	}
	s.talk.use(nil, s.sayTalk)
	notchSessionNow.Store(s)
	return s
}

// say puts one event on the queue. The person is waiting on every one of
// them: never the event dropped when the brain's queue is full. A body goes
// beside the event, not in its payload.
func (s *notchSession) say(kind string, payload map[string]any, body []byte, mime, what string) {
	evt := SidecarEvent{Type: "sidecar_event", EventType: kind, Timestamp: time.Now().UnixMilli(), Priority: "high", Payload: payload}
	if body != nil {
		evt.Binary = BinaryDataInline{Type: "inline", MimeType: mime}
	}
	s.out.do(func() {
		if err := s.send(evt, body); err != nil {
			log.Printf("[notch] %s did not reach the brain: %v", what, err)
		}
	})
}

// sayTalk is what the talk keys record.
func (s *notchSession) sayTalk(phase string, payload map[string]any, pcm []byte) {
	payload["phase"] = phase
	mime := ""
	if pcm != nil {
		mime = "audio/pcm"
	}
	s.say(notchTalkEvent, payload, pcm, mime, fmt.Sprintf("talk: %q", phase))
}

// sayCall is what is heard of a call: the kind and the size in the log,
// never what was said.
func (s *notchSession) sayCall(payload map[string]any, pcm []byte) {
	mime := ""
	if pcm != nil {
		mime = "audio/pcm"
	}
	s.say(notchCallEvent, payload, pcm, mime, fmt.Sprintf("call: a %v", payload["phase"]))
}

// SayPage is what the notch's page says to the brain, as it came.
func (s *notchSession) SayPage(text string) {
	s.say("notch.message", map[string]any{"message": json.RawMessage(text)}, nil, "", "a message from the page")
}

// UseMic gives the talk keys this connection's microphone.
func (s *notchSession) UseMic(mic *notchTalkMic) {
	s.talk.use(mic, s.sayTalk)
}

// ForgetMic takes it away again, before the microphone itself goes.
func (s *notchSession) ForgetMic() {
	s.talk.forget()
}

// UseCalls gives the call listener (notch_call.go) its devices; what it
// hears goes out on this connection.
func (s *notchSession) UseCalls(ears *notchCallEars) {
	s.calls.Use(ears, s.sayCall)
}

// ForgetCalls closes the devices and stops telling, before they go.
func (s *notchSession) ForgetCalls() {
	s.calls.Forget()
}

// Hands are the look's hands of the moment, which also move Jarvis's
// pointers for a job. Nil while the notch is off on a system whose hands
// stop, and where the look has none.
func (s *notchSession) Hands() lookHands {
	s.handsMu.Lock()
	defer s.handsMu.Unlock()
	return s.hands
}

func (s *notchSession) setHands(hands lookHands) {
	s.handsMu.Lock()
	s.hands = hands
	s.handsMu.Unlock()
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

// Close ends the session with its connection: what it started stops, the
// talk and the call are forgotten, and its queue ends.
func (s *notchSession) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return
	}
	s.stop()
	s.closed = true
	notchSessionNow.CompareAndSwap(s, nil)
	if s.out != nil {
		s.talk.forget()
		s.calls.Forget()
		s.outEnd()
	}
}

// notchSessionOff is the notch switched off on this connection by other
// means than the register_ack (notch.configure {enabled: false}).
func notchSessionOff() {
	if s := notchSessionNow.Load(); s != nil {
		s.SetOn(false)
	}
}

func (s *notchSession) start() {
	if s.on {
		return
	}
	s.on = true
	// Looking at a thing on the screen (notch_looker.go): what a line held
	// goes out on this connection.
	if s.hands == nil && notchStoppedYet("look") {
		s.setHands(s.starts.hands(s.look))
	}
	if s.hands != nil {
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
	// Hands that cannot stop stay the look's, as they always were.
	if stopper, ok := s.hands.(lookStopper); ok {
		s.setHands(nil)
		notchStopWithin("look", stopper.Stop)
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

// currentNotchLookHands is the look's hands of the session of the moment.
func currentNotchLookHands() lookHands {
	if s := notchSessionNow.Load(); s != nil {
		return s.Hands()
	}
	return nil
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
