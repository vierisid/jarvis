package main

import (
	"sync/atomic"
	"testing"
	"time"
)

// Own is asked without the look's lock (notch_look_main_test.go has why), so
// what may change while it is asked is pinned here.

// A press begun under one pair of hands is not taken by the next: when the
// look is let go and given other hands while Own is asked, the press is the
// app's and no line is begun.
func TestNotchLookAPressIsTheAppsWhenTheHandsChangeWhileOwnIsAsked(t *testing.T) {
	look := newNotchLook()
	hands := &ownGateHands{fakeHands: &fakeHands{}, asked: make(chan struct{}), answer: make(chan bool)}
	look.Use(hands, nil, func(map[string]any, []byte) {})
	look.Keys(true)
	kept := make(chan bool, 1)
	go func() { kept <- look.Down(900, 900) }()
	<-hands.asked
	look.Forget()
	look.Use(&fakeHands{}, nil, func(map[string]any, []byte) {})
	look.Keys(true)
	hands.answer <- false
	select {
	case k := <-kept:
		if k {
			t.Fatal("a press begun under the hands that were let go was kept")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("the press stood still after Own answered")
	}
	look.mu.Lock()
	busy := look.pen.Busy()
	look.mu.Unlock()
	if busy {
		t.Fatal("a line was begun under the new hands by a press from before them")
	}
}

// pressHands answers a press and a click differently, as the Mac's do when
// the main thread does not answer: a press is Jarvis's own, a click is not.
type pressHands struct {
	*fakeHands
	presses, clicks atomic.Int32
}

func (h *pressHands) Own(at lookPoint) bool      { h.clicks.Add(1); return false }
func (h *pressHands) OwnPress(at lookPoint) bool { h.presses.Add(1); return true }

// What an unanswered question about the place is taken as: for a press,
// Jarvis's own window, so the press goes on as without the look and begins no
// line; for a click that is waited for, not, so the click counts.
func TestNotchLookAnUnansweredOwnIsOwnForAPressAndNotForAClick(t *testing.T) {
	for _, c := range []struct{ own, answered, press, want bool }{
		{true, true, true, true}, {false, true, true, false},
		{true, true, false, true}, {false, true, false, false},
		{false, false, true, true}, {true, false, true, true},
		{false, false, false, false}, {true, false, false, false},
	} {
		if got := lookOwnAnswer(c.own, c.answered, c.press); got != c.want {
			t.Errorf("own %v answered %v press %v: %v", c.own, c.answered, c.press, got)
		}
	}
	// A press asks as a press.
	look := newNotchLook()
	hands := &pressHands{fakeHands: &fakeHands{}}
	look.Use(hands, nil, func(map[string]any, []byte) {})
	look.Keys(true)
	if look.Down(10, 10) {
		t.Fatal("a press was asked as a click: it was kept for a line")
	}
	if hands.presses.Load() != 1 || hands.clicks.Load() != 0 {
		t.Fatalf("asked %d times as a press and %d as a click", hands.presses.Load(), hands.clicks.Load())
	}
	// A waited click asks as a click, and counts.
	look = newNotchLook()
	hands = &pressHands{fakeHands: &fakeHands{}}
	look.Use(hands, nil, func(map[string]any, []byte) {})
	got := make(chan lookClick, 1)
	go func() {
		c, _ := look.PointWait(lookRect{100, 100, 40, 20}, "here", 5*time.Second)
		got <- c
	}()
	for !look.Wants() {
		time.Sleep(time.Millisecond)
	}
	look.Clicked(110, 110)
	if c := <-got; !c.Clicked {
		t.Fatalf("the waited click did not count: %+v", c)
	}
	if hands.clicks.Load() != 1 || hands.presses.Load() != 0 {
		t.Fatalf("a click asked %d times as a click and %d as a press", hands.clicks.Load(), hands.presses.Load())
	}
}

type ownCountHands struct {
	*fakeHands
	asked atomic.Int32
}

func (h *ownCountHands) Own(at lookPoint) bool { h.asked.Add(1); return false }

// Own is asked of a press only while the talk pair is down and no line is
// under way: it can wait on a Mac, and the press waits with it.
func TestNotchLookOwnIsAskedOfAPressOnlyWhileThePairIsDown(t *testing.T) {
	hands := &ownCountHands{fakeHands: &fakeHands{}}
	look := newNotchLook()
	look.Use(hands, nil, func(map[string]any, []byte) {})
	look.Down(10, 10)
	look.Up(10, 10)
	if n := hands.asked.Load(); n != 0 {
		t.Fatalf("asked %d times with no key down", n)
	}
	look.Keys(true)
	if !look.Down(10, 10) {
		t.Fatal("the press that begins a line was not kept")
	}
	// The line is under way: a press now is not asked about.
	look.Down(20, 20)
	if n := hands.asked.Load(); n != 1 {
		t.Fatalf("asked %d times; once, for the press that began the line", n)
	}
}
