//go:build darwin

package main

import (
	"testing"
	"time"
)

// The input thread, for real: started in a test program (which has no main
// thread that serves its queue, notch_look_darwin_test.go), it runs what is
// put on it, in order, on itself. No tap is made here: that needs a
// permission the runner does not have.
//
// Written on a machine that cannot build for macOS; first run by the macOS
// job in CI.
func TestNotchInputMacThreadRunsWorkOnItself(t *testing.T) {
	if notchInputHere() {
		t.Fatal("the test's own goroutine is taken for the input thread")
	}
	got := make(chan int, 10)
	here := make(chan bool, 10)
	for i := 0; i < 10; i++ {
		i := i
		notchInput.Do(func() {
			here <- notchInputHere()
			got <- i
		})
	}
	for i := 0; i < 10; i++ {
		select {
		case v := <-got:
			if v != i {
				t.Fatalf("work ran out of order: %d where %d was due", v, i)
			}
			if !<-here {
				t.Fatal("work ran off the input thread")
			}
		case <-time.After(5 * time.Second):
			t.Fatal("the input thread did not run what was put on it")
		}
	}
}

// Own, asked off the main thread with a main thread that never answers (as
// here), comes back after its moment, says "not the notch's", and says the
// main thread did not answer. Before step 7 it waited for good.
func TestNotchLookMacOwnWaitsForTheMainThreadAMomentAtMost(t *testing.T) {
	done := make(chan [2]bool, 1)
	notchInput.Do(func() {
		own, ok := macOwnAtWithin(lookPoint{10, 10}, lookMacOwnWithin)
		done <- [2]bool{own, ok}
	})
	select {
	case r := <-done:
		if r[0] || r[1] {
			t.Fatalf("own %v, answered %v, from a main thread that never runs", r[0], r[1])
		}
	case <-time.After(2 * time.Second):
		t.Fatal("Own waits for the main thread without a limit: the input thread, and every click, would wait with it")
	}
	// Unanswered, a press is taken to be on the notch and a click not.
	m := &lookMac{look: newNotchLook()}
	both := make(chan [2]bool, 1)
	notchInput.Do(func() { both <- [2]bool{m.OwnPress(lookPoint{10, 10}), m.Own(lookPoint{10, 10})} })
	select {
	case r := <-both:
		if !r[0] || r[1] {
			t.Fatalf("unanswered: a press taken as own %v, a click as own %v", r[0], r[1])
		}
	case <-time.After(2 * time.Second):
		t.Fatal("Own waited without a limit")
	}
}
