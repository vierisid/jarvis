package main

import (
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// fakeInputThread stands in for the Mac's input thread: a goroutine that
// drains the list each time it is woken. It can be stopped in the middle of a
// job (stall) to stand for a tap that waits.
type fakeInputThread struct {
	q     *notchInputQueue
	wakes chan struct{}
	id    atomic.Uint64
	ran   atomic.Int32
}

func newFakeInputThread() *fakeInputThread {
	f := &fakeInputThread{wakes: make(chan struct{}, 1024)}
	f.q = &notchInputQueue{wake: func() { f.wakes <- struct{}{} }}
	started := make(chan struct{})
	go func() {
		f.id.Store(goroutineID())
		close(started)
		for range f.wakes {
			f.ran.Add(1)
			f.q.Drain()
		}
	}()
	<-started
	return f
}

func (f *fakeInputThread) here() bool { return goroutineID() == f.id.Load() }

// settled waits until everything put on the list so far has run.
func (f *fakeInputThread) settled(t *testing.T) {
	t.Helper()
	done := make(chan struct{})
	f.q.Do(func() { close(done) })
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("the input thread did not get round to its list")
	}
}

func TestNotchInputRunsWorkInOrderOnItsThread(t *testing.T) {
	f := newFakeInputThread()
	var mu sync.Mutex
	var got []int
	for i := 0; i < 100; i++ {
		i := i
		f.q.Do(func() {
			if !f.here() {
				t.Error("work ran off the input thread")
			}
			mu.Lock()
			got = append(got, i)
			mu.Unlock()
		})
	}
	f.settled(t)
	for i, v := range got {
		if v != i {
			t.Fatalf("work ran out of order: %v", got)
		}
	}
	if len(got) != 100 {
		t.Fatalf("ran %d of 100", len(got))
	}
}

// One wake for any number of jobs put down before the thread gets round to
// them, and a job put down while the list runs gets a wake of its own.
func TestNotchInputWakesOnceForWorkWaitingAndAgainForWorkPutDownMeanwhile(t *testing.T) {
	var wakes atomic.Int32
	q := &notchInputQueue{wake: func() { wakes.Add(1) }}
	for i := 0; i < 10; i++ {
		q.Do(func() {})
	}
	if wakes.Load() != 1 {
		t.Fatalf("%d wakes for ten jobs waiting", wakes.Load())
	}
	ran := 0
	q.Do(func() {
		ran++
		q.Do(func() { ran++ })
	})
	q.Drain()
	if wakes.Load() != 2 {
		t.Fatalf("a job put down while the list ran woke nobody: %d wakes", wakes.Load())
	}
	q.Drain()
	if ran != 2 {
		t.Fatalf("ran %d", ran)
	}
}

// Work put down before the thread runs is not lost with the wake: the thread
// drains once as it starts.
func TestNotchInputWorkPutDownBeforeTheThreadRunsIsDoneWhenItStarts(t *testing.T) {
	q := &notchInputQueue{wake: func() {}} // the wake is lost
	done := false
	q.Do(func() { done = true })
	q.Drain() // what the thread does first
	if !done {
		t.Fatal("work put down before the thread ran was lost")
	}
	// And the next job wakes it again.
	var woke bool
	q.wake = func() { woke = true }
	q.Do(func() {})
	if !woke {
		t.Fatal("after the first drain a job woke nobody")
	}
}

func TestNotchInputAFailedJobLeavesTheThreadAndTheRestOfTheList(t *testing.T) {
	q := &notchInputQueue{}
	after := false
	q.Do(func() { panic("a tap that went wrong") })
	q.Do(func() { after = true })
	q.Drain()
	if !after {
		t.Fatal("a job after one that failed did not run")
	}
}

// Putting work down never waits for the thread, even while the thread waits
// inside a tap.
func TestNotchInputAskingNeverWaitsForTheThread(t *testing.T) {
	f := newFakeInputThread()
	stuck := make(chan struct{})
	f.q.Do(func() { <-stuck })
	settles := 0
	s := newNotchInputSettle(f.q, func() { settles++ })
	done := make(chan struct{})
	go func() {
		for i := 0; i < 1000; i++ {
			f.q.Do(func() {})
			s.Ask()
		}
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("putting work down waited for a thread that stands still")
	}
	close(stuck)
	f.settled(t)
	if settles != 1 {
		t.Fatalf("a thousand asks while one look waited made %d looks", settles)
	}
}

// The tap as the look wants it, made only on the input thread.
type fakeLookTap struct {
	f  *fakeInputThread
	mu sync.Mutex
	on bool
}

func (tap *fakeLookTap) set(t *testing.T, on bool) {
	if !tap.f.here() {
		t.Error("the tap was switched off the input thread")
	}
	tap.mu.Lock()
	tap.on = on
	tap.mu.Unlock()
}

// inputHands is a pair of hands whose Watch is the Mac's: a look at the tap
// put on the input thread, which reads what is wanted when it runs.
type inputHands struct {
	*fakeHands
	settle *notchInputSettle
}

func (h *inputHands) Watch() { h.settle.Ask() }

// The last word wins: however the threads that change what the look wants
// interleave, once they are done and the input thread has caught up, the tap
// is as the look wants it. On the Mac two "watch the pointer" calls from two
// threads could be applied in the wrong order.
func TestNotchInputTheTapEndsAsTheLookWantsIt(t *testing.T) {
	for round := 0; round < 50; round++ {
		f := newFakeInputThread()
		look := newNotchLook()
		tap := &fakeLookTap{f: f}
		hands := &inputHands{fakeHands: &fakeHands{}}
		hands.settle = newNotchInputSettle(f.q, func() { tap.set(t, look.Wants()) })
		look.Use(hands, nil, func(map[string]any, []byte) {})
		var wg sync.WaitGroup
		for g := 0; g < 4; g++ {
			g := g
			wg.Add(1)
			go func() {
				defer wg.Done()
				for i := 0; i < 50; i++ {
					look.Keys((i+g)%2 == 0)
				}
			}()
		}
		wg.Wait()
		f.settled(t)
		tap.mu.Lock()
		on := tap.on
		tap.mu.Unlock()
		if on != look.Wants() {
			t.Fatalf("round %d: the tap is %v and the look wants %v", round, on, look.Wants())
		}
	}
}

// A look that waits on the list reads what is wanted when it runs, so a
// change made after it was put down and before it ran is not lost, and a
// change made after it began asks for another.
func TestNotchInputALookReadsWhatIsWantedWhenItRuns(t *testing.T) {
	f := newFakeInputThread()
	stuck := make(chan struct{})
	f.q.Do(func() { <-stuck })
	var want atomic.Bool
	var seen []bool
	var mu sync.Mutex
	s := newNotchInputSettle(f.q, func() {
		mu.Lock()
		seen = append(seen, want.Load())
		mu.Unlock()
	})
	want.Store(true)
	s.Ask()
	want.Store(false)
	s.Ask() // finds the first look waiting
	close(stuck)
	f.settled(t)
	mu.Lock()
	if len(seen) != 1 || seen[0] {
		t.Fatalf("the looks saw %v; want one that saw the last word, false", seen)
	}
	mu.Unlock()
	want.Store(true)
	s.Ask()
	f.settled(t)
	mu.Lock()
	defer mu.Unlock()
	if len(seen) != 2 || !seen[1] {
		t.Fatalf("a change after the look ran asked for no other: %v", seen)
	}
}

func TestNotchInputAnswerWaitsAWhileAtMost(t *testing.T) {
	answer := make(chan bool, 1)
	if _, ok := notchInputAnswer(answer, 20*time.Millisecond); ok {
		t.Fatal("no answer came, and one was reported")
	}
	answer <- true
	if v, ok := notchInputAnswer(answer, time.Second); !ok || !v {
		t.Fatal("the answer was missed")
	}
}

// The Mac's taps cannot be built here, so where they live is held in the
// text of their files: on the run loop of the thread that makes them, which
// is the input thread, and never on the main thread's. Each is made only by
// work put on the input thread.
func TestNotchInputTheMacTapsLiveOnTheInputThread(t *testing.T) {
	read := func(name string) string {
		raw, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		return string(raw)
	}
	for _, name := range []string{"notch_keys_darwin.go", "notch_look_darwin.go", "notch_watch_darwin.go"} {
		text := read(name)
		if strings.Contains(text, "CFRunLoopGetMain") {
			t.Errorf("%s puts a tap on the main thread's run loop", name)
		}
		if !strings.Contains(text, "CFRunLoopAddSource(CFRunLoopGetCurrent()") {
			t.Errorf("%s no longer puts its tap on the run loop of the thread that makes it", name)
		}
	}
	look := read("notch_look_darwin.go")
	if !strings.Contains(look, "func (m *lookMac) Watch() { m.settle.Ask() }") {
		t.Error("the Mac's Watch no longer only asks the input thread to look again")
	}
	if !strings.Contains(look, "macOwnAtWithin(") || strings.Contains(look, "return macOwnAt(at)") {
		t.Error("the Mac's Own waits for the main thread without a limit")
	}
	keys := read("notch_keys_darwin.go")
	start := keys[strings.Index(keys, "func platformNotchKeysStart"):]
	start = start[:strings.Index(start, "\n}\n")]
	if strings.Count(start, "C.jarvis_notch_tap_start()") != 1 || !strings.Contains(start, "notchInput.Do(func() {\n\t\tif notchTapKeyboard.Load() != kb") {
		t.Error("the keyboard tap is put in somewhere other than on the input thread")
	}
	if !strings.Contains(start, "go look()") || strings.Contains(start, "\t\t\t\t\tlook()\n") {
		t.Error("ending the looking that stands in for a refused tap waits on the input thread")
	}
	watch := read("notch_watch_darwin.go")
	if strings.Count(watch, "C.jarvis_watch_tap_start()") != 1 || !strings.Contains(watch, "notchInput.Do(func() { answer <- macWatchTapSettleOrForget(gen) })") {
		t.Error("the watch's tap is put in somewhere other than on the input thread")
	}
	// A late refusal forgets the two uses only under the count of words
	// (macHookFlag), so it cannot undo a newer caller's.
	if strings.Count(watch, "macRecording.Store(")+strings.Count(watch, "macWatching.Store(") != 2 ||
		!strings.Contains(watch, "forget := macHookGen.Load() == gen") {
		t.Error("what the two uses want is set other than through macHookFlag, or forgotten without looking at the count")
	}
	input := read("notch_input_darwin.go")
	if !strings.Contains(input, "runtime.LockOSThread()") || !strings.Contains(input, "goNotchInputDrain();\n\t}\n\tfor (;;)") {
		t.Error("the input thread is not locked to its goroutine, or does not drain its list before it waits")
	}
}
