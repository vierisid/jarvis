package main

import (
	"bytes"
	"fmt"
	"log"
	"strings"
	"sync"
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

// captureLog collects the log while a test runs.
func captureLog(t *testing.T) func() string {
	var mu sync.Mutex
	var buf bytes.Buffer
	prev, flags := log.Writer(), log.Flags()
	log.SetOutput(writerFunc(func(p []byte) (int, error) { mu.Lock(); defer mu.Unlock(); return buf.Write(p) }))
	t.Cleanup(func() { log.SetOutput(prev); log.SetFlags(flags) })
	return func() string { mu.Lock(); defer mu.Unlock(); return buf.String() }
}

// A device that gives only silence (zeros) for its first moments: the
// recording still ends at the letting go (nothing is recorded after the
// person stopped), and the log says when the first sound came.
func TestNotchTalkEndsAtTheLettingGoAndSaysWhenTheFirstSoundCame(t *testing.T) {
	logged := captureLog(t)
	h := newTalkHarness(t)
	h.key(notchKeyTalkStart)
	h.mic.feed(5, 0)
	time.Sleep(300 * time.Millisecond)
	h.mic.feed(10, 4000)
	h.key(notchKeyTalkEnd)
	if got := h.phases(); len(got) != 2 || got[1] != "end" {
		t.Fatalf("the recording did not end at the letting go: %v", got)
	}
	h.mic.mu.Lock()
	closed := h.mic.closed
	h.mic.mu.Unlock()
	if closed != 1 {
		t.Fatal("the microphone was not closed at the letting go")
	}
	line := logged()
	i := strings.Index(line, "first sound after ")
	if i < 0 {
		t.Fatalf("no first sound in the log: %q", line)
	}
	var ms int
	if _, err := fmt.Sscan(line[i+len("first sound after "):], &ms); err != nil || ms < 250 {
		t.Fatalf("first sound after %d ms (%v), want about 300: %q", ms, err, line)
	}
}

// No sound at all: said so.
func TestNotchTalkSaysWhenThereWasNoSoundAtAll(t *testing.T) {
	logged := captureLog(t)
	h := newTalkHarness(t)
	h.key(notchKeyTalkStart)
	h.mic.feed(5, 0)
	h.key(notchKeyTalkEnd)
	if !strings.Contains(logged(), "no sound at all") {
		t.Fatalf("log %q", logged())
	}
}

