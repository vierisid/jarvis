package main

import "sync"

// The registry every hotkey backend fires its callbacks through, and the reason
// stop() can promise something.
//
// ---------------------------------------------------------------------------
// The defect this exists for (#587)
//
// The C->Go bridges dispatched a press with a bare `go fn()`. Nothing connected
// that goroutine to the hotkey's lifetime, so a callback could still be running
// -- or could start -- after stop() had returned and the caller believed the
// hotkey was gone. Where stop() is followed by tearing down whatever the
// callback touches, and it usually is, the callback then ran against a
// half-destroyed pebble or panel.
//
// This file carries no build tag on purpose: the linux, darwin and windows
// backends all use it, and it is pure Go, so the guarantee below is covered by
// a test on every platform rather than only on the one with a display.
//
// ---------------------------------------------------------------------------
// INVALIDATE, not wait -- and why
//
// The two available fixes are "stop() waits for an in-flight callback" and
// "stop() invalidates it". Waiting is the stronger guarantee and is rejected:
//
//   - THE DECISIVE ONE: the callbacks reach pebble and panel UI through
//     runOnSharedUIThread -> gtkInvokeSync (panels_linux.go), which is
//     SYNCHRONOUS -- the callback blocks until the GTK loop runs its closure.
//     So the time a callback takes is bounded by the health of the GTK main
//     loop, and a wait-based stop() would inherit that bound from whatever
//     goroutine called it. Teardown would hang on a busy or wedged UI loop,
//     which is the one moment it must not.
//   - panels_runtime.go stops a panel's hotkey from the panel lifecycle the
//     callback can be executing inside.
//   - A callback that calls stop() on its own hotkey deadlocks against itself.
//     (Strictly this one is avoidable -- it only bites if the wait is held
//     while fn runs -- but it is the shape everyone reaches for first, so it is
//     worth naming.)
//
// NOT claimed, because it was checked and is false: that stop() is reached from
// the GTK main thread. The GLib loop runs on its own goroutine (ensureGTKMain
// in pebble_overlay_linux.go) and the only caller of the linux hotkey stop is
// pebbleServiceLinux.Close, which the SidecarClient goroutine invokes. A
// GTK-thread-waits-on-itself deadlock is therefore not reachable today; the
// reason above does not depend on it.
//
// So invalidate() never blocks. Note that the linux stop() as a whole still
// does -- it joins its listener goroutine on `done` after invalidating -- so
// "stop() never blocks" would be wrong; what it never does is wait for a
// callback. What the invalidation buys, stated exactly:
//
//	after stop() returns, NO dispatch can be claimed, so every callback that
//	runs after stop() returned was claimed before it and is in the count
//	invalidate() reported.
//
// That is a real guarantee rather than a narrowed window, because claim() and
// invalidate() take the same mutex: a dispatch goroutine either takes its claim
// before the invalidation, or finds the registration gone and returns without
// calling fn at all. There is no gap between "checked the flag" and "took the
// claim" for an invalidation to slip into -- which is exactly what a bare
// atomic bool would have left open.
//
// The claim is the moment a callback begins. It is NOT a promise about fn's
// first instruction: claim() releases the mutex before fn is called, so a
// goroutine can claim, be descheduled, and execute fn's first line after
// invalidate() has returned. No design that does not wait can order fn's first
// instruction against invalidate() returning -- holding the mutex across fn
// would deadlock a callback that re-enters the registry -- so that ordering is
// not claimed. A test that asserted it failed 1 round in 2000 on Windows CI,
// and that was the test being wrong, not this code.
//
// What it does NOT buy, and callers should know: a callback claimed before
// stop() is called runs to completion, possibly starting fn only after stop()
// returned. That is the half you cannot have without waiting, so invalidate()
// reports how many were claimed and the backends log it rather than quietly
// implying otherwise.
type hotkeyDispatch struct {
	mu      sync.Mutex
	next    uint64
	entries map[uint64]*hotkeyEntry

	// Test seams, nil in production. beforeClaim runs in the dispatch
	// goroutine before it claims; afterClaim runs after the claim with its
	// result, before fn when it succeeded. They let a test park a dispatch at
	// either side of the claim and invalidate there, instead of hoping the
	// scheduler lands on it.
	beforeClaim func()
	afterClaim  func(claimed bool)
}

type hotkeyEntry struct {
	fn       func()
	inFlight int
}

// hotkeyDispatcher is the process-wide registry. One per process rather than one
// per backend: only one backend is compiled in at a time, and sharing it means
// the lifecycle guarantee is written once instead of three times slightly
// differently.
var hotkeyDispatcher = hotkeyDispatch{}

// register records fn and returns the id the C side will fire with.
//
// ids are never reused, so a stale id from a C callback that outlived its
// hotkey cannot collide with a later registration -- it simply finds nothing.
func (d *hotkeyDispatch) register(fn func()) uint64 {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.entries == nil {
		d.entries = make(map[uint64]*hotkeyEntry)
	}
	d.next++
	id := d.next
	d.entries[id] = &hotkeyEntry{fn: fn}
	return id
}

// claim takes a dispatch slot for id. On ok, the caller MUST call the returned
// release exactly once when fn has returned.
//
// Refuses after invalidate, which is the whole point: this is the check that
// cannot be raced, because it happens under the same lock invalidate uses.
func (d *hotkeyDispatch) claim(id uint64) (fn func(), release func(), ok bool) {
	d.mu.Lock()
	defer d.mu.Unlock()
	// Refused when the id is gone, which is what invalidate leaves behind.
	// There is deliberately no separate "stopped" flag: invalidate DELETES the
	// entry, so a flag would be unreachable state that merely looked like the
	// thing doing the work.
	e := d.entries[id]
	if e == nil || e.fn == nil {
		return nil, nil, false
	}
	e.inFlight++
	var once sync.Once
	return e.fn, func() {
		once.Do(func() {
			d.mu.Lock()
			e.inFlight--
			d.mu.Unlock()
		})
	}, true
}

// dispatch runs a press: a goroutine that CLAIMS FIRST and only then calls fn.
//
// The claim is inside the goroutine. An earlier version claimed on the
// caller's thread and then started a goroutine to run fn, so that a burst of
// presses on a stopped hotkey would not cost a goroutine each. Its guarantee
// was the same in kind as this one -- a claim taken before invalidate is
// counted and may start fn after stop() returned -- and its fault was size,
// not kind:
//
//   - The window was a whole goroutine start rather than a few instructions,
//     so fn began after invalidate returned in 2000 of 2000 test rounds instead
//     of the odd one.
//   - The count over-reported. Every press dispatched before stop() was
//     counted as in flight even though its goroutine had not run, so the
//     backends' "stopped while N callback(s) were dispatched" log named
//     callbacks that could have been dropped.
//
// Claiming here instead: fn only ever runs behind a successful claim, claim
// contends for the same mutex as invalidate, and a claim after invalidate is
// refused, so a press whose goroutine has not claimed by the time stop() runs
// is dropped rather than run, and is not counted. What remains is the few
// instructions between claim() unlocking and fn starting: a callback claimed
// there is counted by invalidate and may start fn just after stop() returned
// (see the type comment for why no non-waiting design can close that). The
// cost is one short-lived goroutine per press on an already-stopped hotkey,
// which for a human-rate event is not a cost.
//
// The callback needs its own goroutine regardless. On linux this is called on
// the listener's locked OS thread inside jarvisHotkeyRun's event drain, and on
// darwin from an NSEvent monitor block on the main run loop; running a callback
// that opens a pebble inline from either would block the loop that has to
// service it.
func (d *hotkeyDispatch) dispatch(id uint64) {
	go func() {
		if d.beforeClaim != nil {
			d.beforeClaim()
		}
		fn, release, ok := d.claim(id)
		if d.afterClaim != nil {
			d.afterClaim(ok)
		}
		if !ok {
			return
		}
		defer release()
		fn()
	}()
}

// invalidate unregisters id and reports how many dispatches are claimed and not
// yet released. Never blocks. Idempotent: a second call reports 0.
//
// "Claimed and not yet released", not "inside fn()": a claim is taken
// immediately before fn is called and released immediately after it returns, so
// the count is an upper bound on callbacks still executing. Worth being precise
// about, because the whole reason it is reported is to let someone reading a log
// attribute a callback that touched something after teardown -- a count that
// overstates would send them looking for a bug that is not there.
//
// The count is diagnostics, not a handshake -- there is deliberately nothing to
// wait on. It exists so a caller that sees a callback touch a torn-down object
// can find the reason in the log instead of inferring it.
func (d *hotkeyDispatch) invalidate(id uint64) (inFlight int) {
	d.mu.Lock()
	defer d.mu.Unlock()
	e := d.entries[id]
	if e == nil {
		return 0
	}
	delete(d.entries, id)
	// The entry itself stays alive for whoever holds a claim: release() closes
	// over the pointer, so dropping it from the map does not strand them.
	return e.inFlight
}
