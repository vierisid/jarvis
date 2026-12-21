package main

import (
	"strings"
	"sync"
	"testing"
	"time"
)

// lines collects what the talker writes about refusals.
type talkLines struct {
	mu    sync.Mutex
	lines []string
}

func (l *talkLines) add(line string) { l.mu.Lock(); l.lines = append(l.lines, line); l.mu.Unlock() }
func (l *talkLines) all() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return append([]string(nil), l.lines...)
}

func listenRefusals(h *talkHarness) *talkLines {
	l := &talkLines{}
	h.talk.refusals.out = l.add
	return l
}

func TestNotchTalkSaysWhyEachHoldStartedNothing(t *testing.T) {
	cases := []struct {
		refuse string
		want   string
	}{
		{"muted", "muted"},
		{"busy", "held by another capture"},
		{"error", "could not be opened"},
		{"strange", "refused (strange)"},
	}
	for _, c := range cases {
		h := newTalkHarness(t)
		l := listenRefusals(h)
		h.mic.refuse = c.refuse
		h.key(notchKeyTalkStart)
		got := l.all()
		if len(got) != 1 || !strings.Contains(got[0], c.want) {
			t.Fatalf("%s: lines %q", c.refuse, got)
		}
		if h.last().phase != "refused" || h.last().payload["reason"] != c.refuse {
			t.Fatalf("%s: the brain was told %+v", c.refuse, h.last())
		}
	}
}

func TestNotchTalkSaysWhenThereIsNoConnectionOrMicrophone(t *testing.T) {
	h := newTalkHarness(t)
	l := listenRefusals(h)
	h.talk.use(nil, h.send)
	h.key(notchKeyTalkStart)
	h.talk.use(nil, nil)
	h.key(notchKeyTalkStart)
	got := l.all()
	if len(got) != 2 || !strings.Contains(got[0], "no microphone") || !strings.Contains(got[1], "no connection to the brain") {
		t.Fatalf("lines %q", got)
	}
}

func TestNotchTalkSaysARecordingIsStillOpen(t *testing.T) {
	h := newTalkHarness(t)
	l := listenRefusals(h)
	h.key(notchKeyTalkStart)
	h.key(notchKeyTalkStart)
	got := l.all()
	if len(got) != 1 || !strings.Contains(got[0], "already open ("+h.mic.opened[0]+")") {
		t.Fatalf("lines %q", got)
	}
}

func TestNotchTalkRefusalLinesAreRateLimited(t *testing.T) {
	h := newTalkHarness(t)
	l := listenRefusals(h)
	h.mic.refuse = "busy"
	for i := 0; i < 5; i++ {
		h.key(notchKeyTalkStart)
	}
	h.mic.refuse = "muted"
	h.key(notchKeyTalkStart)
	got := l.all()
	if len(got) != 2 {
		t.Fatalf("lines %q", got)
	}
	// The next busy line after the wait counts the four held back.
	h.talk.refusals.mu.Lock()
	h.talk.refusals.last["busy"] = time.Now().Add(-notchRejectLogEvery - time.Second)
	h.talk.refusals.mu.Unlock()
	h.mic.refuse = "busy"
	h.key(notchKeyTalkStart)
	got = l.all()
	if len(got) != 3 || !strings.Contains(got[2], "4 more like it") {
		t.Fatalf("lines %q", got)
	}
}

// The cap's end is never dropped, even when the loop's queue is full at that
// moment: a dropped cap left the recording open for good, and every later
// hold of the keys found "a recording already open".
func TestNotchTalkCapIsNeverDroppedWhenTheQueueIsFull(t *testing.T) {
	h := newTalkHarness(t)
	h.talk.cap = 30 * time.Millisecond
	h.key(notchKeyTalkStart)
	if len(h.mic.opened) != 1 {
		t.Fatal("the recording did not open")
	}
	// Hold the loop: a second start finds the recording open and writes a
	// line, and the line waits here.
	release := make(chan struct{})
	inLoop := make(chan struct{})
	var once sync.Once
	h.talk.refusals.out = func(string) {
		once.Do(func() { close(inLoop) })
		<-release
	}
	h.talk.cmds <- notchTalkCmd{kind: 1}
	<-inLoop
	for len(h.talk.cmds) < cap(h.talk.cmds) {
		h.talk.cmds <- notchTalkCmd{kind: 0}
	}
	// The cap fires into the full queue meanwhile.
	time.Sleep(10 * h.talk.cap)
	close(release)
	h.settle()
	if got := h.phases(); !sameStrings(got, []string{"start", "end"}) || h.mic.closed != 1 {
		t.Fatalf("the cap's end was lost: phases %v, closed %d", got, h.mic.closed)
	}
}
