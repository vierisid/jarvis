package main

import (
	"math"
	"strings"
	"testing"
	"time"
)

// The lease on Esc (point 10 step 5; owner, 30 November 2026: a 6 s lease
// renewed every 2 s, and a lapse lets Esc through). The page says
// __notch_esc(true) again every 2 s while it wants Esc and tells the desktop
// app the lease once; a claim not said again for 6 s lapses, and the next
// saying takes Esc back.

const (
	testLeaseMs = 6000
	testRenewMs = 2000
)

// escKept presses Esc once (down and up) and reports whether the press was
// kept from the app. The presses in these tests are further apart than a
// double Esc, so each is judged on its own.
func (s *notchKeyPlay) escKept() bool {
	before := s.kept
	s.esc()
	return s.kept > before
}

func TestNotchKeysRenewedLeaseKeepsEsc(t *testing.T) {
	s := newNotchKeyPlay(t)
	for i := 0; i < 10; i++ {
		s.k.WantEscUntil(true, s.now+testLeaseMs)
		s.wait(testRenewMs - 100)
		if !s.escKept() {
			t.Fatalf("renewal %d: Esc went to the app under a live lease", i)
		}
		s.wait(60)
	}
	if s.now < 1000+3*testLeaseMs {
		t.Fatal("the test did not outlast the lease")
	}
}

func TestNotchKeysLapsedLeaseLetsEscThrough(t *testing.T) {
	s := newNotchKeyPlay(t)
	s.k.WantEscUntil(true, s.now+testLeaseMs)
	// The last moment of the lease still holds.
	s.wait(testLeaseMs)
	if !s.escKept() {
		t.Fatal("Esc at the lease's last moment went to the app")
	}
	s.wait(notchEscTwiceMs + 100)
	if s.escKept() {
		t.Fatal("a lease that was not renewed still kept Esc from the app")
	}
	s.wait(notchEscTwiceMs + 100)
	if s.escKept() {
		t.Fatal("a lapsed lease kept the second Esc")
	}
	s.expect(notchKeyEsc)
}

func TestNotchKeysRenewalAfterALapseTakesEscBack(t *testing.T) {
	s := newNotchKeyPlay(t)
	s.k.WantEscUntil(true, s.now+testLeaseMs)
	s.wait(testLeaseMs + 1000)
	if s.escKept() {
		t.Fatal("lapsed, yet Esc was kept")
	}
	s.wait(notchEscTwiceMs + 100)
	s.k.WantEscUntil(true, s.now+testLeaseMs)
	if !s.escKept() {
		t.Fatal("the renewal did not take Esc back")
	}
	s.expect(notchKeyEsc)
}

func TestNotchKeysFalseEndsALeaseAtOnce(t *testing.T) {
	s := newNotchKeyPlay(t)
	s.k.WantEscUntil(true, s.now+testLeaseMs)
	s.k.WantEscUntil(false, 0)
	if s.escKept() {
		t.Fatal("false did not end the claim at once")
	}
	s.k.WantEscUntil(true, s.now+testLeaseMs)
	s.k.WantEscUntil(false, s.now+testLeaseMs)
	if s.escKept() {
		t.Fatal("false with time left on the lease still kept Esc")
	}
}

// A page that sends no lease (one older than the lease) keeps Esc until it
// says false, however long that is: what it always had.
func TestNotchKeysAClaimWithNoLeaseStands(t *testing.T) {
	s := newNotchKeyPlay(t)
	s.k.WantEsc(true)
	s.wait(int64(time.Hour / time.Millisecond))
	if !s.escKept() {
		t.Fatal("a claim with no lease lapsed")
	}
}

// Reset forgets the keys, not what the page said, nor its lease.
func TestNotchKeysResetKeepsTheLease(t *testing.T) {
	s := newNotchKeyPlay(t)
	s.k.WantEscUntil(true, s.now+testLeaseMs)
	s.k.Reset()
	s.wait(testLeaseMs + 1000)
	if s.escKept() {
		t.Fatal("a reset turned a leased claim into one that never lapses")
	}
}

// The service is the one owner of Esc (takesEsc): the lease joins hidden and
// stalled there, and the keyboard judges it against each Esc as it comes.
func leaseWorld(t *testing.T) (*NotchService, *notchKeyboard) {
	t.Helper()
	svc := &NotchService{}
	kb := newNotchKeyboard(notchTestPairs, func(notchKeyAction) {}, nil)
	svc.keys = kb
	return svc, kb
}

func escPress(kb *notchKeyboard) bool {
	kept := kb.key(notchKeyEscDown, 0)
	kb.key(notchKeyEscUp, 0)
	// Far enough apart that the next press is not the second of two.
	kb.mu.Lock()
	kb.engine.escTaken = 0
	kb.mu.Unlock()
	return kept
}

func TestNotchServiceLeaseLapsesAndRenewalTakesEscBack(t *testing.T) {
	svc, kb := leaseWorld(t)
	svc.setEscLease(testLeaseMs)
	now := time.Now()
	svc.wantEscAt(true, now)
	if !escPress(kb) {
		t.Fatal("a fresh claim under a lease did not keep Esc")
	}
	// Said last 7 s ago: lapsed.
	svc.wantEscAt(true, now.Add(-7*time.Second))
	if escPress(kb) {
		t.Fatal("a claim not said again for longer than the lease kept Esc")
	}
	// Said 5 s ago: still in the lease.
	svc.wantEscAt(true, time.Now().Add(-5*time.Second))
	if !escPress(kb) {
		t.Fatal("a claim within its lease lost Esc")
	}
	svc.wantEscAt(false, time.Now())
	if escPress(kb) {
		t.Fatal("false did not end it at once")
	}
}

func TestNotchServiceWithNoLeaseKeepsTodaysEsc(t *testing.T) {
	svc, kb := leaseWorld(t)
	svc.wantEscAt(true, time.Now().Add(-time.Hour))
	if !escPress(kb) {
		t.Fatal("a page that sent no lease lost Esc")
	}
	// A lease of 0 (or one that is not a number) takes the lease away again.
	for _, ms := range []float64{0, -5, math.NaN(), math.Inf(-1)} {
		svc.setEscLease(testLeaseMs)
		if escPress(kb) {
			t.Fatalf("lease %v: an hour-old claim held under a 6 s lease", ms)
		}
		svc.setEscLease(ms)
		if !escPress(kb) {
			t.Fatalf("lease %v did not leave the claim as before", ms)
		}
	}
}

func TestNotchServiceLeaseIsHeldWithinBounds(t *testing.T) {
	svc := &NotchService{}
	for _, c := range []struct {
		ms   float64
		want time.Duration
	}{
		{6000, 6 * time.Second},
		{1, notchEscLeaseMin},
		{1e15, notchEscLeaseMax},
		{math.Inf(1), notchEscLeaseMax},
		{0, 0},
		{math.NaN(), 0},
	} {
		svc.setEscLease(c.ms)
		if svc.escLease != c.want {
			t.Errorf("lease %v: %v, want %v", c.ms, svc.escLease, c.want)
		}
	}
}

// Hidden and stalled still win over a live lease: one owner, one rule.
func TestNotchServiceLeaseDoesNotOverrideHiddenOrStalled(t *testing.T) {
	svc, kb := leaseWorld(t)
	svc.setEscLease(testLeaseMs)
	svc.wantEscAt(true, time.Now())
	svc.setHidden(true)
	if escPress(kb) {
		t.Fatal("hidden, yet Esc was kept")
	}
	svc.setHidden(false)
	svc.setStalled(true)
	if escPress(kb) {
		t.Fatal("stalled, yet Esc was kept")
	}
	svc.setStalled(false)
	if !escPress(kb) {
		t.Fatal("in sight and answering under a live lease: Esc is the notch's")
	}
}

// The page goes, and its lease with it: the next page that sends none keeps
// Esc as before.
func TestNotchServiceLeaseEndsWithThePage(t *testing.T) {
	svc := &NotchService{}
	svc.setEscLease(testLeaseMs)
	svc.wantEscAt(true, time.Now())
	svc.detachPage()
	if svc.escLease != 0 || !svc.escSaid.IsZero() {
		t.Fatalf("the lease outlived the page: %v, %v", svc.escLease, svc.escSaid)
	}
}

// A keyboard started while the claim already stands gets its lease too.
func TestNotchKeyboardIsGivenTheLeaseAndItsClock(t *testing.T) {
	kb := newNotchKeyboard(notchTestPairs, func(notchKeyAction) {}, nil)
	if got := kb.at(time.Time{}); got != 0 {
		t.Fatalf("no moment: %d", got)
	}
	if got := kb.at(kb.start.Add(-time.Second)); got != -1 {
		t.Fatalf("before the clock began: %d", got)
	}
	if got := kb.at(kb.start.Add(5 * time.Second)); got != 5001 {
		t.Fatalf("5 s in: %d", got)
	}
	kb.wantEscUntil(true, time.Now().Add(-time.Second))
	if escPress(kb) {
		t.Fatal("a lapsed lease kept Esc")
	}
	kb.wantEscUntil(true, kb.start.Add(-time.Second))
	if escPress(kb) {
		t.Fatal("a lease that ran out before the keyboard started kept Esc")
	}
	kb.wantEscUntil(true, time.Now().Add(time.Second))
	if !escPress(kb) {
		t.Fatal("a live lease lost Esc")
	}
}

// The page's call reaches the service: the lease is a call of its own, and
// __notch_esc keeps its one argument (an older desktop app refuses a call
// with an argument more than it knows).
func TestNotchPageLeaseCallIsBound(t *testing.T) {
	bind := goFunc(t, "notch_host.go", "bindNotch")
	if !strings.Contains(bind, "bind(\"__notch_esc_lease\", func(ms float64) {\n\t\tnotch.setEscLease(ms)") {
		t.Error("__notch_esc_lease does not reach the service")
	}
	if !strings.Contains(bind, "bind(\"__notch_esc\", func(want bool) {") {
		t.Error("__notch_esc no longer takes one bool")
	}
}

// Every way the service tells the keys keeps the lease: a lapsed claim stays
// lapsed when the window is shown again, when the page answers again, and
// for a watch on the keyboard started after the claim.
func TestNotchServiceEveryTellKeepsTheLease(t *testing.T) {
	t.Run("shown again", func(t *testing.T) {
		svc, kb := leaseWorld(t)
		svc.setEscLease(testLeaseMs)
		svc.wantEscAt(true, time.Now().Add(-7*time.Second))
		svc.setHidden(true)
		svc.setHidden(false)
		if escPress(kb) {
			t.Fatal("showing the window again revived a lapsed claim")
		}
	})
	t.Run("answering again", func(t *testing.T) {
		svc, kb := leaseWorld(t)
		svc.setEscLease(testLeaseMs)
		svc.wantEscAt(true, time.Now().Add(-7*time.Second))
		svc.setStalled(true)
		svc.setStalled(false)
		if escPress(kb) {
			t.Fatal("the page answering again revived a lapsed claim")
		}
	})
	t.Run("keys started later", func(t *testing.T) {
		svc := &NotchService{}
		svc.setEscLease(testLeaseMs)
		svc.wantEscAt(true, time.Now().Add(-7*time.Second))
		kb := newNotchKeyboard(notchTestPairs, func(notchKeyAction) {}, nil)
		svc.useKeys(kb)
		if escPress(kb) {
			t.Fatal("a watch started after the claim lapsed kept Esc")
		}
		svc.wantEscAt(true, time.Now())
		if !escPress(kb) {
			t.Fatal("a renewal did not reach a watch started later")
		}
	})
}

// watchKeys hands its watch to useKeys once the platform's watch has
// started; that cannot start on Linux, so the tell is tested through useKeys
// above and the hand-over is held here in the text.
func TestNotchWatchKeysHandsTheWatchToUseKeys(t *testing.T) {
	watch := goFunc(t, "notch.go", "(n *NotchService) watchKeys")
	before(t, "watchKeys", watch, "n.useKeys(kb)", "kb.watch()")
}
