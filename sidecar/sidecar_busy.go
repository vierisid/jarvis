package main

// What starting the program again right now would cut off.
//
// The app starts itself again when the person gives it a permission
// (notch_perms.go), and since December 2026 that can be any time of day, not
// only in the first minutes after a start. A restart in the middle of a
// sentence throws the recording away, and one in the middle of a desktop
// action leaves it half done. So the restart waits for a quiet moment: no
// recording open, no talk keys held, nothing on the notch waiting for an
// answer, and no request from the brain running.
//
// This file keeps the question; each part that can be busy says so here.
//
// By design a restart can still land between two steps of a workflow the
// brain is running: between steps no request is out, so nothing here knows
// that more are coming. The brain's next request then fails while the new
// program connects, as it would for any disconnect. A restart for a
// permission is rare and the person's own doing, so that is accepted.

import (
	"fmt"
	"sort"
	"sync"
	"time"
)

type sidecarBusyState struct {
	mu     sync.Mutex
	rpcs   map[string]int
	probes map[int]func() string
	next   int
}

// The reasons that end by themselves: a recording is cut at its cap, and a
// person talking lets go of the talk keys. A restart never cuts these off,
// also past sidecarQuietWaitMost (waitQuiet): a sentence thrown away is the
// thing the wait is for.
const (
	sidecarBusyRecording = "the microphone is recording"
	sidecarBusyTalking   = "a talk is going on (the talk keys are held)"
)

// sidecarBusyKeys is other keys held: a modifier while typing, or one the
// keyboard's state reads as down for good (after a key remapper, say). It
// is waited for like any other reason, and past sidecarQuietWaitMost no
// longer holds the restart.
const sidecarBusyKeys = "keys are held on the keyboard"

// sidecarBusyEndsByItself says whether why is a recording or a talk.
func sidecarBusyEndsByItself(why string) bool {
	return why == sidecarBusyRecording || why == sidecarBusyTalking
}

// sidecarBusy is the process's.
var sidecarBusy sidecarBusyState

// rpc marks a request from the brain as running until done is called.
func (b *sidecarBusyState) rpc(method string) (done func()) {
	b.mu.Lock()
	if b.rpcs == nil {
		b.rpcs = map[string]int{}
	}
	b.rpcs[method]++
	b.mu.Unlock()
	var once sync.Once
	return func() {
		once.Do(func() {
			b.mu.Lock()
			if b.rpcs[method]--; b.rpcs[method] <= 0 {
				delete(b.rpcs, method)
			}
			b.mu.Unlock()
		})
	}
}

// watch adds a part that can say it is busy: fn gives why, or "" when it is
// not. remove takes it away again.
func (b *sidecarBusyState) watch(fn func() string) (remove func()) {
	b.mu.Lock()
	if b.probes == nil {
		b.probes = map[int]func() string{}
	}
	b.next++
	id := b.next
	b.probes[id] = fn
	b.mu.Unlock()
	return func() {
		b.mu.Lock()
		delete(b.probes, id)
		b.mu.Unlock()
	}
}

// why is what is going on now, or "" when the moment is quiet.
func (b *sidecarBusyState) why() string {
	b.mu.Lock()
	ids := make([]int, 0, len(b.probes))
	for id := range b.probes {
		ids = append(ids, id)
	}
	sort.Ints(ids)
	probes := make([]func() string, 0, len(ids))
	for _, id := range ids {
		probes = append(probes, b.probes[id])
	}
	methods := make([]string, 0, len(b.rpcs))
	for m := range b.rpcs {
		methods = append(methods, m)
	}
	b.mu.Unlock()
	// Asked outside the lock: a part may take its own.
	for _, probe := range probes {
		if why := probe(); why != "" {
			return why
		}
	}
	if len(methods) > 0 {
		sort.Strings(methods)
		return "a request from the brain is running (" + methods[0] + ")"
	}
	return ""
}

// How often a restart that waits looks for a quiet moment again.
const sidecarQuietLookEvery = 2 * time.Second

// How long a restart waits for a quiet moment at the most, and how often a
// long wait says it is still waiting. A request from the brain that never
// returns (runRPCHandler has no deadline), keys the keyboard's state reads
// as held for good, or a recording that is never closed would otherwise
// hold the restart for the life of the program, with one line written at
// its start and nothing after: a permission given and never taken up.
const (
	sidecarQuietWaitMost = 20 * time.Minute
	sidecarQuietSayStill = 5 * time.Minute
)

// waitQuiet comes back once nothing is going on, or once it has waited
// sidecarQuietWaitMost and what still stands is not a recording or a talk
// going on (sidecarBusyEndsByItself): those are waited for whatever the
// time. Each new reason to wait is said once (say), and a
// long wait again every sidecarQuietSayStill, with how long it has waited,
// so a long recording is a few lines. It gives how long it waited, and the
// reason that still stood when it stopped waiting ("" when the moment came).
func waitQuiet(busy func() string, sleep func(time.Duration), say func(why string)) (waited time.Duration, still string) {
	last := ""
	saidAt := time.Duration(0)
	for {
		why := busy()
		if why == "" {
			return waited, ""
		}
		if waited >= sidecarQuietWaitMost && !sidecarBusyEndsByItself(why) {
			return waited, why
		}
		switch {
		case why != last:
			last, saidAt = why, waited
			say(why)
		case waited-saidAt >= sidecarQuietSayStill:
			saidAt = waited
			say(fmt.Sprintf("%s (still, after %v)", why, waited.Round(time.Minute)))
		}
		sleep(sidecarQuietLookEvery)
		waited += sidecarQuietLookEvery
	}
}
