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
	// After a browser has answered, or once the long time is spent. Chrome
	// under load took longer than 1.5 s (the Mac run of 18 December 2026),
	// and each of those dropped the site to the browser's name.
	notchSiteAsk = 3 * time.Second
	// A question that ran out its time, for the same browser and the same
	// page (title) as the last answer: that answer is kept this long while
	// the browser is asked again, instead of dropping to its name at once.
	notchSiteGrace = 10 * time.Second
	// Questions in a row that ran out their time for one page, each asked
	// again a moment later: after these, it waits for the next page.
	notchSiteSlowTries = 3
	// How many questions to a browser that never answered may run out the
	// long time. A browser that hangs, or a consent window nobody answers,
	// must not cost 30 s a question for good.
	notchSiteLongAsks = 2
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
	// The person's answer to the consent window is known: allowed (it
	// answered) or refused (-1743). Either way there is no window to wait for.
	decided  map[string]bool
	timedOut map[string]int    // questions that ran out the long time, per browser
	last     map[string]string // the last reason written, per browser
}

// timeout is how long the next question to app may take: long while a
// consent window may be up (never answered, nothing decided, and fewer than
// notchSiteLongAsks long questions already ran out), short otherwise.
func (a *notchSiteAsker) timeout(app string) time.Duration {
	key := notchAppKey(app)
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.answered[key] || a.decided[key] || a.timedOut[key] >= notchSiteLongAsks {
		return notchSiteAsk
	}
	return notchSiteFirstAsk
}

// record takes how a question went and gives the line to log, or "" when it
// went as the one before it did for this browser. A first answer that works
// is written once; an answer after a failure says it answers again.
func (a *notchSiteAsker) record(app string, reason notchSiteFail, detail string) string {
	key := notchAppKey(app)
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.answered == nil {
		a.answered, a.decided, a.timedOut, a.last = map[string]bool{}, map[string]bool{}, map[string]int{}, map[string]string{}
	}
	switch reason {
	case notchSiteOK:
		a.answered[key], a.decided[key] = true, true
	case notchSiteDenied:
		a.decided[key] = true
	case notchSiteTimeout:
		a.timedOut[key]++
	}
	// The state is the reason alone: an "other" whose message differs each
	// time is still the one state, and is written once.
	state := reason.String()
	prev, seen := a.last[key]
	a.last[key] = state
	if prev == state {
		return ""
	}
	// The first answer is written too, once: without it a log in which a
	// browser never failed could not tell "it answers" from "it was never
	// asked" (the Mac run of 17 December 2026, Chrome showing its own icon).
	if reason == notchSiteOK && !seen {
		return fmt.Sprintf("[notch] where: %s says which page it is on (Automation is allowed); its site's own icon is shown when the site has one", app)
	}
	if reason == notchSiteOK {
		return fmt.Sprintf("[notch] where: %s says which page it is on again", app)
	}
	if detail != "" {
		state += " (" + detail + ")"
	}
	return fmt.Sprintf("[notch] where: %s did not say which page it is on: %s. Its name is shown instead", app, state)
}

// notchSiteInFlight is which browsers are being asked now: one question to
// a browser at a time, and a slow one to one browser (a consent window that
// waits on the person) never holds up another's.
type notchSiteInFlight struct {
	mu  sync.Mutex
	now map[string]bool
}

// try takes app's turn, and reports whether it was free.
func (f *notchSiteInFlight) try(app string) bool {
	key := notchAppKey(app)
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.now == nil {
		f.now = map[string]bool{}
	}
	if f.now[key] {
		return false
	}
	f.now[key] = true
	return true
}

// done gives app's turn back.
func (f *notchSiteInFlight) done(app string) {
	f.mu.Lock()
	delete(f.now, notchAppKey(app))
	f.mu.Unlock()
}

// notchSiteKeep is, per browser, the last site it said and for which page
// (title), so that one slow answer does not drop the site: a browser that
// answered before and now ran out its time keeps the site it said for the
// same page for notchSiteGrace while it is asked again.
type notchSiteKeep struct {
	mu   sync.Mutex
	last map[string]*notchSiteLast
	said bool
}

type notchSiteLast struct {
	title, site string    // the last answer, and the title it was read for
	until       time.Time // set at the first slow answer after it: kept until then
	slowTitle   string    // the page the slow answers in a row were for
	slow        int
}

// settle takes how a question about the page titled title went (site: what
// it said, when reason is notchSiteOK) and gives the site to show, whether
// to ask again in a moment, and a line to log (once a run, never a site).
func (k *notchSiteKeep) settle(app, title, site string, reason notchSiteFail, now time.Time) (show string, again bool, line string) {
	key := notchAppKey(app)
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.last == nil {
		k.last = map[string]*notchSiteLast{}
	}
	l := k.last[key]
	if l == nil {
		l = &notchSiteLast{}
		k.last[key] = l
	}
	switch reason {
	case notchSiteOK:
		*l = notchSiteLast{title: title, site: site}
		return site, false, ""
	case notchSiteTimeout:
	default:
		// It said why it will not say (no window, not allowed): nothing kept.
		*l = notchSiteLast{}
		return "", false, ""
	}
	if l.slowTitle != title {
		l.slowTitle, l.slow = title, 0
	}
	l.slow++
	again = l.slow <= notchSiteSlowTries
	if l.site != "" && l.title == title {
		if l.until.IsZero() {
			l.until = now.Add(notchSiteGrace)
		}
		if now.Before(l.until) {
			if !k.said {
				k.said = true
				line = fmt.Sprintf("[notch] where: %s was slow to say which page it is on; the site it said for this same page is kept for up to %s while it is asked again. Said once a run", app, notchSiteGrace)
			}
			return l.site, true, line
		}
	}
	return "", again, ""
}
