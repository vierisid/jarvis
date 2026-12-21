package main

import (
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// The pairs are read from the keyboard's own state, with the Accessibility
// permission as without it (notchKeysPollRun); a tap behind another app's
// slow filter, or one that delivers nothing at all, changes nothing.

// stateKeyboard is the keyboard's own state as the system would answer it.
type stateKeyboard struct {
	mu    sync.Mutex
	mods  notchMods
	downs uint32
	esc   bool
}

func (k *stateKeyboard) read() notchKeyLook {
	k.mu.Lock()
	defer k.mu.Unlock()
	return notchKeyLook{Mods: k.mods, Downs: k.downs, Esc: k.esc}
}

func (k *stateKeyboard) set(m notchMods) { k.mu.Lock(); k.mods = m; k.mu.Unlock() }
func (k *stateKeyboard) key()            { k.mu.Lock(); k.downs++; k.mu.Unlock() }

// stateSaid collects what the keys said.
type stateSaid struct {
	mu   sync.Mutex
	said []notchKeyAction
}

func (s *stateSaid) say(a notchKeyAction) { s.mu.Lock(); s.said = append(s.said, a); s.mu.Unlock() }
func (s *stateSaid) count(a notchKeyAction) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := 0
	for _, x := range s.said {
		if x == a {
			n++
		}
	}
	return n
}
func (s *stateSaid) waitFor(t *testing.T, a notchKeyAction, n int) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for s.count(a) < n {
		if time.Now().After(deadline) {
			s.mu.Lock()
			t.Fatalf("said %v, want %d of %v", s.said, n, a)
		}
		time.Sleep(2 * time.Millisecond)
	}
}

// startStatePoll runs the looking with Esc left to a tap, as on a Mac with
// the permission.
func startStatePoll(t *testing.T) (*notchKeyboard, *stateKeyboard, *stateSaid) {
	t.Helper()
	escByTap := &atomic.Bool{}
	escByTap.Store(true)
	return startStatePollWith(t, notchKeysPollTiming{held: time.Millisecond, idle: time.Millisecond}, escByTap)
}

func startStatePollWith(t *testing.T, timing notchKeysPollTiming, escByTap *atomic.Bool) (*notchKeyboard, *stateKeyboard, *stateSaid) {
	t.Helper()
	said := &stateSaid{}
	kb := newNotchKeyboard(notchTestPairs, said.say, nil)
	kb.rejects.out = func(string) {}
	hw := &stateKeyboard{}
	quit := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		notchKeysPollRun(kb, hw.read, timing, escByTap, quit)
	}()
	t.Cleanup(func() {
		close(quit)
		<-done
		kb.close()
	})
	// The first look says nothing: let it be taken with nothing down.
	time.Sleep(10 * time.Millisecond)
	return kb, hw, said
}

func stateTalk() notchMods { return notchTestPairs.Talk[0] | notchTestPairs.Talk[1] }

// No tap delivers anything (it is behind a filter that holds events for
// seconds): each hold of the pair in the keyboard's state is one talk.
func TestNotchKeysStateEachHoldIsOneTalkWithNoTap(t *testing.T) {
	_, hw, said := startStatePoll(t)
	for i := 1; i <= 3; i++ {
		hw.set(notchTestPairs.Talk[0])
		time.Sleep(5 * time.Millisecond)
		hw.set(stateTalk())
		said.waitFor(t, notchKeyTalkStart, i)
		time.Sleep(50 * time.Millisecond)
		if n := said.count(notchKeyTalkStart); n != i {
			t.Fatalf("hold %d started %d talks in all", i, n)
		}
		hw.set(0)
		said.waitFor(t, notchKeyTalkEnd, i)
		time.Sleep(10 * time.Millisecond)
	}
	if n := said.count(notchKeyTalkCancel); n != 0 {
		t.Fatalf("%d cancels", n)
	}
}

// A tap that also delivers the pair (late, or on time) feeds nothing: one
// source, so no second start and no cancel.
func TestNotchKeysStateATapDeliveringThePairStartsNothingMore(t *testing.T) {
	kb, hw, said := startStatePoll(t)
	hw.set(stateTalk())
	said.waitFor(t, notchKeyTalkStart, 1)
	kb.fromTap(notchTapModifiers, 0, nil)
	kb.fromTap(notchTapModifiers, stateTalk(), nil)
	kb.fromTap(notchTapOther, stateTalk(), nil)
	kb.fromTap(notchTapPosted, 0, nil)
	// The system switched the Esc tap off for a while: talking goes on.
	kb.fromTap(notchTapOff, 0, func() (bool, bool) { return false, true })
	time.Sleep(200 * time.Millisecond)
	if said.count(notchKeyTalkStart) != 1 || said.count(notchKeyTalkEnd) != 0 || said.count(notchKeyTalkCancel) != 0 {
		t.Fatalf("the tap's events changed the talking: %v", said.said)
	}
	hw.set(0)
	said.waitFor(t, notchKeyTalkEnd, 1)
	// A late tap replaying the press after it is over starts nothing.
	kb.fromTap(notchTapModifiers, stateTalk(), nil)
	time.Sleep(200 * time.Millisecond)
	if n := said.count(notchKeyTalkStart); n != 1 {
		t.Fatalf("a replayed press started talking: %d starts", n)
	}
}

// A program pressing the pair reaches the keys only through a tap (an
// ordinary program cannot change the keyboard's own state), and a tap feeds
// no modifiers: no talk.
func TestNotchKeysStateAPostedPairNeverTalks(t *testing.T) {
	kb, _, said := startStatePoll(t)
	for i := 0; i < 3; i++ {
		kb.fromTap(notchTapPosted, stateTalk(), nil)
		kb.fromTap(notchTapModifiers, stateTalk(), nil)
	}
	time.Sleep(300 * time.Millisecond)
	if n := said.count(notchKeyTalkStart); n != 0 {
		t.Fatalf("a posted pair started talking %d times", n)
	}
	kb.mu.Lock()
	mods := kb.engine.mods
	kb.mu.Unlock()
	if mods != 0 {
		t.Fatalf("a posted pair reached the keys: %v", mods)
	}
}

// Another key during the hold: before it is talking, nothing starts; while
// talking, it is cancelled. As with the tap.
func TestNotchKeysStateAnotherKeyDuringTheHold(t *testing.T) {
	_, hw, said := startStatePoll(t)
	hw.set(stateTalk())
	time.Sleep(20 * time.Millisecond)
	hw.key()
	time.Sleep(300 * time.Millisecond)
	if n := said.count(notchKeyTalkStart); n != 0 {
		t.Fatalf("a shortcut with the pair started talking (%d)", n)
	}
	hw.set(0)
	time.Sleep(20 * time.Millisecond)

	hw.set(stateTalk())
	said.waitFor(t, notchKeyTalkStart, 1)
	hw.key()
	said.waitFor(t, notchKeyTalkCancel, 1)
	hw.set(0)
	time.Sleep(20 * time.Millisecond)
	if n := said.count(notchKeyTalkEnd); n != 0 {
		t.Fatalf("a cancelled talk also ended (%d)", n)
	}
}

// With Esc the tap's, Esc is never told from the keyboard's state: alone it
// is nothing, and with a modifier held it is another key, as from the tap.
func TestNotchKeysStateLeavesEscToTheTap(t *testing.T) {
	p := notchKeyPoll{escByTap: true}
	p.step(notchKeyLook{})
	if got := p.step(notchKeyLook{Esc: true, Downs: 1}); len(got) != 0 {
		t.Fatalf("Esc alone was told: %v", got)
	}
	p.step(notchKeyLook{Downs: 1})
	got := p.step(notchKeyLook{Mods: notchModCtrl, Downs: 1})
	got = append(got, p.step(notchKeyLook{Mods: notchModCtrl, Esc: true, Downs: 2})...)
	if len(got) != 2 || got[1].Kind != notchKeyOther {
		t.Fatalf("Esc with Ctrl held: %v", got)
	}
}

// The Esc tap refused (Accessibility listed and not honoured): Esc is read
// from the keyboard's state from then on, as without the permission.
func TestNotchKeysStateReadsEscOnceTheEscTapIsRefused(t *testing.T) {
	escByTap := &atomic.Bool{}
	escByTap.Store(true)
	kb, hw, said := startStatePollWith(t, notchKeysPollTiming{held: time.Millisecond, idle: time.Millisecond}, escByTap)
	kb.wantEsc(true)
	setEsc := func(down bool) { hw.mu.Lock(); hw.esc = down; hw.mu.Unlock() }
	setEsc(true)
	time.Sleep(30 * time.Millisecond)
	setEsc(false)
	time.Sleep(30 * time.Millisecond)
	if n := said.count(notchKeyEsc); n != 0 {
		t.Fatalf("Esc was read from the state while it is the tap's (%d)", n)
	}
	escByTap.Store(false)
	time.Sleep(20 * time.Millisecond)
	setEsc(true)
	said.waitFor(t, notchKeyEsc, 1)
	setEsc(false)
}

// The looks are slow while nothing is down and quick while a modifier is.
func TestNotchKeysPollIsSlowWhileNothingIsDown(t *testing.T) {
	timing := notchKeysPollTiming{held: 8 * time.Millisecond, idle: 40 * time.Millisecond}
	var p notchKeyPoll
	if p.next(timing) != timing.idle {
		t.Fatal("before any look: not the slow interval")
	}
	p.step(notchKeyLook{})
	if p.next(timing) != timing.idle {
		t.Fatal("nothing down: not the slow interval")
	}
	p.step(notchKeyLook{Mods: notchModCtrl})
	if p.next(timing) != timing.held {
		t.Fatal("a modifier down: not the quick interval")
	}
	p.step(notchKeyLook{})
	if p.next(timing) != timing.idle {
		t.Fatal("all up again: not the slow interval")
	}

	// And the loop keeps to it.
	var reads atomic.Int64
	hw := &stateKeyboard{}
	kb := newNotchKeyboard(notchTestPairs, nil, nil)
	kb.rejects.out = func(string) {}
	quit := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		notchKeysPollRun(kb, func() notchKeyLook { reads.Add(1); return hw.read() },
			notchKeysPollTiming{held: 2 * time.Millisecond, idle: 50 * time.Millisecond}, nil, quit)
	}()
	defer func() { close(quit); <-done; kb.close() }()
	time.Sleep(500 * time.Millisecond)
	idle := reads.Swap(0)
	if idle < 5 || idle > 14 {
		t.Fatalf("%d looks in 500 ms with nothing down, want about 10", idle)
	}
	hw.set(notchModCtrl)
	time.Sleep(100 * time.Millisecond) // the first quick look comes after one slow one
	reads.Store(0)
	time.Sleep(300 * time.Millisecond)
	held := reads.Load()
	hw.set(0)
	if held < 40 {
		t.Fatalf("%d looks in 300 ms with a modifier down, want about 150", held)
	}
}
