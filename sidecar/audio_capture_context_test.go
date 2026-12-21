package main

import (
	"errors"
	"testing"

	"github.com/gen2brain/malgo"
)

// One capture context for the process: made once, shared by every service
// (each connection makes its own), and tried again after a failure.
func TestAudioCaptureContextIsMadeOnceAndShared(t *testing.T) {
	audioCapture.mu.Lock()
	saved, savedInit := audioCapture.ctx, audioCapture.init
	made := 0
	fail := true
	audioCapture.ctx = nil
	audioCapture.init = func() (*malgo.AllocatedContext, error) {
		made++
		if fail {
			return nil, errors.New("no audio")
		}
		return &malgo.AllocatedContext{}, nil
	}
	audioCapture.mu.Unlock()
	t.Cleanup(func() {
		audioCapture.mu.Lock()
		audioCapture.ctx, audioCapture.init = saved, savedInit
		audioCapture.mu.Unlock()
	})

	if _, err := audioCaptureContext(); err == nil {
		t.Fatal("a failure was not reported")
	}
	fail = false
	a, err := audioCaptureContext()
	if err != nil || a == nil {
		t.Fatalf("after a failure the next ask did not try again: %v", err)
	}
	b, _ := audioCaptureContext()
	if a != b || made != 2 {
		t.Fatalf("made %d times; shared: %v", made, a == b)
	}
}
