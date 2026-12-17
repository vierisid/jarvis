package main

import (
	"testing"
	"time"
)

// feed gives the open recording n pieces of 20 ms at amp (0: digital
// silence, a device still starting).
func (m *fakeTalkMic) feed(n int, amp int16) {
	m.mu.Lock()
	onChunk := m.onChunk
	m.mu.Unlock()
	for i := 0; i < n && onChunk != nil; i++ {
		onChunk(pcmChunk(320, amp))
	}
}

func (h *talkHarness) waitPhase(phase string, within time.Duration) bool {
	deadline := time.Now().Add(within)
	for time.Now().Before(deadline) {
		for _, p := range h.phases() {
			if p == phase {
				return true
			}
		}
		time.Sleep(5 * time.Millisecond)
	}
	return false
}

// A device that gives only silence (zeros) for its first moments has eaten
// into the hold: the recording runs on past the letting go for that long.
func TestNotchTalkRunsOnForTheDevicesStartUp(t *testing.T) {
	h := newTalkHarness(t)
	h.key(notchKeyTalkStart)
	start := time.Now()
	// The device starts: all zeros, then the person.
	h.mic.feed(5, 0)
	time.Sleep(400 * time.Millisecond)
	h.mic.feed(10, 4000)
	h.key(notchKeyTalkEnd)
	released := time.Now()
	if got := h.phases(); len(got) != 1 || got[0] != "start" {
		t.Fatalf("the recording ended at the letting go although the device took %v to give sound: %v", time.Since(start), got)
	}
	h.mic.mu.Lock()
	closed := h.mic.closed
	h.mic.mu.Unlock()
	if closed != 0 {
		t.Fatal("the microphone was closed at the letting go")
	}
	if !h.waitPhase("end", 2*time.Second) {
		t.Fatalf("no end after the start-up time: %v", h.phases())
	}
	if ran := time.Since(released); ran < 300*time.Millisecond {
		t.Fatalf("ran on only %v past the letting go for a start-up of about 400 ms", ran)
	}
	if got := h.phases(); len(got) != 2 {
		t.Fatalf("phases %v", got)
	}
}

// A device that gives sound at once: the recording ends at the letting go,
// as always.
func TestNotchTalkEndsAtTheLettingGoWhenTheDeviceIsQuick(t *testing.T) {
	h := newTalkHarness(t)
	h.key(notchKeyTalkStart)
	h.mic.speak(400)
	h.key(notchKeyTalkEnd)
	if got := h.phases(); len(got) != 2 || got[1] != "end" {
		t.Fatalf("phases %v", got)
	}
}

// A new hold while the last one runs on: the last ends there, and the new
// one opens.
func TestNotchTalkANewHoldEndsTheOneRunningOn(t *testing.T) {
	h := newTalkHarness(t)
	h.key(notchKeyTalkStart)
	time.Sleep(400 * time.Millisecond)
	h.key(notchKeyTalkEnd)
	h.key(notchKeyTalkStart)
	got := h.phases()
	if len(got) != 3 || got[0] != "start" || got[1] != "end" || got[2] != "start" {
		t.Fatalf("phases %v", got)
	}
	h.mic.mu.Lock()
	opened := len(h.mic.opened)
	h.mic.mu.Unlock()
	if opened != 2 {
		t.Fatalf("opened %d times", opened)
	}
	// The running-on's own end, when it comes, ends nothing of the new one.
	time.Sleep(600 * time.Millisecond)
	h.settle()
	if got := h.phases(); len(got) != 3 {
		t.Fatalf("the late end touched the new recording: %v", got)
	}
}

// How long it runs on: nothing under the grace, the start-up above it, and
// never more than the limit.
func TestNotchTalkStartupOwed(t *testing.T) {
	now := time.Now()
	tk := newNotchTalker()
	if tk.startupOwed(now) != 0 {
		t.Fatal("no recording owes anything")
	}
	tk.cur = "x"
	tk.beganAt = now.Add(-100 * time.Millisecond)
	if got := tk.startupOwed(now); got != 0 {
		t.Fatalf("under the grace: %v", got)
	}
	tk.beganAt = now.Add(-time.Second)
	if got := tk.startupOwed(now); got != time.Second {
		t.Fatalf("no sound for a second: %v", got)
	}
	tk.firstSound.Store(now.Add(-800 * time.Millisecond).UnixNano())
	if got := tk.startupOwed(now); got != 0 {
		t.Fatalf("sound 200 ms in: %v", got)
	}
	tk.firstSound.Store(0)
	tk.beganAt = now.Add(-5 * time.Second)
	if got := tk.startupOwed(now); got != notchTalkStartupMax {
		t.Fatalf("five seconds without sound: %v, want the limit", got)
	}
}
