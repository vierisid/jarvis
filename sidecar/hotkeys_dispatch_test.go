package main

import (
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// The guarantee #587 asks for: after stop() returns, no callback invocation can
// begin.
//
// This is the pure half of the fix, so it runs on every platform with no
// display and no X server -- which matters, because the cgo halves it protects
// can only be exercised on their own OS.

func TestHotkeyDispatchFiresARegisteredCallback(t *testing.T) {
	var d hotkeyDispatch
	fired := make(chan struct{}, 1)
	id := d.register(func() { fired <- struct{}{} })

	d.dispatch(id)
	select {
	case <-fired:
	case <-time.After(5 * time.Second):
		t.Fatal("a registered hotkey never fired")
	}
}

// The defect itself: a dispatch that starts after invalidate must not call fn.
func TestHotkeyDispatchDoesNotFireAfterInvalidate(t *testing.T) {
	var d hotkeyDispatch
	var mu sync.Mutex
	calls := 0
	id := d.register(func() {
		mu.Lock()
		calls++
		mu.Unlock()
	})

	if inFlight := d.invalidate(id); inFlight != 0 {
		t.Errorf("invalidate reported %d dispatches in flight, want 0", inFlight)
	}

	// Every one of these is a press arriving after stop() returned, which is
	// precisely the window `go fn()` left open.
	for i := 0; i < 50; i++ {
		d.dispatch(id)
	}
	// The goroutines are asynchronous, so give them real time to misbehave
	// rather than declaring victory before they have run. A sleep is honest
	// here: there is nothing to synchronise on, because the correct behaviour
	// is that nothing happens.
	time.Sleep(200 * time.Millisecond)

	mu.Lock()
	defer mu.Unlock()
	if calls != 0 {
		t.Errorf("the callback ran %d time(s) after invalidate; stop() promised the hotkey was gone", calls)
	}
}

// THE guarantee: after invalidate returns, no dispatch can be claimed, so any
// callback that runs after it returned was claimed before it and is in the
// count it reported.
//
// An earlier version of this test asserted something stronger -- that fn's
// first instruction never runs after invalidate returns -- and failed 1 round
// in 2000 on Windows CI (runs 50041331572, 50289217393). That ordering cannot
// be had without waiting: claim() unlocks before fn is called, so a goroutine
// can claim, lose its CPU, and run fn's first line after invalidate returned.
// invalidate counts that claim, which is exactly what the backends log. The
// interleaving is forced deterministically in
// TestHotkeyDispatchClaimedBeforeInvalidateIsCountedAndRuns below; this stress
// test checks the real guarantee under whatever interleavings the scheduler
// produces.
//
// With the entry deleted under the same mutex claim takes, this cannot fail by
// construction; it is a guard against a regression to an unlocked flag, and the
// seam tests are the ones that pin the interleavings. So 200 rounds, not 2000.
func TestHotkeyDispatchNoCallbackBeginsAfterInvalidateReturns(t *testing.T) {
	const rounds = 200
	var uncounted atomic.Int64

	// Each round gets its own dispatcher and its own state, so a straggler from
	// round i is still measured against round i's invalidation.
	for i := 0; i < rounds; i++ {
		var d hotkeyDispatch
		invalidated := new(atomic.Bool)
		reported := new(atomic.Int64)
		id := d.register(func() {
			// Running after invalidate returned is allowed only for a claim
			// that invalidate saw. One it did not count would mean a claim
			// succeeded after the registration was gone: the #587 defect.
			if invalidated.Load() && reported.Load() == 0 {
				uncounted.Add(1)
			}
		})

		d.dispatch(id)
		n := d.invalidate(id)
		// reported is published before invalidated, so a callback that sees
		// invalidated also sees the count.
		reported.Store(int64(n))
		invalidated.Store(true)
	}

	// Let every goroutine spawned above get its turn. A correct implementation
	// has nothing to report here whatever the timing.
	time.Sleep(200 * time.Millisecond)

	if n := uncounted.Load(); n != 0 {
		t.Errorf("a callback ran after invalidate() returned without being counted as in flight in %d of %d rounds; a claim succeeded after the hotkey was gone, which is the #587 defect", n, rounds)
	}
}

// A press whose goroutine has not claimed yet when invalidate runs must never
// reach fn. Forced, not hoped for: the dispatch is parked before its claim.
func TestHotkeyDispatchUnclaimedAtInvalidateNeverRuns(t *testing.T) {
	var d hotkeyDispatch
	parked := make(chan struct{})
	resume := make(chan struct{})
	result := make(chan bool, 1)
	d.beforeClaim = func() {
		close(parked)
		<-resume
	}
	d.afterClaim = func(claimed bool) { result <- claimed }
	var ran atomic.Bool
	id := d.register(func() { ran.Store(true) })

	d.dispatch(id)
	<-parked
	if n := d.invalidate(id); n != 0 {
		t.Errorf("invalidate counted %d in flight for a dispatch that had not claimed, want 0", n)
	}
	close(resume)
	select {
	case claimed := <-result:
		if claimed {
			t.Fatal("a dispatch claimed after invalidate returned; the registration was supposed to be gone")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the parked dispatch never reached its claim")
	}
	// afterClaim(false) is followed only by a return, so fn cannot run now.
	if ran.Load() {
		t.Fatal("a dispatch that had not claimed when invalidate returned still ran its callback")
	}
}

// The case the old stress test misread as a defect: a dispatch that claimed
// before invalidate may start fn after invalidate returned. That is allowed,
// and invalidate must have counted it.
func TestHotkeyDispatchClaimedBeforeInvalidateIsCountedAndRuns(t *testing.T) {
	var d hotkeyDispatch
	parked := make(chan struct{})
	resume := make(chan struct{})
	d.afterClaim = func(claimed bool) {
		if !claimed {
			t.Error("a dispatch on a live registration was refused")
		}
		close(parked)
		<-resume
	}
	ran := make(chan struct{})
	id := d.register(func() { close(ran) })

	d.dispatch(id)
	<-parked
	if n := d.invalidate(id); n != 1 {
		t.Errorf("invalidate counted %d in flight with one dispatch claimed and parked before fn, want 1", n)
	}
	close(resume)
	select {
	case <-ran:
	case <-time.After(5 * time.Second):
		t.Fatal("a dispatch claimed before invalidate never ran; a claimed callback runs to completion")
	}
}

// The race the mutex discipline exists for: claim() and invalidate() must not
// both succeed, whatever the interleaving. A bare atomic flag checked before
// calling fn would pass the test above and still lose this one.
func TestHotkeyDispatchClaimAndInvalidateAreMutuallyExclusive(t *testing.T) {
	for attempt := 0; attempt < 500; attempt++ {
		var d hotkeyDispatch
		id := d.register(func() {})

		var start sync.WaitGroup
		start.Add(1)
		var done sync.WaitGroup
		done.Add(2)

		var claimed bool
		var inFlight int

		go func() {
			defer done.Done()
			start.Wait()
			_, release, ok := d.claim(id)
			claimed = ok
			if ok {
				release()
			}
		}()
		go func() {
			defer done.Done()
			start.Wait()
			inFlight = d.invalidate(id)
		}()

		start.Done()
		done.Wait()

		// Either the claim won (and the invalidation may or may not have seen
		// it still in flight) or the invalidation won and the claim was
		// refused. What must never happen is a refused claim that the
		// invalidation nonetheless counted as in flight, or a successful claim
		// on an entry that was already gone from the map.
		if !claimed && inFlight != 0 {
			t.Fatalf("attempt %d: claim was refused but invalidate counted %d in flight", attempt, inFlight)
		}
	}
}

// invalidate has to report a callback that is genuinely mid-flight, because
// that is the one thing stop() cannot prevent and therefore the one thing it
// has to be able to say out loud.
func TestHotkeyDispatchReportsAnInFlightCallback(t *testing.T) {
	var d hotkeyDispatch
	entered := make(chan struct{})
	finish := make(chan struct{})
	id := d.register(func() {
		close(entered)
		<-finish
	})

	d.dispatch(id)
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("the callback never started")
	}

	// stop() must NOT block here. If invalidate waited for the in-flight
	// callback, this call would deadlock against `finish` -- which is the
	// deadlock the wait-based fix was rejected for.
	returned := make(chan int, 1)
	go func() { returned <- d.invalidate(id) }()
	select {
	case n := <-returned:
		if n != 1 {
			t.Errorf("invalidate reported %d in flight, want 1", n)
		}
	case <-time.After(5 * time.Second):
		close(finish)
		t.Fatal("invalidate blocked on an in-flight callback; stop() must not wait, or a callback that re-enters the hotkey API deadlocks")
	}
	close(finish)
}

// A callback that calls stop() on its own hotkey is the deadlock that ruled out
// waiting, so it gets a test rather than a promise in a comment.
func TestHotkeyDispatchCallbackMayStopItsOwnHotkey(t *testing.T) {
	var d hotkeyDispatch
	done := make(chan int, 1)
	var id uint64
	id = d.register(func() {
		// Re-entering the API from inside the callback. With a WaitGroup-based
		// stop() this is a guaranteed self-deadlock.
		done <- d.invalidate(id)
	})

	d.dispatch(id)
	select {
	case n := <-done:
		// It counts ITSELF, which is correct and is why the count is
		// diagnostics rather than something to wait on.
		if n != 1 {
			t.Errorf("a callback stopping its own hotkey saw %d in flight, want 1 (itself)", n)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("a callback that stopped its own hotkey deadlocked")
	}
}

func TestHotkeyDispatchInvalidateIsIdempotentAndIdsAreNotReused(t *testing.T) {
	var d hotkeyDispatch
	first := d.register(func() {})
	if n := d.invalidate(first); n != 0 {
		t.Errorf("first invalidate reported %d, want 0", n)
	}
	if n := d.invalidate(first); n != 0 {
		t.Errorf("second invalidate reported %d, want 0 (every backend's stop() wraps this in a sync.Once, but the registry must not depend on that -- the self-exit paths invalidate the same id independently)", n)
	}

	second := d.register(func() {})
	if second == first {
		t.Fatalf("id %d was reused; a late C callback holding a stale id would fire a different hotkey's callback", second)
	}

	// A claim on an unknown id is refused rather than panicking on a nil entry:
	// the C side can fire an id whose Go registration is already gone.
	if _, _, ok := d.claim(first); ok {
		t.Error("claim succeeded for an invalidated id")
	}
	if _, _, ok := d.claim(999999); ok {
		t.Error("claim succeeded for an id that was never registered")
	}
	// And firing one must not panic.
	d.dispatch(first)
	d.dispatch(999999)
	time.Sleep(50 * time.Millisecond)
}

// release() must be safe to call once per claim and must not go negative if a
// backend ever double-releases, because an inFlight that drifts below zero
// would make the diagnostic lie in the other direction.
func TestHotkeyDispatchReleaseIsIdempotentPerClaim(t *testing.T) {
	var d hotkeyDispatch
	id := d.register(func() {})

	_, release, ok := d.claim(id)
	if !ok {
		t.Fatal("claim on a fresh registration was refused")
	}
	release()
	release() // a double release must be absorbed, not counted twice

	if n := d.invalidate(id); n != 0 {
		t.Errorf("invalidate reported %d in flight after the claim was released, want 0", n)
	}
}
