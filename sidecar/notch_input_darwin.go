//go:build darwin

package main

// The input thread on the Mac: one thread, locked to a goroutine, running a
// run loop of its own, on which every tap the notch puts on the keyboard and
// the pointer lives (the keys, the look, the watch). notch_input.go has why
// and the work list; this file is the thread.
//
// Written on a machine that cannot build for macOS. The macOS job in CI
// compiles it and runs notch_input_darwin_test.go, which starts the thread in
// a test program and has it run work. Whether a tap served by this thread
// feels the same to a person as one served by the main thread has never been
// seen (docs/notch/fixes/10-sidecar-platform.md lists what only a Mac can say).
//
// A tap is served by the run loop of the thread that made it, so a tap is made
// and taken out only by work put on this thread (notchInput.Do). Holding a tap
// off (the pulse, while the main thread stands still) only tells the system,
// and is done from the pulse's goroutine: this thread may be the one that
// waits.

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Foundation -framework CoreFoundation

#import <Foundation/Foundation.h>
#include <pthread.h>
#include <stdatomic.h>

extern void goNotchInputDrain(void);

// The thread's run loop, once it runs. Read from any thread.
static _Atomic(CFRunLoopRef) jarvis_input_rl = NULL;
static pthread_t jarvis_input_thread;

static void jarvis_input_keep(void *info) {}

// Runs the input thread's loop, for ever. Called once, on a goroutine locked
// to its thread.
static void jarvis_input_run(void) {
	CFRunLoopRef rl = CFRunLoopGetCurrent();
	// A loop with nothing in it returns at once: this source never fires, and
	// keeps the loop waiting for taps and for work.
	CFRunLoopSourceContext ctx;
	memset(&ctx, 0, sizeof(ctx));
	ctx.perform = jarvis_input_keep;
	CFRunLoopSourceRef keep = CFRunLoopSourceCreate(kCFAllocatorDefault, 0, &ctx);
	CFRunLoopAddSource(rl, keep, kCFRunLoopCommonModes);
	jarvis_input_thread = pthread_self();
	CFRetain(rl);
	atomic_store(&jarvis_input_rl, rl);
	// Work put down before the loop was known woke nobody.
	@autoreleasepool {
		goNotchInputDrain();
	}
	for (;;) {
		// A thread that is not the main thread has no pool that is emptied
		// for it: one per turn of the loop.
		@autoreleasepool {
			CFRunLoopRunInMode(kCFRunLoopDefaultMode, 1.0, true);
		}
	}
}

// Asks the thread to run its work list soon. Never waits. Lost before the
// thread runs, which drains once as it starts.
static void jarvis_input_wake(void) {
	CFRunLoopRef rl = atomic_load(&jarvis_input_rl);
	if (rl == NULL) return;
	CFRunLoopPerformBlock(rl, kCFRunLoopCommonModes, ^{
		@autoreleasepool {
			goNotchInputDrain();
		}
	});
	CFRunLoopWakeUp(rl);
}

// 1 on the input thread.
static int jarvis_input_here(void) {
	if (atomic_load(&jarvis_input_rl) == NULL) return 0;
	return pthread_equal(pthread_self(), jarvis_input_thread) ? 1 : 0;
}
*/
import "C"

import (
	"runtime"
	"sync"
)

// notchInput is the input thread's work list. The thread is started by the
// first work put on it.
var notchInput = &notchInputQueue{wake: notchInputWake}

var notchInputOnce sync.Once

func notchInputWake() {
	notchInputOnce.Do(func() {
		go func() {
			// Never unlocked: the thread is the taps' for the life of the
			// program, and a goroutine that ends locked takes its thread along.
			runtime.LockOSThread()
			C.jarvis_input_run()
		}()
	})
	C.jarvis_input_wake()
}

// notchInputHere reports whether the caller is on the input thread.
func notchInputHere() bool { return C.jarvis_input_here() == 1 }
