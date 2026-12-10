package main

import (
	"context"
	"encoding/json"
	"fmt"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jarvis/sidecar/internal/update"
)

// fakeNotchSystem stands in for what a session starts on a real system: the
// where and around polls, each a goroutine that runs until stopped, and the
// look's hands, which may or may not stop.
type fakeNotchSystem struct {
	t           *testing.T
	mu          sync.Mutex
	log         []string
	whereRun    int // running now
	aroundRun   int
	handsRun    int
	whereStarts int
	whereStops  int
	aroundStart int
	aroundStops int
	handsMade   int
	handsStops  int
	watchOffs   int
	// Hands that cannot stop (the Mac's): made once and kept.
	keepHands bool
	kept      *fakeStoppingHands
	// The where to check, at its stop, that it was forgotten first.
	where *NotchWhere
}

type fakeStoppingHands struct {
	*fakeHands
	sys     *fakeNotchSystem
	stopped atomic.Bool
	done    chan struct{}
}

func (h *fakeStoppingHands) Stop() {
	if h.stopped.Swap(true) {
		h.sys.t.Error("hands stopped twice")
		return
	}
	close(h.done)
	h.sys.mu.Lock()
	h.sys.handsStops++
	h.sys.handsRun--
	h.sys.log = append(h.sys.log, "hands stop")
	h.sys.mu.Unlock()
}

// keptHands hides Stop: hands with no way to stop.
type keptHands struct{ *fakeHands }

func (s *fakeNotchSystem) note(what string) {
	s.log = append(s.log, what)
}

// poll is one running poll: a goroutine that ticks until its stop, which
// waits for it to end, as the real ones do.
func (s *fakeNotchSystem) poll(name string, running *int, starts, stops *int) func() {
	s.mu.Lock()
	*starts++
	*running++
	if *running > 1 {
		s.t.Errorf("%s started while one was running", name)
	}
	s.note(name + " start")
	s.mu.Unlock()
	quit, done := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(done)
		tick := time.NewTicker(time.Millisecond)
		defer tick.Stop()
		for {
			select {
			case <-quit:
				return
			case <-tick.C:
			}
		}
	}()
	var once sync.Once
	return func() {
		once.Do(func() {
			if s.where != nil && name == "where" && s.where.On() {
				s.t.Error("where was stopped while still told to the brain: forget first")
			}
			close(quit)
			<-done
			s.mu.Lock()
			*stops++
			*running--
			s.note(name + " stop")
			s.mu.Unlock()
		})
	}
}

func (s *fakeNotchSystem) starts() notchStarts {
	return notchStarts{
		where: func(w *NotchWhere) func() {
			return s.poll("where", &s.whereRun, &s.whereStarts, &s.whereStops)
		},
		around: func(a *NotchAround) func() {
			return s.poll("around", &s.aroundRun, &s.aroundStart, &s.aroundStops)
		},
		hands: func(l *NotchLook) lookHands {
			s.mu.Lock()
			defer s.mu.Unlock()
			if s.keepHands {
				if s.kept == nil {
					s.handsMade++
					s.kept = &fakeStoppingHands{fakeHands: &fakeHands{}, sys: s, done: make(chan struct{})}
				}
				return keptHands{s.kept.fakeHands}
			}
			s.handsMade++
			s.handsRun++
			if s.handsRun > 1 {
				s.t.Error("hands made while others were running")
			}
			s.note("hands start")
			return &fakeStoppingHands{fakeHands: &fakeHands{}, sys: s, done: make(chan struct{})}
		},
	}
}

func (s *fakeNotchSystem) whereStartsNow() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.whereStarts
}

func (s *fakeNotchSystem) counts() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return fmt.Sprintf("where %d/%d around %d/%d hands %d/%d running %d %d %d",
		s.whereStarts, s.whereStops, s.aroundStart, s.aroundStops, s.handsMade, s.handsStops,
		s.whereRun, s.aroundRun, s.handsRun)
}

// useNotchSession makes s the session of the moment for the length of a test.
func useNotchSession(t *testing.T, s *notchSession) {
	t.Helper()
	prev := notchSessionNow.Swap(s)
	t.Cleanup(func() { notchSessionNow.Store(prev) })
}

// setNotchLookHands gives a test hands for jobs to use (notchActHands): a
// session of the moment that holds them, or none for nil. It gives back the
// hands before.
func setNotchLookHands(hands lookHands) lookHands {
	prev := currentNotchLookHands()
	if hands == nil {
		notchSessionNow.Store(nil)
		return prev
	}
	s := newNotchSession(notchStarts{}, notchSessionSays{})
	s.hands = hands
	notchSessionNow.Store(s)
	return prev
}

// testNotchSession is a session on parts of its own, so that nothing of the
// program's own where, around or look is touched.
func testNotchSession(t *testing.T, sys *fakeNotchSystem) (*notchSession, *[]string) {
	t.Helper()
	var mu sync.Mutex
	said := &[]string{}
	say := func(what string) {
		mu.Lock()
		*said = append(*said, what)
		mu.Unlock()
	}
	s := newNotchSession(sys.starts(), notchSessionSays{
		look: func(map[string]any, []byte) { say("look") },
		around: func(payload map[string]any) {
			said, _ := json.Marshal(payload)
			say("around " + string(said))
		},
		where: func(payload map[string]any, _ []byte) {
			say(fmt.Sprintf("where app=%v title=%v look=%v", payload["app"], payload["title"], payload["look"]))
		},
	})
	s.where = &NotchWhere{icons: map[string][]byte{}}
	s.around = &NotchAround{}
	s.look = newNotchLook()
	s.lookAway = func(string, string) string { return "" }
	s.watchOff = func() {
		sys.mu.Lock()
		sys.watchOffs++
		sys.mu.Unlock()
	}
	sys.where = s.where
	useNotchSession(t, s)
	return s, said
}

// Goroutines settle a moment after they end; the count is read until it
// comes down or a second has gone.
func goroutinesBackTo(t *testing.T, base int) {
	t.Helper()
	deadline := time.Now().Add(time.Second)
	for {
		n := runtime.NumGoroutine()
		if n <= base {
			return
		}
		if time.Now().After(deadline) {
			buf := make([]byte, 1<<20)
			t.Fatalf("%d goroutines, %d before:\n%s", n, base, buf[:runtime.Stack(buf, true)])
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// The notch switched off after having been on: before sessions, the where
// and around polls ran on, and on Windows so did the look's two threads.
func TestNotchSessionOffStopsWhatOnStarted(t *testing.T) {
	sys := &fakeNotchSystem{t: t}
	s, _ := testNotchSession(t, sys)
	s.SetOn(true)
	if got := sys.counts(); got != "where 1/0 around 1/0 hands 1/0 running 1 1 1" {
		t.Fatalf("on: %s", got)
	}
	if currentNotchLookHands() == nil || !s.where.On() {
		t.Fatal("on: the look has no hands, or where is not told")
	}
	s.SetOn(false)
	if got := sys.counts(); got != "where 1/1 around 1/1 hands 1/1 running 0 0 0" {
		t.Fatalf("off: %s", got)
	}
	if currentNotchLookHands() != nil {
		t.Fatal("off: the stopped hands are still the look's, for a job to use")
	}
	if s.where.On() {
		t.Fatal("off: where is still told")
	}
}

// Off, on, off, on, off: each on starts once, each off stops what it
// started, and nothing is left running or waiting.
func TestNotchSessionOffOnOffLeavesNothing(t *testing.T) {
	sys := &fakeNotchSystem{t: t}
	s, _ := testNotchSession(t, sys)
	// The look's own reader is started the first time it is used, once for
	// the life of the look: it is counted in before the base.
	s.SetOn(true)
	s.SetOn(false)
	base := runtime.NumGoroutine()
	s.SetOn(false)
	for i := 0; i < 5; i++ {
		s.SetOn(true)
		s.SetOn(true) // said twice: started once
		s.SetOn(false)
		s.SetOn(false)
	}
	if got := sys.counts(); got != "where 6/6 around 6/6 hands 6/6 running 0 0 0" {
		t.Fatalf("%s", got)
	}
	goroutinesBackTo(t, base)
}

// Stops come in the order that nothing is said after the brain is gone:
// forgotten first, then stopped; and a stop has ended before the next start.
func TestNotchSessionStopsEndBeforeTheNextStart(t *testing.T) {
	sys := &fakeNotchSystem{t: t}
	s, _ := testNotchSession(t, sys)
	s.SetOn(true)
	s.SetOn(false)
	s.SetOn(true)
	sys.mu.Lock()
	got := strings.Join(sys.log, ", ")
	sys.mu.Unlock()
	want := "hands start, around start, where start, where stop, around stop, hands stop, hands start, around start, where start"
	if got != want {
		t.Fatalf("\n got %s\nwant %s", got, want)
	}
}

// A connection that ends closes its session; a word that comes late from it
// starts nothing, and the next connection's session starts afresh.
func TestNotchSessionReconnectClosesTheOldOne(t *testing.T) {
	sys := &fakeNotchSystem{t: t}
	old, _ := testNotchSession(t, sys)
	old.SetOn(true)
	old.Close()
	if got := sys.counts(); got != "where 1/1 around 1/1 hands 1/1 running 0 0 0" {
		t.Fatalf("closed: %s", got)
	}
	old.SetOn(true) // late, from the connection that has gone
	if got := sys.counts(); got != "where 1/1 around 1/1 hands 1/1 running 0 0 0" {
		t.Fatalf("a closed session started again: %s", got)
	}
	old.Close() // twice is nothing
	next, _ := testNotchSession(t, sys)
	next.SetOn(true)
	if got := sys.counts(); got != "where 2/1 around 2/1 hands 2/1 running 1 1 1" {
		t.Fatalf("next: %s", got)
	}
	next.Close()
	if got := sys.counts(); got != "where 2/2 around 2/2 hands 2/2 running 0 0 0" {
		t.Fatalf("next closed: %s", got)
	}
}

// A brain that says "off" first never had anything started: nothing stops.
func TestNotchSessionOffFirstStartsAndStopsNothing(t *testing.T) {
	sys := &fakeNotchSystem{t: t}
	s, said := testNotchSession(t, sys)
	s.SetOn(false)
	s.Close()
	if got := sys.counts(); got != "where 0/0 around 0/0 hands 0/0 running 0 0 0" {
		t.Fatalf("%s", got)
	}
	if len(*said) != 0 {
		t.Fatalf("said %v", *said)
	}
}

// Hands that cannot stop (the Mac's) are made once and kept, and are left
// the look's hands with the notch off, as before sessions.
func TestNotchSessionKeepsHandsThatCannotStop(t *testing.T) {
	sys := &fakeNotchSystem{t: t, keepHands: true}
	s, _ := testNotchSession(t, sys)
	s.SetOn(true)
	s.SetOn(false)
	s.SetOn(true)
	s.SetOn(false)
	if got := sys.counts(); got != "where 2/2 around 2/2 hands 1/0 running 0 0 0" {
		t.Fatalf("%s", got)
	}
	if currentNotchLookHands() == nil {
		t.Fatal("kept hands were taken away")
	}
}

// After the notch goes off, the look no longer uses the hands: a line or a
// point that comes late reaches nothing.
func TestNotchSessionOffTakesTheHandsFromTheLook(t *testing.T) {
	sys := &fakeNotchSystem{t: t}
	s, _ := testNotchSession(t, sys)
	s.SetOn(true)
	s.SetOn(false)
	s.look.Keys(true)
	if s.look.Wants() {
		t.Fatal("the look still wants the pointer with the notch off")
	}
}

// Switched from many goroutines at once (a register_ack racing the end of
// its connection): starts and stops never overlap and always balance.
func TestNotchSessionSwitchedFromManyPlacesStaysBalanced(t *testing.T) {
	sys := &fakeNotchSystem{t: t}
	s, _ := testNotchSession(t, sys)
	s.SetOn(true)
	s.SetOn(false)
	base := runtime.NumGoroutine()
	var wg sync.WaitGroup
	for g := 0; g < 8; g++ {
		wg.Add(1)
		go func(g int) {
			defer wg.Done()
			for i := 0; i < 40; i++ {
				s.SetOn((i+g)%3 != 0)
			}
		}(g)
	}
	wg.Wait()
	s.Close()
	sys.mu.Lock()
	balanced := sys.whereStarts == sys.whereStops && sys.aroundStart == sys.aroundStops && sys.handsMade == sys.handsStops
	running := sys.whereRun + sys.aroundRun + sys.handsRun
	sys.mu.Unlock()
	if !balanced || running != 0 {
		t.Fatalf("%s", sys.counts())
	}
	goroutinesBackTo(t, base)
}

// Through the real connection: a brain with the notch on starts the polls,
// and the connection ending stops them; a brain that comes back with the
// notch off starts none.
func TestNotchConnectionStartsWithTheNotchAndStopsWithTheConnection(t *testing.T) {
	sys := &fakeNotchSystem{t: t}
	prevStarts := notchStartsHere
	notchStartsHere = sys.starts
	t.Cleanup(func() { notchStartsHere = prevStarts })
	prevSession := notchSessionNow.Load()
	t.Cleanup(func() { notchSessionNow.Store(prevSession) })

	connect := func(notchOn bool) (wait func(), end func()) {
		starts := sys.whereStartsNow()
		wsURL, _ := brainScript(t, fmt.Sprintf(`{"type":"register_ack","latest":"0.0.0-dev","notch":%v}`, notchOn))
		c := &SidecarClient{
			config:   &SidecarConfig{},
			claims:   &SidecarTokenClaims{Brain: wsURL},
			handlers: map[string]RPCHandler{},
			updater:  newFakeUpdater(t, "0.0.0-dev", update.Mode{Kind: update.ModeManual}).Updater,
		}
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan error, 1)
		go func() { done <- c.connectAndServe(ctx) }()
		return func() {
				deadline := time.Now().Add(5 * time.Second)
				for notchSessionNow.Load() == nil || (notchOn && sys.whereStartsNow() == starts) {
					if time.Now().After(deadline) {
						t.Fatalf("the connection did not come up: %s", sys.counts())
					}
					time.Sleep(5 * time.Millisecond)
				}
			}, func() {
				cancel()
				select {
				case <-done:
				case <-time.After(5 * time.Second):
					t.Fatal("connectAndServe did not return")
				}
			}
	}

	wait, end := connect(true)
	wait()
	if got := sys.counts(); got != "where 1/0 around 1/0 hands 1/0 running 1 1 1" {
		t.Fatalf("on: %s", got)
	}
	end()
	if got := sys.counts(); got != "where 1/1 around 1/1 hands 1/1 running 0 0 0" {
		t.Fatalf("the connection ended and the polls ran on: %s", got)
	}

	wait, end = connect(false)
	wait()
	time.Sleep(50 * time.Millisecond) // the ack has been read: nothing was started for it
	if got := sys.counts(); got != "where 1/1 around 1/1 hands 1/1 running 0 0 0" {
		t.Fatalf("a brain with the notch off started something: %s", got)
	}
	end()

	wait, end = connect(true)
	wait()
	end()
	if got := sys.counts(); got != "where 2/2 around 2/2 hands 2/2 running 0 0 0" {
		t.Fatalf("on again, then gone: %s", got)
	}
}

// A brain told after a stop hears nothing of what was heard before it: not
// the app, its title or a password field, and not the call.
func TestNotchSessionSaysNothingStaleAfterAStop(t *testing.T) {
	sys := &fakeNotchSystem{t: t}
	s, said := testNotchSession(t, sys)
	s.SetOn(true)
	s.where.SetFront(notchFront{App: "bank", Name: "Bank", Title: "My account", Password: true}, nil)
	s.where.SetStill(true)
	s.around.SetCall(true)
	s.around.SetOnline(false)
	s.SetOn(false)
	*said = nil
	s.SetOn(true)
	for _, line := range *said {
		if strings.Contains(line, "bank") || strings.Contains(line, "My account") || strings.Contains(line, "password") ||
			strings.HasPrefix(line, "around") {
			t.Fatalf("said after the start, before anything was heard: %v", *said)
		}
	}
	// What is heard after the start is said.
	s.around.SetCall(false)
	s.where.SetFront(notchFront{App: "notepad", Name: "Notepad", Title: "notes"}, nil)
	got := strings.Join(*said, " | ")
	if !strings.Contains(got, `around {"call":false}`) || !strings.Contains(got, "app=notepad") {
		t.Fatalf("%s", got)
	}
	s.Close()
}

// Off ends the watching of what the hands do, every time, and forgets the
// around: what the system says after it reaches nobody.
func TestNotchSessionOffEndsTheWatchingAndForgetsTheAround(t *testing.T) {
	sys := &fakeNotchSystem{t: t}
	s, said := testNotchSession(t, sys)
	s.SetOn(true)
	s.SetOn(false)
	s.SetOn(false)
	sys.mu.Lock()
	offs := sys.watchOffs
	sys.mu.Unlock()
	if offs != 2 {
		t.Fatalf("the watching was ended %d times for two offs", offs)
	}
	*said = nil
	s.around.SetCall(true)
	s.where.SetFront(notchFront{App: "notepad"}, nil)
	if len(*said) != 0 {
		t.Fatalf("said with the notch off: %v", *said)
	}
}

// On gives the around and the look this connection's way to the brain.
func TestNotchSessionOnGivesTheAroundAndTheLookTheirSender(t *testing.T) {
	sys := &fakeNotchSystem{t: t}
	s, said := testNotchSession(t, sys)
	s.SetOn(true)
	s.around.SetCall(true)
	if got := strings.Join(*said, " | "); !strings.Contains(got, `around {"call":true}`) {
		t.Fatalf("the around was not told its sender: %s", got)
	}
	s.look.mu.Lock()
	hasSend := s.look.send != nil
	s.look.mu.Unlock()
	if !hasSend {
		t.Fatal("the look was not told its sender")
	}
	s.Close()
}

// A stop that hangs (an asking of the system with no deadline) holds the
// switch only for notchStopWait; the part is not started twice while it is
// still stopping, and is started again once it has stopped.
func TestNotchSessionAStopThatHangsHoldsNothingUp(t *testing.T) {
	prev := notchStopWait
	notchStopWait = 50 * time.Millisecond
	t.Cleanup(func() { notchStopWait = prev })
	release := make(chan struct{})
	var aroundStarts, aroundRunning atomic.Int32
	sys := &fakeNotchSystem{t: t}
	s, _ := testNotchSession(t, sys)
	s.starts.around = func(*NotchAround) func() {
		aroundStarts.Add(1)
		if aroundRunning.Add(1) > 1 {
			t.Error("two arounds at once")
		}
		return func() {
			<-release
			aroundRunning.Add(-1)
		}
	}
	s.SetOn(true)
	began := time.Now()
	s.SetOn(false)
	if took := time.Since(began); took > time.Second {
		t.Fatalf("off waited %v for a stop that hangs", took)
	}
	s.SetOn(true) // still stopping: not started again
	if n := aroundStarts.Load(); n != 1 {
		t.Fatalf("started %d times while the first was still stopping", n)
	}
	s.SetOn(false)
	close(release)
	deadline := time.Now().Add(2 * time.Second)
	for aroundRunning.Load() != 0 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	s.SetOn(true)
	if n := aroundStarts.Load(); n != 2 {
		t.Fatalf("not started again once stopped: %d", n)
	}
	s.Close()
}

// notch.configure is the brain's switch said another way: off stops what
// the register_ack started, and on starts it again.
func TestNotchConfigureSwitchesItsSessionOffAndOnAgain(t *testing.T) {
	sys := &fakeNotchSystem{t: t}
	s, _ := testNotchSession(t, sys)
	configure := notchConfigureOnSession(s, makeNotchConfigureHandler(&NotchService{}))
	s.SetOn(true)
	if _, err := configure(map[string]any{"enabled": true}); err != nil {
		t.Fatal(err)
	}
	if got := sys.counts(); got != "where 1/0 around 1/0 hands 1/0 running 1 1 1" {
		t.Fatalf("on said twice: %s", got)
	}
	if _, err := configure(map[string]any{"enabled": false}); err != nil {
		t.Fatal(err)
	}
	if got := sys.counts(); got != "where 1/1 around 1/1 hands 1/1 running 0 0 0" {
		t.Fatalf("configure off left the notch running: %s", got)
	}
	if _, err := configure(map[string]any{"enabled": true}); err != nil {
		t.Fatal(err)
	}
	if got := sys.counts(); got != "where 2/1 around 2/1 hands 2/1 running 1 1 1" {
		t.Fatalf("configure on did not start it again: %s", got)
	}
	// A word the handler refuses switches nothing.
	if _, err := configure(map[string]any{"enabled": "no"}); err == nil {
		t.Fatal("a string was taken for a switch")
	}
	if got := sys.counts(); got != "where 2/1 around 2/1 hands 2/1 running 1 1 1" {
		t.Fatalf("a refused word switched: %s", got)
	}
	s.Close()
}

// A configure from a connection that has gone reaches its own (closed)
// session, never the next connection's.
func TestNotchConfigureActsOnlyOnTheSessionOfItsConnection(t *testing.T) {
	sys := &fakeNotchSystem{t: t}
	old, _ := testNotchSession(t, sys)
	late := notchConfigureOnSession(old, makeNotchConfigureHandler(&NotchService{}))
	old.SetOn(true)
	old.Close()
	next, _ := testNotchSession(t, sys)
	next.SetOn(true)
	late(map[string]any{"enabled": false})
	if got := sys.counts(); got != "where 2/1 around 2/1 hands 2/1 running 1 1 1" {
		t.Fatalf("a late off from the old connection reached the new one: %s", got)
	}
	late(map[string]any{"enabled": true})
	if got := sys.counts(); got != "where 2/1 around 2/1 hands 2/1 running 1 1 1" {
		t.Fatalf("a late on from the old connection started something: %s", got)
	}
	next.Close()
}

// Through the real read loop: a notch.configure off from the brain stops
// this connection's session.
func TestNotchConfigureOffThroughTheConnection(t *testing.T) {
	sys := &fakeNotchSystem{t: t}
	prevStarts := notchStartsHere
	notchStartsHere = sys.starts
	t.Cleanup(func() { notchStartsHere = prevStarts })
	prevSession := notchSessionNow.Load()
	t.Cleanup(func() { notchSessionNow.Store(prevSession) })
	wsURL, replies := brainScript(t,
		`{"type":"register_ack","latest":"0.0.0-dev","notch":true}`,
		`{"type":"rpc_request","id":"c1","method":"notch.configure","params":{"enabled":false}}`,
	)
	c := &SidecarClient{
		config:   &SidecarConfig{},
		claims:   &SidecarTokenClaims{Brain: wsURL},
		handlers: map[string]RPCHandler{"notch.configure": makeNotchConfigureHandler(&NotchService{})},
		updater:  newFakeUpdater(t, "0.0.0-dev", update.Mode{Kind: update.ModeManual}).Updater,
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- c.connectAndServe(ctx) }()
	defer func() {
		cancel()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			t.Error("connectAndServe did not return")
		}
	}()
	deadline := time.After(5 * time.Second)
	for answered := false; !answered; {
		select {
		case m := <-replies:
			if p, ok := m["payload"].(map[string]any); ok && m["type"] == "rpc_result" && p["rpc_id"] == "c1" {
				answered = true
			}
		case <-deadline:
			t.Fatal("notch.configure was not answered")
		}
	}
	if got := sys.counts(); got != "where 1/1 around 1/1 hands 1/1 running 0 0 0" {
		t.Fatalf("configure off through the connection: %s", got)
	}
}

// startedLater says whether the caller's caller is the goroutine that starts
// a part once its old stop has ended, not the start itself.
func startedLater() bool {
	pcs := make([]uintptr, 32)
	n := runtime.Callers(2, pcs)
	frames := runtime.CallersFrames(pcs[:n])
	for {
		f, more := frames.Next()
		if strings.Contains(f.Function, "startPart.func") {
			return true
		}
		if !more {
			return false
		}
	}
}

// hungPart makes one part's stop hang until released, and counts its
// starts, how many run, and which starts came late.
type hungPart struct {
	release         chan struct{}
	starts, running atomic.Int32
	late            atomic.Int32
	twice           atomic.Bool
}

func (h *hungPart) started() {
	h.starts.Add(1)
	if startedLater() {
		h.late.Add(1)
	}
	if h.running.Add(1) > 1 {
		h.twice.Store(true)
	}
}

func (h *hungPart) stop() {
	<-h.release
	h.running.Add(-1)
}

func hangPart(s *notchSession, part string) *hungPart {
	h := &hungPart{release: make(chan struct{})}
	switch part {
	case "where":
		s.starts.where = func(*NotchWhere) func() { h.started(); return h.stop }
	case "around":
		s.starts.around = func(*NotchAround) func() { h.started(); return h.stop }
	case "look":
		s.starts.hands = func(*NotchLook) lookHands {
			h.started()
			return &hungHands{fakeHands: &fakeHands{}, h: h}
		}
	}
	return h
}

type hungHands struct {
	*fakeHands
	h *hungPart
}

func (x *hungHands) Stop() { x.h.stop() }

func sessionWaitFor(t *testing.T, what string, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatalf("waited in vain for %s", what)
		}
		time.Sleep(time.Millisecond)
	}
}

// A part whose old stop was still hanging when the notch came on again is
// started the moment that stop ends, if the notch is still on: the brain
// says on only once per connection. Never two at once, and not at all once
// the notch is off or the connection gone.
func TestNotchSessionAPartSkippedAtStartStartsWhenItsStopEnds(t *testing.T) {
	prev := notchStopWait
	notchStopWait = 30 * time.Millisecond
	t.Cleanup(func() { notchStopWait = prev })
	for _, part := range []string{"where", "around", "look"} {
		t.Run(part, func(t *testing.T) {
			sys := &fakeNotchSystem{t: t}
			s, _ := testNotchSession(t, sys)
			h := hangPart(s, part)
			s.SetOn(true)
			s.SetOn(false) // hangs past the wait
			s.SetOn(true)  // still stopping: skipped for now
			if n := h.starts.Load(); n != 1 {
				t.Fatalf("started %d times while still stopping", n)
			}
			close(h.release)
			sessionWaitFor(t, "the late start", func() bool { return h.starts.Load() == 2 })
			if h.late.Load() != 1 || h.twice.Load() {
				t.Fatalf("late %d, two at once %v", h.late.Load(), h.twice.Load())
			}
			if part == "look" && currentNotchLookHands() == nil {
				t.Fatal("the look got no hands when it started late")
			}
			// It is stopped again like any other.
			s.SetOn(false)
			if n := h.running.Load(); n != 0 {
				t.Fatalf("%d still running after off", n)
			}
			s.Close()
		})
	}
}

// The notch off, or the connection gone, before the old stop ends: nothing
// is started late.
func TestNotchSessionAPartSkippedAtStartStaysOffIfTheNotchWentOff(t *testing.T) {
	prev := notchStopWait
	notchStopWait = 30 * time.Millisecond
	t.Cleanup(func() { notchStopWait = prev })
	for _, end := range []string{"off", "close"} {
		t.Run(end, func(t *testing.T) {
			sys := &fakeNotchSystem{t: t}
			s, _ := testNotchSession(t, sys)
			h := hangPart(s, "where")
			s.SetOn(true)
			s.SetOn(false)
			s.SetOn(true)
			if end == "off" {
				s.SetOn(false)
			} else {
				s.Close()
			}
			close(h.release)
			sessionWaitFor(t, "the stop to end", func() bool { return h.running.Load() == 0 })
			time.Sleep(50 * time.Millisecond)
			if n := h.starts.Load(); n != 1 {
				t.Fatalf("started late with the notch %s: %d starts", end, n)
			}
			s.Close()
		})
	}
}

// An old stop that ends while a start waits for it: the part is started by
// that start itself, not later.
func TestNotchSessionAStopEndingDuringTheStartsWaitStartsAtOnce(t *testing.T) {
	prev := notchStopWait
	notchStopWait = 300 * time.Millisecond
	t.Cleanup(func() { notchStopWait = prev })
	for _, part := range []string{"where", "around", "look"} {
		t.Run(part, func(t *testing.T) {
			sys := &fakeNotchSystem{t: t}
			s, _ := testNotchSession(t, sys)
			h := hangPart(s, part)
			s.SetOn(true)
			s.SetOn(false) // waits 300 ms, then goes on
			time.AfterFunc(50*time.Millisecond, func() { close(h.release) })
			s.SetOn(true)
			if n, late := h.starts.Load(), h.late.Load(); n != 2 || late != 0 {
				t.Fatalf("starts %d, of them late %d", n, late)
			}
			s.Close()
		})
	}
}

// With no microphone given yet, a hold of the talk keys on this connection
// is answered "refused", not lost.
func TestNotchConnSessionAnswersATalkHoldWithNoMicRefused(t *testing.T) {
	prevSession := notchSessionNow.Load()
	t.Cleanup(func() { notchSessionNow.Store(prevSession) })
	got := make(chan string, 8)
	send := func(_ context.Context, evt SidecarEvent, _ []byte) error {
		if evt.EventType == notchTalkEvent {
			got <- fmt.Sprint(evt.Payload["phase"])
		}
		return nil
	}
	s := newNotchConnSession(context.Background(), send)
	defer s.Close()
	s.talk.key(notchKeyTalkStart)
	select {
	case phase := <-got:
		if phase != "refused" {
			t.Fatalf("a hold with no microphone was answered %q", phase)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("a hold with no microphone was not answered at all")
	}
	s.talk.key(notchKeyTalkEnd)
}

// A connection's session says everything through its one queue, in the
// order it was said, every event high, each body beside its event; once
// closed it says nothing more, forgets the talk and the call, and is no
// longer the session of the moment.
func TestNotchConnSessionSaysThroughOneQueueUntilClosed(t *testing.T) {
	prevSession := notchSessionNow.Load()
	t.Cleanup(func() { notchSessionNow.Store(prevSession) })
	var mu sync.Mutex
	var sent []string
	send := func(_ context.Context, evt SidecarEvent, body []byte) error {
		mu.Lock()
		defer mu.Unlock()
		mime := ""
		if inline, ok := evt.Binary.(BinaryDataInline); ok {
			mime = inline.MimeType
		}
		sent = append(sent, fmt.Sprintf("%s %s %s %d", evt.EventType, evt.Priority, mime, len(body)))
		return nil
	}
	s := newNotchConnSession(context.Background(), send)
	if notchSessionNow.Load() != s {
		t.Fatal("not the session of the moment")
	}
	s.SayPage(`{"a":1}`)
	s.says.where(map[string]any{"app": "x"}, []byte{1, 2})
	s.says.around(map[string]any{"call": true})
	s.says.look(map[string]any{"phase": "line"}, []byte{1})
	s.sayTalk("end", map[string]any{}, []byte{1, 2, 3})
	s.sayCall(map[string]any{"phase": "heard"}, nil)
	deadline := time.Now().Add(2 * time.Second)
	for {
		mu.Lock()
		n := len(sent)
		mu.Unlock()
		if n == 6 || time.Now().After(deadline) {
			break
		}
		time.Sleep(time.Millisecond)
	}
	want := "notch.message high  0 | notch.where high image/png 2 | notch.around high  0 | notch.look high application/x-notch-look 1 | notch.talk high audio/pcm 3 | notch.call high  0"
	mu.Lock()
	got := strings.Join(sent, " | ")
	mu.Unlock()
	if got != want {
		t.Fatalf("\n got %s\nwant %s", got, want)
	}
	s.UseCalls(&notchCallEars{Muted: func() bool { return false }})
	s.Close()
	s.Close() // twice is nothing
	if notchSessionNow.Load() != nil {
		t.Fatal("a closed session is still the one of the moment")
	}
	s.calls.mu.Lock()
	ears := s.calls.ears
	s.calls.mu.Unlock()
	if ears != nil {
		t.Fatal("the call kept its ears after the session closed")
	}
	s.talk.mu.Lock()
	talkSend := s.talk.send
	s.talk.mu.Unlock()
	if talkSend != nil {
		t.Fatal("the talk kept its sender after the session closed")
	}
	s.SayPage(`{"late":1}`)
	time.Sleep(20 * time.Millisecond)
	mu.Lock()
	defer mu.Unlock()
	if len(sent) != 6 {
		t.Fatalf("said after close: %v", sent)
	}
}

// Two stops that hang hold the switch for one wait, not one each.
func TestNotchSessionStopsThatHangShareOneWait(t *testing.T) {
	prev := notchStopWait
	notchStopWait = 150 * time.Millisecond
	t.Cleanup(func() { notchStopWait = prev })
	sys := &fakeNotchSystem{t: t}
	s, _ := testNotchSession(t, sys)
	where, around := hangPart(s, "where"), hangPart(s, "around")
	s.SetOn(true)
	began := time.Now()
	s.SetOn(false)
	if took := time.Since(began); took > 250*time.Millisecond {
		t.Fatalf("two hung stops held the switch %v", took)
	}
	began = time.Now()
	s.SetOn(true)
	if took := time.Since(began); took > 250*time.Millisecond {
		t.Fatalf("two parts still stopping held the start %v", took)
	}
	close(where.release)
	close(around.release)
	s.Close()
}

// No hands here yet (on the Mac: the Accessibility permission not given) is
// not kept for the life of the program: when the permission is given later,
// the next start makes the hands (R9-2).
func TestNotchLookHandsNoneIsAskedAgain(t *testing.T) {
	notchLookKeptMu.Lock()
	wasMade, wasKept, wasMake := notchLookKeptMade, notchLookKept, notchLookHandsMake
	notchLookKeptMade, notchLookKept = false, nil
	notchLookKeptMu.Unlock()
	t.Cleanup(func() {
		notchLookKeptMu.Lock()
		notchLookKeptMade, notchLookKept, notchLookHandsMake = wasMade, wasKept, wasMake
		notchLookKeptMu.Unlock()
	})
	given := false
	asked := 0
	made := &fakeHands{}
	notchLookHandsMake = func(*NotchLook) lookHands {
		asked++
		if !given {
			return nil
		}
		return made
	}
	if hands := notchLookHandsStart(newNotchLook()); hands != nil {
		t.Fatalf("hands without the permission: %v", hands)
	}
	given = true
	if hands := notchLookHandsStart(newNotchLook()); hands != lookHands(made) {
		t.Fatalf("the permission given later: the hands are still %v", hands)
	}
	// Hands that cannot stop, once made, are kept.
	if hands := notchLookHandsStart(newNotchLook()); hands != lookHands(made) || asked != 2 {
		t.Fatalf("made hands are not kept: %v, asked %d times", hands, asked)
	}
}
