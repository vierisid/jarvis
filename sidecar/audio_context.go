package main

import (
	"log"
	"runtime"
	"sync"
	"time"

	"github.com/gen2brain/malgo"
)

// On Windows, miniaudio initialises COM in the multithreaded apartment on the
// thread that creates a context, and leaves it there for the context's life
// (ma_context_init_backend_apis__win32). Called from an ordinary goroutine, that
// thread goes back to the Go scheduler still in the MTA, and the next goroutine
// to lock it can be a panel: WebView2 needs a single-threaded apartment there,
// CoInitializeEx refuses with RPC_E_CHANGED_MODE, and the panel window is never
// created (the dashboard just does not open). So every context is created on one
// OS thread that belongs to audio for the life of the process and never runs
// anything else. Harmless on macOS and Linux, which have no COM.
var (
	audioThreadOnce sync.Once
	audioThreadWork chan func()
)

// onAudioContextThread runs fn on the dedicated audio-context thread and waits
// for it to return.
func onAudioContextThread(fn func()) {
	audioThreadOnce.Do(func() {
		audioThreadWork = make(chan func())
		go func() {
			// Never unlocked: the thread must not return to the scheduler while
			// a context created on it is alive, and contexts live as long as the
			// process.
			runtime.LockOSThread()
			for work := range audioThreadWork {
				work()
			}
		}()
	})
	done := make(chan struct{})
	audioThreadWork <- func() {
		defer close(done)
		fn()
	}
	<-done
}

// newAudioContext is malgo.InitContext with the default config, created on the
// dedicated audio-context thread.
func newAudioContext(onLog func(message string)) (*malgo.AllocatedContext, error) {
	var ctx *malgo.AllocatedContext
	var err error
	onAudioContextThread(func() {
		ctx, err = malgo.InitContext(nil, malgo.ContextConfig{}, onLog)
	})
	return ctx, err
}

// The microphone's context, one for the whole process.
//
// Each connection to the brain made its capture service afresh, and each
// service its own context: every reconnect ran miniaudio's whole Core Audio
// set-up again on the first recording (and kept the old context, which is
// never let go). On a real Mac (17 December 2026) the first press of the
// talk keys after a reconnect then spent 2.0 s opening the microphone and
// recorded nothing of a 1.94 s hold. A context opens no device and does not
// switch the microphone's light on: it is kept, and made ahead of the first
// recording (audioCaptureWarm). Each recording still opens its own device and
// closes it when it ends.
var audioCapture struct {
	mu  sync.Mutex
	ctx *malgo.AllocatedContext
	// What makes it. Replaced by tests.
	init func() (*malgo.AllocatedContext, error)
}

// audioCaptureContext is the process's capture context, made the first time
// it is asked for. A failure is not kept: the next ask tries again.
func audioCaptureContext() (*malgo.AllocatedContext, error) {
	audioCapture.mu.Lock()
	defer audioCapture.mu.Unlock()
	if audioCapture.ctx != nil {
		return audioCapture.ctx, nil
	}
	init := audioCapture.init
	if init == nil {
		init = func() (*malgo.AllocatedContext, error) {
			return newAudioContext(func(message string) { log.Printf("[audio] miniaudio: %s", message) })
		}
	}
	started := time.Now()
	ctx, err := init()
	if err != nil {
		return nil, err
	}
	audioCapture.ctx = ctx
	log.Printf("[audio] capture context ready in %d ms (kept for the life of the process)", time.Since(started).Milliseconds())
	return ctx, nil
}

// audioCaptureWarm makes the capture context now, off the caller's way, so
// the first recording does not wait for it. It opens no device.
func audioCaptureWarm() {
	go func() {
		if _, err := audioCaptureContext(); err != nil {
			log.Printf("[audio] capture context could not be made ahead: %v", err)
		}
	}()
}
