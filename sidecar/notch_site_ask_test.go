package main

import (
	"os"
	"strings"
	"testing"
	"time"
)

func TestNotchSiteClassifyTellsTheFailuresApart(t *testing.T) {
	cases := []struct {
		timedOut bool
		code     int
		stderr   string
		want     notchSiteFail
	}{
		{true, -1, "", notchSiteTimeout},
		{false, 1, "0:72: execution error: Not authorized to send Apple events to Google Chrome. (-1743)", notchSiteDenied},
		{false, 1, "execution error: ... (-1744)", notchSiteConsent},
		{false, 1, "0:60: execution error: Google Chrome got an error: Can’t get window 1. Invalid index. (-1719)", notchSiteNoWindow},
		{false, 1, "execution error: Safari got an error: Can't get document 1. (-1728)", notchSiteNoWindow},
		{false, 1, "execution error: Google Chrome got an error: Application isn’t running. (-600)", notchSiteNotRunning},
		{false, 1, "something new (-2700)", notchSiteOther},
	}
	for _, c := range cases {
		if got, _ := notchSiteClassify(c.timedOut, c.code, c.stderr); got != c.want {
			t.Errorf("%q: %v, want %v", c.stderr, got, c.want)
		}
	}
}

func TestNotchSiteClassifyKeepsNoAddress(t *testing.T) {
	_, detail := notchSiteClassify(false, 1, "error near https://bank.example/account?id=42 and file:///Users/x/secret\n  more   text")
	if strings.Contains(detail, "bank.example") || strings.Contains(detail, "/Users/x") {
		t.Fatalf("an address reached the detail: %q", detail)
	}
	if !strings.HasPrefix(detail, "exit 1: error near <address> and <address> more text") {
		t.Fatalf("detail %q", detail)
	}
	_, detail = notchSiteClassify(false, 2, "")
	if detail != "exit 2" {
		t.Fatalf("detail %q", detail)
	}
	_, detail = notchSiteClassify(false, 1, strings.Repeat("x", 500))
	if len(detail) > 180 {
		t.Fatalf("detail not trimmed: %d", len(detail))
	}
}

func TestNotchSiteAskerTimeoutIsLongUntilTheFirstAnswer(t *testing.T) {
	var a notchSiteAsker
	if a.timeout("Google Chrome") != notchSiteFirstAsk {
		t.Fatal("the first question should have the long time")
	}
	a.record("Google Chrome", notchSiteNoWindow, "")
	if a.timeout("Google Chrome") != notchSiteFirstAsk {
		t.Fatal("still never answered: still the long time")
	}
	a.record("Google Chrome", notchSiteOK, "")
	if a.timeout("Google Chrome") != notchSiteAsk || a.timeout("google chrome") != notchSiteAsk {
		t.Fatal("after an answer, the short time")
	}
	if a.timeout("Safari") != notchSiteFirstAsk {
		t.Fatal("another browser has its own first question")
	}
}

func TestNotchSiteAskerWritesOncePerChange(t *testing.T) {
	var a notchSiteAsker
	if line := a.record("Safari", notchSiteOK, ""); !strings.Contains(line, "Safari says which page it is on (Automation is allowed)") {
		t.Fatalf("a first answer that works is written once: %q", line)
	}
	if line := a.record("Safari", notchSiteOK, ""); line != "" {
		t.Fatalf("a second answer that works writes nothing: %q", line)
	}
	line := a.record("Google Chrome", notchSiteDenied, "")
	if !strings.Contains(line, "Google Chrome did not say") || !strings.Contains(line, "-1743") {
		t.Fatalf("line %q", line)
	}
	if again := a.record("Google Chrome", notchSiteDenied, ""); again != "" {
		t.Fatalf("the same reason again writes nothing: %q", again)
	}
	if line := a.record("Google Chrome", notchSiteTimeout, ""); !strings.Contains(line, "in time") {
		t.Fatalf("line %q", line)
	}
	if line := a.record("Google Chrome", notchSiteOK, ""); !strings.Contains(line, "again") {
		t.Fatalf("line %q", line)
	}
	if line := a.record("Google Chrome", notchSiteOther, "exit 1: a"); !strings.Contains(line, "(exit 1: a)") {
		t.Fatalf("a new failure is written with its detail: %q", line)
	}
	if line := a.record("Google Chrome", notchSiteOther, "exit 1: b"); line != "" {
		t.Fatalf("another detail of the same reason is the same state: %q", line)
	}
}

func TestNotchSiteAskerLongTimeIsSpentAfterTwoTimeouts(t *testing.T) {
	var a notchSiteAsker
	for i := 0; i < notchSiteLongAsks; i++ {
		if a.timeout("Arc") != notchSiteFirstAsk {
			t.Fatalf("question %d should still have the long time", i+1)
		}
		a.record("Arc", notchSiteTimeout, "")
	}
	if a.timeout("Arc") != notchSiteAsk {
		t.Fatal("a browser that keeps timing out must not keep the long time")
	}
	// A refusal is an answer to the consent window: nothing left to wait for.
	a.record("Vivaldi", notchSiteDenied, "")
	if a.timeout("Vivaldi") != notchSiteAsk {
		t.Fatal("after a refusal, the short time")
	}
	// Not asked yet (-1744) is no answer: the window may still come.
	a.record("Brave Browser", notchSiteConsent, "")
	if a.timeout("Brave Browser") != notchSiteFirstAsk {
		t.Fatal("before any answer, the long time")
	}
}

// A slow first question to one browser never holds up another's.
func TestNotchSiteInFlightIsPerBrowser(t *testing.T) {
	var f notchSiteInFlight
	if !f.try("Google Chrome") {
		t.Fatal("a free browser")
	}
	if f.try("google chrome") {
		t.Fatal("one question to a browser at a time")
	}
	if !f.try("Safari") {
		t.Fatal("Chrome's question must not hold up Safari's")
	}
	f.done("Google Chrome")
	if !f.try("Google Chrome") {
		t.Fatal("its turn was given back")
	}
}

// A browser that answered before and is now slow keeps the site it said for
// the same page for a moment while it is asked again; for another page, or
// once the moment is over, its name is shown. The Mac run of 18 December
// 2026: one slow answer from Chrome dropped the site at once.
func TestNotchSiteKeepHoldsTheSiteThroughASlowAnswer(t *testing.T) {
	if notchSiteAsk < 3*time.Second {
		t.Errorf("a browser that answered before has %v to answer", notchSiteAsk)
	}
	var k notchSiteKeep
	at := time.Now()
	if show, again, _ := k.settle("Google Chrome", "Inbox", "mail.example.com", notchSiteOK, at); show != "mail.example.com" || again {
		t.Fatalf("an answer: %q, again %v", show, again)
	}
	show, again, line := k.settle("Google Chrome", "Inbox", "", notchSiteTimeout, at.Add(time.Second))
	if show != "mail.example.com" || !again {
		t.Fatalf("a slow answer for the same page: %q, again %v", show, again)
	}
	if line == "" || strings.Contains(line, "mail.example") {
		t.Errorf("the line: %q", line)
	}
	if _, _, line := k.settle("google chrome", "Inbox", "", notchSiteTimeout, at.Add(5*time.Second)); line != "" {
		t.Errorf("said twice: %q", line)
	}
	if show, _, _ := k.settle("Google Chrome", "Inbox", "", notchSiteTimeout, at.Add(5*time.Second)); show != "mail.example.com" {
		t.Errorf("within the grace: %q", show)
	}
	// The grace runs from the first slow answer, not from each.
	if show, _, _ := k.settle("Google Chrome", "Inbox", "", notchSiteTimeout, at.Add(1*time.Second+notchSiteGrace)); show != "" {
		t.Errorf("after the grace: %q", show)
	}
	// An answer starts it all again.
	k.settle("Google Chrome", "Inbox", "mail.example.com", notchSiteOK, at.Add(20*time.Second))
	if show, _, _ := k.settle("Google Chrome", "Inbox", "", notchSiteTimeout, at.Add(21*time.Second)); show != "mail.example.com" {
		t.Errorf("after a new answer: %q", show)
	}
	// Another page: the site was for the one before. Asked again a few times.
	for i := 1; i <= notchSiteSlowTries+1; i++ {
		show, again, _ := k.settle("Google Chrome", "Bank - Login", "", notchSiteTimeout, at.Add(22*time.Second))
		if show != "" {
			t.Fatalf("another page kept the site before it: %q", show)
		}
		if again != (i <= notchSiteSlowTries) {
			t.Errorf("slow answer %d for one page: again %v", i, again)
		}
	}
	// Another browser has its own.
	if show, _, _ := k.settle("Safari", "Inbox", "", notchSiteTimeout, at.Add(23*time.Second)); show != "" {
		t.Errorf("Safari kept Chrome's site: %q", show)
	}
	// A browser that says why it will not say keeps nothing.
	k.settle("Arc", "Docs", "docs.example.com", notchSiteOK, at)
	k.settle("Arc", "Docs", "", notchSiteNoWindow, at.Add(time.Second))
	if show, _, _ := k.settle("Arc", "Docs", "", notchSiteTimeout, at.Add(2*time.Second)); show != "" {
		t.Errorf("kept after a no-window answer: %q", show)
	}
}

// The Mac's where, which cannot be built here, settles every answer through
// the keep.
func TestNotchMacWhereSettlesThroughTheKeep(t *testing.T) {
	raw, err := os.ReadFile("notch_where_darwin.go")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), "site, again, line = darwinSiteKept.settle(app, asked, site, reason, time.Now())") {
		t.Error("notch_where_darwin.go does not settle its answers through darwinSiteKept")
	}
}
