package main

// Asking a browser on the Mac which page it is on, and saying in the log why
// it would not say.
//
// The Mac asks the browser over Apple events (osascript, notch_where_darwin.go).
// Every way that fails used to come back as "", so a browser that Jarvis is
// not allowed to ask, one with no window, one that took too long and one that
// is not running all showed the browser's name and nothing in the log (the
// Mac audit of December 2026: Chrome showed "Google Chrome" and no one could
// tell why). Here the failure is told apart from what osascript said, and
// written once each time it changes for that browser. Only the reason and the
// browser's name are written: never an address.
//
// The first question to a browser may put macOS's own "Jarvis wants to
// control ..." window in front of the person, and osascript waits for the
// answer. So until a browser has answered once, it is given long enough to
// read that window and answer (notchSiteFirstAsk); after that, a short time.
// The question is always asked off the poll (darwinWhereSite), so a long wait
// holds nothing up.

import (
	"fmt"
	"regexp"
	"strings"
	"sync"
	"time"
)

const (
	// Until a browser has answered once: long enough for the consent window.
	notchSiteFirstAsk = 30 * time.Second
	// After a browser has answered.
	notchSiteAsk = 1500 * time.Millisecond
)

// notchSiteFail is why a browser did not say which page it is on.
type notchSiteFail uint8

const (
	notchSiteOK notchSiteFail = iota
	// Jarvis may not send it Apple events (-1743, errAEEventNotPermitted):
	// the Automation permission was refused, or was given to another
	// signature of Jarvis (an ad hoc rebuild loses it).
	notchSiteDenied
	// macOS would have to ask the person first and was told not to (-1744).
	notchSiteConsent
	// It took longer than it was given.
	notchSiteTimeout
	// It has no window, or no tab (-1728, -1719).
	notchSiteNoWindow
	// It is not running (-600).
	notchSiteNotRunning
	// Anything else: the exit code and what osascript said are kept.
	notchSiteOther
)

func (f notchSiteFail) String() string {
	switch f {
	case notchSiteOK:
		return "answers"
	case notchSiteDenied:
		return "Jarvis is not allowed to ask it (Automation permission denied, -1743; System Settings, Privacy & Security, Automation)"
	case notchSiteConsent:
		return "macOS has not asked the person yet whether Jarvis may ask it (-1744)"
	case notchSiteTimeout:
		return "it did not answer in time"
	case notchSiteNoWindow:
		return "it has no window or tab to ask about"
	case notchSiteNotRunning:
		return "it is not running"
	case notchSiteOther:
		return "osascript failed"
	}
	return ""
}

// notchSiteURLish is anything that looks like an address, kept out of the log.
var notchSiteURLish = regexp.MustCompile(`[A-Za-z][A-Za-z0-9+.-]*://\S*`)

// notchSiteClassify tells why osascript did not answer. timedOut: it was
// stopped at its deadline. exitCode: its exit code, or -1 when it did not
// run at all. stderr: what it said. detail is only for notchSiteOther: the
// exit code and a trimmed stderr with any address taken out.
func notchSiteClassify(timedOut bool, exitCode int, stderr string) (reason notchSiteFail, detail string) {
	if timedOut {
		return notchSiteTimeout, ""
	}
	has := func(parts ...string) bool {
		for _, p := range parts {
			if strings.Contains(stderr, p) {
				return true
			}
		}
		return false
	}
	switch {
	case has("(-1743)", "Not authorized to send Apple events", "Not authorised to send Apple events"):
		return notchSiteDenied, ""
	case has("(-1744)"):
		return notchSiteConsent, ""
	case has("(-600)", "isn't running", "isn’t running", "is not running"):
		return notchSiteNotRunning, ""
	case has("(-1728)", "(-1719)"):
		return notchSiteNoWindow, ""
	}
	said := notchSiteURLish.ReplaceAllString(stderr, "<address>")
	said = strings.Join(strings.Fields(said), " ")
	if r := []rune(said); len(r) > 160 {
		said = string(r[:160]) + "..."
	}
	if said == "" {
		return notchSiteOther, fmt.Sprintf("exit %d", exitCode)
	}
	return notchSiteOther, fmt.Sprintf("exit %d: %s", exitCode, said)
}

// notchSiteAsker remembers, per browser, whether it has ever answered and how
// its last question went.
type notchSiteAsker struct {
	mu       sync.Mutex
	answered map[string]bool
	last     map[string]string // the last reason written, per browser
}

// timeout is how long the next question to app may take.
func (a *notchSiteAsker) timeout(app string) time.Duration {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.answered[notchAppKey(app)] {
		return notchSiteAsk
	}
	return notchSiteFirstAsk
}

// record takes how a question went and gives the line to log, or "" when it
// went as the one before it did for this browser. A first answer that works
// writes nothing; an answer after a failure says it answers again.
func (a *notchSiteAsker) record(app string, reason notchSiteFail, detail string) string {
	key := notchAppKey(app)
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.answered == nil {
		a.answered, a.last = map[string]bool{}, map[string]string{}
	}
	if reason == notchSiteOK {
		a.answered[key] = true
	}
	// The state is the reason alone: an "other" whose message differs each
	// time is still the one state, and is written once.
	state := reason.String()
	prev, seen := a.last[key]
	a.last[key] = state
	if prev == state || (!seen && reason == notchSiteOK) {
		return ""
	}
	if reason == notchSiteOK {
		return fmt.Sprintf("[notch] where: %s says which page it is on again", app)
	}
	if detail != "" {
		state += " (" + detail + ")"
	}
	return fmt.Sprintf("[notch] where: %s did not say which page it is on: %s. Its name is shown instead", app, state)
}
