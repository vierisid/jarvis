package main

// What the Mac's where does with a browser's answer (notch_where_darwin.go),
// kept apart from the platform calls so that it is built and tested
// everywhere: the Mac half is only compiled in CI.

import (
	"fmt"
	"log"
	"sync"
	"time"
)

// notchMacSite is what an answer about the page in front comes to.
type notchMacSite struct {
	front    notchFront
	siteIcon []byte // the site's own icon to show, nil for the browser's
	ask      bool   // the site is to be asked for its own icon
	// What icon goes up and why, for the page-change line (never a site).
	kind string
}

// notchMacSiteSettle takes the front as it stands, the site's icon shown
// now, what the browser said (said, "" when it did not), the icon this
// machine has for it (had), the site settled on (notchSiteKeep.settle), and
// keep: the browser ran out its time for this page and is asked again, so
// what is shown stays as it is meanwhile, the title judged as well
// (SiteOld) when the site was read for an earlier page. Until December 2026
// a slow answer for a new page dropped the site and its icon at once: the
// browser's icon came up on every page Chrome was slow to name, though a new
// title alone keeps both until the site is read.
func notchMacSiteSettle(front notchFront, siteIcon []byte, said string, had []byte, site string, keep bool, fail notchSiteFail, never []string) notchMacSite {
	if keep {
		out := notchMacSite{front: front, siteIcon: siteIcon}
		switch {
		case front.Site == "":
			out.kind = "browser icon (the browser was slow to say the page; asked again)"
		case siteIcon != nil:
			out.kind = "icon as before (the browser was slow to say the page; the site before is kept while it is asked again)"
		default:
			out.kind = "browser icon (the browser was slow to say the page; the site before is kept while it is asked again)"
		}
		return out
	}
	if site == "" || front.Site != site {
		siteIcon = nil
	}
	if site == said && had != nil {
		siteIcon = had
	}
	front.Site, front.SiteOld = site, false
	looking := site != "" && notchLookFor(front, never) == notchLooking
	out := notchMacSite{front: front}
	switch {
	case site == "" && fail == notchSiteOK:
		out.kind = "browser icon (the page is not a site: a page of the browser, a search, a file)"
	case site == "" && fail == notchSiteTimeout:
		out.kind = "browser icon (the browser did not say the page in time, and is not asked again for it)"
	case site == "":
		out.kind = "browser icon (the browser did not say the page: " + notchSiteFailShort(fail) + ")"
	case !looking:
		out.kind = "no icon (looking away)"
	case siteIcon != nil && had != nil && site == said:
		out.kind = "icon from cache"
	case siteIcon != nil:
		out.kind = "icon as before"
	default:
		out.ask = true
		out.kind = "browser icon (the site is asked for its own)"
	}
	if looking {
		out.siteIcon = siteIcon
	}
	return out
}

// notchSiteFailShort is a reason a browser did not say its page, in a few words.
func notchSiteFailShort(f notchSiteFail) string {
	switch f {
	case notchSiteDenied:
		return "not allowed (Automation)"
	case notchSiteConsent:
		return "macOS has not asked the person yet"
	case notchSiteTimeout:
		return "too slow"
	case notchSiteNoWindow:
		return "no window or tab"
	case notchSiteNotRunning:
		return "not running"
	}
	return "osascript failed"
}

// How often each kind of page-change line may be written: a few dozen kinds
// at most, so a day of browsing writes some hundreds of lines, not thousands.
const notchPageLineEvery = time.Minute

// notchPageLines writes the line said each time the page in front is
// settled (an answer from the browser, a site icon that came), at most once
// per notchPageLineEvery for each kind, with how many like it were not
// written since. Never a site, an address or a title: the kind of icon that
// went up, why, and how long the browser took.
type notchPageLines struct {
	mu   sync.Mutex
	last map[string]time.Time
	held map[string]int
	out  func(string) // nil: the log
}

// say gives the line for kind, or "" when one of that kind was written less
// than notchPageLineEvery before now, and writes it.
func (p *notchPageLines) say(kind, detail string, now time.Time) string {
	p.mu.Lock()
	if p.last == nil {
		p.last, p.held = map[string]time.Time{}, map[string]int{}
	}
	if at, ok := p.last[kind]; ok && now.Sub(at) < notchPageLineEvery {
		p.held[kind]++
		p.mu.Unlock()
		return ""
	}
	held := p.held[kind]
	p.last[kind], p.held[kind] = now, 0
	out := p.out
	p.mu.Unlock()
	line := "[notch] where: page changed: " + kind
	if detail != "" {
		line += "; " + detail
	}
	if held > 0 {
		line += fmt.Sprintf(" (%d more like it since the last one)", held)
	}
	if out != nil {
		out(line)
	} else {
		log.Print(line)
	}
	return line
}

// notchAnsweredIn says how long a browser took, for the page-change line.
func notchAnsweredIn(app string, took time.Duration, fail notchSiteFail) string {
	if fail == notchSiteTimeout {
		return fmt.Sprintf("%s did not answer in %.1f s", app, took.Seconds())
	}
	return fmt.Sprintf("%s answered in %.1f s", app, took.Seconds())
}

// notchMacAway is the site icon of the browser the person last left, kept
// for when that browser (the same process) comes back to the front. Its
// site is not kept: until the browser says its page again the site is not
// known, and nothing that judges by the site (the list, a bank, the brain's
// "arrived") is told an old one. Only the picture stays up meanwhile, as it
// does through a new title; an answer then sets it or takes it down
// (notchMacSiteSettle).
type notchMacAway struct {
	pid  int
	icon []byte
}

// swap is an app coming to the front (toPid) in place of fromPid, which
// showed fromIcon (nil: no site icon). It gives the site icon to show for
// the app now in front until its site is read.
func (a *notchMacAway) swap(fromPid int, fromIcon []byte, toPid int) []byte {
	if toPid == 0 {
		return nil
	}
	if fromPid == toPid {
		// The same app said again (it was activated anew): nothing changed.
		return fromIcon
	}
	if fromIcon != nil {
		a.pid, a.icon = fromPid, fromIcon
	}
	if a.pid == toPid {
		return a.icon
	}
	return nil
}
