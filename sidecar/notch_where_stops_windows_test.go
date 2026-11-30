//go:build windows

package main

import (
	"runtime"
	"sort"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

// This file runs after notch_where_icon_windows_test.go on purpose: once the
// real where has read a window in this process, the icon thread is found
// with no COM window of its own, and TestWhereIconThreadAnswersItsWindow
// fails (seen on a Windows 11 desktop on 30 November 2026, with the where
// started and never stopped as on notch/main, so not something the stops do).

// threadGone says whether a thread of this process has ended, waiting up to
// two seconds for it: a goroutine that ends locked to its thread takes the
// thread with it, a moment later.
func threadGone(tid uint32) bool {
	h, err := windows.OpenThread(windows.SYNCHRONIZE, false, tid)
	if err != nil {
		return true // no such thread any more
	}
	defer windows.CloseHandle(h)
	ev, _ := windows.WaitForSingleObject(h, 2000)
	return ev == windows.WAIT_OBJECT_0
}

// On the real system: the notch switched on starts the where hook, the
// around poll and the look's watch and ink, each on a thread of its own;
// switched off, every one of those threads has ended, not only gone quiet.
// Three times over, so that off and on again works and nothing piles up.
func TestNotchSessionWindowsThreadsEndWhenOff(t *testing.T) {
	if len(notchThreadsNow()) != 0 {
		t.Fatalf("notch threads before the test: %v", notchThreadsNow())
	}
	s := newNotchSession(platformNotchStarts(), notchSessionSays{
		look:   func(map[string]any, []byte) {},
		around: func(map[string]any) {},
		where:  func(map[string]any, []byte) {},
	})
	s.where = &NotchWhere{icons: map[string][]byte{}}
	s.around = &NotchAround{}
	s.look = newNotchLook()
	s.lookAway = func(string, string) string { return "" }
	s.watchOff = func() {}
	prev := currentNotchLookHands()
	t.Cleanup(func() { setNotchLookHands(prev) })

	var base int
	for round := 0; round < 3; round++ {
		s.SetOn(true)
		// Each thread notes itself as it starts; the around poll is the last.
		var up map[uint32]string
		deadline := time.Now().Add(5 * time.Second)
		for {
			up = notchThreadsNow()
			if len(up) == 4 || time.Now().After(deadline) {
				break
			}
			time.Sleep(10 * time.Millisecond)
		}
		var names []string
		for _, what := range up {
			names = append(names, what)
		}
		sort.Strings(names)
		if got := strings.Join(names, ","); got != "around,look ink,look watch,where" {
			t.Fatalf("round %d: threads up: %q", round, got)
		}
		if currentNotchLookHands() == nil {
			t.Fatalf("round %d: the look has no hands", round)
		}
		s.SetOn(false)
		if left := notchThreadsNow(); len(left) != 0 {
			t.Fatalf("round %d: threads still noted after off: %v", round, left)
		}
		for tid, what := range up {
			if !threadGone(tid) {
				t.Errorf("round %d: the %s thread (%d) is still alive after off", round, what, tid)
			}
		}
		if currentNotchLookHands() != nil {
			t.Fatalf("round %d: stopped hands are still the look's", round)
		}
		if round == 0 {
			// The look's reader and the icon thread are made once, on the first round.
			time.Sleep(100 * time.Millisecond)
			base = runtime.NumGoroutine()
		}
	}
	s.Close()
	deadline := time.Now().Add(2 * time.Second)
	for runtime.NumGoroutine() > base && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if n := runtime.NumGoroutine(); n > base {
		buf := make([]byte, 1<<20)
		t.Fatalf("%d goroutines after three rounds, %d after the first:\n%s", n, base, buf[:runtime.Stack(buf, true)])
	}
}

// Hands stopped under a job that still holds them do nothing and wait for
// nothing: a hand sent somewhere comes back at once.
func TestNotchLookWindowsStoppedHandsDoNothing(t *testing.T) {
	hands := platformNotchLookHands(newNotchLook())
	if hands == nil {
		t.Skip("no look here")
	}
	stopper := hands.(lookStopper)
	stopper.Stop()
	stopper.Stop() // twice is nothing
	began := time.Now()
	if took := hands.HandTo(0, lookPoint{100, 100}, false); took != 0 {
		t.Fatalf("a stopped hand went somewhere: %v", took)
	}
	for i := 0; i < 2000; i++ {
		hands.InkLine(lookPoint{i, i}, lookPoint{i + 1, i + 1})
	}
	hands.Watch()
	hands.PointEnd()
	if gone := time.Since(began); gone > 100*time.Millisecond {
		t.Fatalf("stopped hands kept the caller %v", gone)
	}
}
