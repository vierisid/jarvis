package main

// The input thread's work list, and "look again at what is wanted".
//
// On a Mac every tap the notch puts on the keyboard and the pointer lives on
// one thread of its own (notch_input_darwin.go), not on the main thread: the
// main thread draws the window and runs the page, and a tap it serves keeps
// every key and every click on the machine waiting whenever it is busy. A
// tap is made, switched and taken out on that thread only, by work put on its
// list from anywhere, as Windows does with its hook threads (notchLookWmSync).
//
// No platform calls in this file, and nothing in it waits for the thread:
// what is put on the list is put and left. So it is tested on every system
// with a goroutine standing in for the thread.

import (
	"log"
	"runtime/debug"
	"sync"
	"sync/atomic"
	"time"
)

// notchInputQueue is the input thread's work list. Do puts work on it from
// any thread and never waits; the thread runs Drain when it is woken, and
// runs the work in the order it was put down.
type notchInputQueue struct {
	mu   sync.Mutex
	jobs []func()
	// A wake is asked for and Drain has not yet taken the list: one wake is
	// enough for any number of jobs put down meanwhile.
	posted bool
	// wake asks the thread to run Drain soon. It must not wait, and it may be
	// lost while the thread has not started: the thread drains once as soon
	// as it runs, before it waits for anything.
	wake func()
}

// Do puts job on the list. It never waits for the thread.
func (q *notchInputQueue) Do(job func()) {
	q.mu.Lock()
	q.jobs = append(q.jobs, job)
	first := !q.posted
	q.posted = true
	wake := q.wake
	q.mu.Unlock()
	if first && wake != nil {
		wake()
	}
}

// Drain runs what is on the list, on the input thread. Work put down while it
// runs is left for the next wake, which that Do asks for. A job that panics
// is written to the log and the rest still run: the thread serves every tap,
// and a panic on it would take the app with it.
func (q *notchInputQueue) Drain() {
	q.mu.Lock()
	jobs := q.jobs
	q.jobs, q.posted = nil, false
	q.mu.Unlock()
	for _, job := range jobs {
		notchInputRun(job)
	}
}

func notchInputRun(job func()) {
	defer func() {
		if r := recover(); r != nil {
			log.Printf("[notch] input thread: a job failed: %v\n%s", r, debug.Stack())
		}
	}()
	job()
}

// notchInputSettle is "look again at what is wanted, and make the tap so",
// put on the input thread. However often it is asked, at most one look is
// waiting on the list, and the look reads what is wanted when it runs, not
// when it was asked: so the last word always wins, whatever order the asking
// threads came in (on the Mac two "watch the pointer" calls from two threads
// could land in the wrong order).
type notchInputSettle struct {
	q *notchInputQueue
	// A look is on the list and has not begun.
	pending atomic.Bool
	// settle runs on the input thread: it reads what is wanted and makes the
	// tap so.
	settle func()
}

func newNotchInputSettle(q *notchInputQueue, settle func()) *notchInputSettle {
	return &notchInputSettle{q: q, settle: settle}
}

// Ask puts a look on the list unless one is already waiting there. It never
// waits. A change made before Ask is seen by the look Ask leaves or finds
// waiting, because a waiting look has not read anything yet.
func (s *notchInputSettle) Ask() {
	if !s.pending.CompareAndSwap(false, true) {
		return
	}
	s.q.Do(func() {
		// Cleared before anything is read: a change after this asks again.
		s.pending.Store(false)
		s.settle()
	})
}

// notchInputAnswer waits for an answer the input thread sends back, for at
// most within. Only for callers that hold nothing the thread's taps take
// (the look's, the hands', the keyboard's or the service's lock) and are not
// on the main thread: the taps can wait for those, and for a moment for the
// main thread (lookMac.Own). ok is false when no answer came in time.
// What was asked is still done when the thread gets there.
func notchInputAnswer[T any](answer <-chan T, within time.Duration) (v T, ok bool) {
	timer := time.NewTimer(within)
	defer timer.Stop()
	select {
	case v = <-answer:
		return v, true
	case <-timer.C:
		return v, false
	}
}

// How long a caller that needs the input thread's answer waits for it.
const notchInputAnswerWithin = 2 * time.Second
