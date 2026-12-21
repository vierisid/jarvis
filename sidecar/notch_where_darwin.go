//go:build darwin

package main

// Where the person is, on the Mac: heard from the system, not asked for.
//
// NOT YET RUN. Written alongside the Windows part on a machine that cannot
// build for macOS; GitHub's Mac job compiles it. It is to be tried by hand in
// pass 14 with everything else on the Mac.
//
// NSWorkspace says the moment another app comes to the front. A password
// field is known by the system's own "secure input" state, which every
// password field turns on. The front window's title comes from the window
// list and is only there when the person has allowed screen recording: with
// no title a bank's page is not recognised, and that is said in the notch's
// document as a limit of the Mac until it is tried.

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Cocoa -framework Carbon -framework CoreGraphics

#import <Cocoa/Cocoa.h>
#import <Carbon/Carbon.h>
#include <stdlib.h>
#include <string.h>

extern void goNotchWhereFront(char *name, char *bundle, int pid, void *png, int pngLen);

static id jarvisWhereObserver = nil;

// The app's icon, drawn at 32 points into a PNG.
static NSData *jarvis_where_icon(NSRunningApplication *app) {
	NSImage *icon = app.icon;
	if (icon == nil) return nil;
	NSBitmapImageRep *rep = [[NSBitmapImageRep alloc]
		initWithBitmapDataPlanes:NULL pixelsWide:32 pixelsHigh:32 bitsPerSample:8 samplesPerPixel:4
		hasAlpha:YES isPlanar:NO colorSpaceName:NSCalibratedRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
	if (rep == nil) return nil;
	NSGraphicsContext *context = [NSGraphicsContext graphicsContextWithBitmapImageRep:rep];
	if (context == nil) return nil;
	[NSGraphicsContext saveGraphicsState];
	[NSGraphicsContext setCurrentContext:context];
	[icon drawInRect:NSMakeRect(0, 0, 32, 32) fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1.0];
	[NSGraphicsContext restoreGraphicsState];
	return [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
}

static void jarvis_where_report(NSRunningApplication *app) {
	if (app == nil) return;
	// This program coming to the front (the notch's text field) is not
	// somewhere the person went.
	if (app.processIdentifier == [[NSProcessInfo processInfo] processIdentifier]) return;
	NSString *name = app.localizedName ?: @"";
	NSString *bundle = app.bundleIdentifier ?: @"";
	NSData *png = jarvis_where_icon(app);
	goNotchWhereFront((char *)name.UTF8String, (char *)bundle.UTF8String, (int)app.processIdentifier,
		(void *)png.bytes, (int)png.length);
}

static void jarvis_where_start(void) {
	dispatch_async(dispatch_get_main_queue(), ^{
		if (jarvisWhereObserver != nil) return;
		NSNotificationCenter *center = [[NSWorkspace sharedWorkspace] notificationCenter];
		jarvisWhereObserver = [center addObserverForName:NSWorkspaceDidActivateApplicationNotification
			object:nil queue:[NSOperationQueue mainQueue] usingBlock:^(NSNotification *note) {
				jarvis_where_report(note.userInfo[NSWorkspaceApplicationKey]);
			}];
		jarvis_where_report([[NSWorkspace sharedWorkspace] frontmostApplication]);
	});
}

// The notch is off: NSWorkspace is no longer listened to. Queued on the
// main thread after the start, so the two keep their order.
static void jarvis_where_stop(void) {
	dispatch_async(dispatch_get_main_queue(), ^{
		if (jarvisWhereObserver == nil) return;
		[[[NSWorkspace sharedWorkspace] notificationCenter] removeObserver:jarvisWhereObserver];
		jarvisWhereObserver = nil;
	});
}

// 1 while a password field has the keyboard anywhere on the system.
static int jarvis_where_secure_input(void) {
	return IsSecureEventInputEnabled() ? 1 : 0;
}

// Seconds since the keyboard or the mouse was last touched.
static double jarvis_where_idle_seconds(void) {
	return CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateCombinedSessionState, kCGAnyInputEventType);
}

// The title of the front window of a process, for the caller to free, or
// NULL when the system will not say (no screen recording permission).
// The frontmost window of the process that has a name: a browser puts small
// windows with none in front of its own (Chrome's link bubble at the bottom
// of the page and its loading line, a tab's hover card, the address bar's
// suggestions). Taking the first window whatever it was read each of them as
// a new page with no title, a page change and one more question to the
// browser each time the pointer crossed a link.
static char *jarvis_where_title(int pid) {
	@autoreleasepool {
		CFArrayRef list = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID);
		if (list == NULL) return NULL;
		char *out = NULL;
		for (NSDictionary *info in (__bridge NSArray *)list) {
			if ([info[(__bridge NSString *)kCGWindowOwnerPID] intValue] != pid) continue;
			if ([info[(__bridge NSString *)kCGWindowLayer] intValue] != 0) continue;
			NSString *name = info[(__bridge NSString *)kCGWindowName];
			if (name == nil || name.length == 0) continue;
			out = strdup(name.UTF8String);
			break;
		}
		CFRelease(list);
		return out;
	}
}
*/
import "C"

import (
	"bytes"
	"context"
	"errors"
	"log"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unsafe"
)

// The app in front, as NSWorkspace last said, and who is told.
var (
	darwinWhere      atomic.Pointer[NotchWhere]
	darwinWhereMu    sync.Mutex
	darwinWhereFront notchFront
	darwinWherePid   int
	darwinWhereIcon  []byte
	// The site's own icon, while the site it was read for is still the one
	// in front (same app, same title). The poll hands the notch an icon each
	// time anything changes (a password field, the title): it used to be the
	// app's icon every time, so the site's icon was replaced by the
	// browser's at the first such change and not put back until the next
	// title change.
	darwinWhereSiteIcon []byte
)

// How each browser is asked which page its front window is on. The names are
// written here, not taken from the system, so nothing that came from outside
// is ever put into a script. Firefox has no such question to answer. The
// first time a browser is asked, the Mac asks the person whether Jarvis may
// (the Automation permission): that question is given notchSiteFirstAsk to be
// answered, and the setup can ask it beforehand (setup_permissions_darwin.go).
var darwinSiteScripts = map[string]string{
	"safari":         `tell application "Safari" to get URL of front document`,
	"google chrome":  `tell application "Google Chrome" to get URL of active tab of front window`,
	"microsoft edge": `tell application "Microsoft Edge" to get URL of active tab of front window`,
	"brave browser":  `tell application "Brave Browser" to get URL of active tab of front window`,
	"vivaldi":        `tell application "Vivaldi" to get URL of active tab of front window`,
	"chromium":       `tell application "Chromium" to get URL of active tab of front window`,
	"arc":            `tell application "Arc" to get URL of active tab of front window`,
}

// darwinSiteAsked is how each browser's questions have gone (notch_site_ask.go).
var darwinSiteAsked notchSiteAsker

// darwinBrowserSite is the site a browser's front window is on, or "". Only
// the site is kept of what the browser answers (notch_site.go). Why a browser
// did not answer is written in the log once each time it changes. On a
// goroutine of its own (darwinWhereSite): the first question can wait for
// the person to answer macOS's consent window.
func darwinBrowserSite(app string) (string, notchSiteFail, time.Duration) {
	script, ok := darwinSiteScripts[notchAppKey(app)]
	if !ok {
		return "", notchSiteOther, 0
	}
	ctx, cancel := context.WithTimeout(context.Background(), darwinSiteAsked.timeout(app))
	defer cancel()
	cmd := exec.CommandContext(ctx, "osascript", "-e", script)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	began := time.Now()
	out, err := cmd.Output()
	took := time.Since(began)
	reason, detail := notchSiteOK, ""
	if err != nil {
		code := -1
		var exit *exec.ExitError
		if errors.As(err, &exit) {
			code = exit.ExitCode()
		}
		reason, detail = notchSiteClassify(ctx.Err() == context.DeadlineExceeded, code, stderr.String())
		if code == -1 && reason == notchSiteOther {
			// It did not run at all: what Go says is about osascript, not a page.
			detail = "osascript did not run: " + err.Error()
		}
	}
	if line := darwinSiteAsked.record(app, reason, detail); line != "" {
		log.Print(line)
	}
	if err != nil {
		return "", reason, took
	}
	return notchSiteOf(strings.TrimSpace(string(out))), notchSiteOK, took
}

// How long after an answer read for an older title the site is asked again.
const darwinSiteAgainAfter = time.Second

var (
	darwinSiteIcons     *notchSiteIcons
	darwinSiteIconsOnce sync.Once
	// Said once a run: a site's icon was shown (the log's proof that the
	// whole way, Automation to the icon, works).
	darwinSiteIconShown sync.Once
	// Which browsers are being asked now: per browser, so a first question
	// that waits on a consent window never holds up another browser.
	darwinSiteAsking notchSiteInFlight
	// The last site each browser said, kept a moment through a slow answer.
	darwinSiteKept notchSiteKeep
	// The page-change lines, a few at most (notch_where_mac.go).
	darwinPageLines notchPageLines
	// The site icon of the browser last left, for when it comes back. Under
	// darwinWhereMu.
	darwinWhereAway notchMacAway
)

// darwinWhereSite asks the browser in front for its site, in the background,
// and tells w when it differs from what was known. The site's own icon is
// shown when this machine has it; otherwise the site is asked for it once.
func darwinWhereSite(w *NotchWhere, app string) {
	// Stopped (the notch is off): a site icon that came in late asks nothing.
	if darwinWhere.Load() != w {
		return
	}
	// A browser the person said never to watch is not asked where it is.
	if !notchIsBrowser(app) || notchNeverHasApp(w.Never(), app) || !darwinSiteAsking.try(app) {
		return
	}
	// The title the site is read for: an answer read while the page changed
	// is not kept for the newer page, and a retitle that came while this
	// question was out (and so asked nothing) is asked for again here.
	darwinWhereMu.Lock()
	asked := darwinWhereFront.Title
	darwinWhereMu.Unlock()
	go func() {
		again := false
		defer func() {
			darwinSiteAsking.done(app)
			if again {
				// A moment later, not at once: on a page whose title keeps
				// changing (a countdown, an unread count) every answer is for
				// an older title, and the browser would be asked without a
				// pause. Meanwhile the title is judged as well (SiteOld).
				time.AfterFunc(darwinSiteAgainAfter, func() { darwinWhereSite(w, app) })
			}
		}()
		site, reason, took := darwinBrowserSite(app)
		darwinSiteIconsOnce.Do(func() {
			darwinSiteIcons = newNotchSiteIcons(filepath.Join(homeDir(), ".jarvis", "site-icons"))
		})
		// Read before the lock: it may read the disk.
		said, had := site, []byte(nil)
		if site != "" {
			had = darwinSiteIcons.Have(site)
		}
		never := w.Never()
		darwinWhereMu.Lock()
		if darwinWhereFront.App != app {
			darwinWhereMu.Unlock()
			return // another app came to the front meanwhile
		}
		if darwinWhereFront.Title != asked {
			darwinWhereMu.Unlock()
			again = true
			return // the page changed meanwhile: its site is asked for again
		}
		// A slow answer for the page a site was said for keeps that site a
		// moment, and the browser is asked again (notchSiteKeep). A slow
		// answer for a new page keeps what is shown while it is asked again
		// (notchMacSiteSettle).
		var line string
		site, again, line = darwinSiteKept.settle(app, asked, site, reason, time.Now())
		keep := reason == notchSiteTimeout && site == "" && again
		front, icon := darwinWhereFront, darwinWhereIcon
		// The icon goes with the site, and is set with it, at once: the
		// browser's icon is never put back between the two for a site whose
		// own icon is kept. The same site keeps the icon it had; one just
		// said takes the one kept on this machine.
		settled := notchMacSiteSettle(front, darwinWhereSiteIcon, said, had, site, keep, reason, never)
		front, siteIcon := settled.front, settled.siteIcon
		darwinWhereFront = front
		darwinWhereSiteIcon = siteIcon
		darwinWhereMu.Unlock()
		if line != "" {
			log.Print(line)
		}
		kind := settled.kind
		if siteIcon != nil {
			icon = siteIcon
			darwinSiteIconShown.Do(func() {
				log.Printf("[notch] where: a site's own icon is shown in place of the browser's")
			})
		} else if settled.ask {
			kind = "browser icon, " + darwinSiteIcons.Ask(site, func() { darwinWhereSiteIconCame(w, app, site) })
		}
		darwinPageLines.say(kind, notchAnsweredIn(app, took, reason), time.Now())
		w.SetFront(front, icon)
	}()
}

// darwinWhereSiteIconCame is a site's icon fetched: shown at once if that
// site is still the one in front, without asking the browser again (each
// question is one more chance of a slow answer).
func darwinWhereSiteIconCame(w *NotchWhere, app, site string) {
	if darwinWhere.Load() != w {
		return
	}
	icon := darwinSiteIcons.Have(site)
	if icon == nil {
		return
	}
	never := w.Never()
	darwinWhereMu.Lock()
	front := darwinWhereFront
	if front.App != app || front.Site != site || notchLookFor(front, never) != notchLooking {
		darwinWhereMu.Unlock()
		darwinPageLines.say("icon fetched, not shown (another page, app or look is in front now)", "", time.Now())
		return
	}
	darwinWhereSiteIcon = icon
	darwinWhereMu.Unlock()
	darwinPageLines.say("icon fetched", "", time.Now())
	darwinSiteIconShown.Do(func() {
		log.Printf("[notch] where: a site's own icon is shown in place of the browser's")
	})
	w.SetFront(front, icon)
}

// notchWhereFrontChanged is NSWorkspace saying another app is in front.
func notchWhereFrontChanged(name, bundle string, pid int, icon []byte) {
	w := darwinWhere.Load()
	if w == nil {
		return
	}
	// What the list holds is the app's own name: "TextEdit", "Safari".
	front := notchFront{App: name, Name: name}
	if front.App == "" {
		front.App = bundle
	}
	darwinWhereMu.Lock()
	front.Password = darwinWhereFront.Password
	// A browser back in front keeps its site's icon up until its site is
	// read again, as a new title does (notchMacAway): until December 2026
	// the browser's icon came up each time the person came back to it, and
	// stayed while the browser was slow to say its page.
	siteIcon := darwinWhereAway.swap(darwinWherePid, darwinWhereSiteIcon, pid)
	if !notchIsBrowser(front.App) {
		siteIcon = nil // a number used again by another program
	}
	darwinWhereFront, darwinWherePid, darwinWhereIcon = front, pid, icon
	darwinWhereSiteIcon = siteIcon
	darwinWhereMu.Unlock()
	if siteIcon != nil {
		w.SetFront(front, siteIcon)
	} else {
		w.SetFront(front, icon)
	}
	darwinWhereSite(w, front.App)
}

func platformNotchWhereStart(w *NotchWhere) (stop func()) {
	darwinWhere.Store(w)
	C.jarvis_where_start()
	quit := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		ticker := time.NewTicker(500 * time.Millisecond)
		defer ticker.Stop()
		beats := 0
		for {
			select {
			case <-quit:
				return
			case <-ticker.C:
			}
			beats++
			// Read before the lock, as darwinWhereSite does.
			never := w.Never()
			w.SetStill(float64(C.jarvis_where_idle_seconds())*1000 >= notchStillMs)
			password := C.jarvis_where_secure_input() == 1
			darwinWhereMu.Lock()
			front, pid, icon := darwinWhereFront, darwinWherePid, darwinWhereIcon
			changed := front.Password != password
			retitled := false
			front.Password = password
			// The title once a second: another tab or page changes it with no word from the system.
			if beats%2 == 0 && pid != 0 {
				title := ""
				if raw := C.jarvis_where_title(C.int(pid)); raw != nil {
					title = C.GoString(raw)
					C.free(unsafe.Pointer(raw))
				}
				if title != front.Title {
					front.Title = title
					// Another page. Until its site is read, the site read
					// for the page before and that site's icon stay: most
					// new pages are on the same site, and putting the
					// browser's icon up meanwhile made it flicker, or stay
					// when the answer was slow. The title is judged as well
					// meanwhile (SiteOld).
					front.SiteOld = front.Site != ""
					changed = true
					retitled = true
				}
			}
			darwinWhereFront = front
			// Looking away (a password, a bank by its title, the list): a
			// site's icon kept through the new title, or from before the
			// browser was left, is let go. The next answer for a page that
			// is looked at sets it again.
			if notchLookFor(front, never) != notchLooking {
				darwinWhereSiteIcon = nil
			}
			if darwinWhereSiteIcon != nil {
				icon = darwinWhereSiteIcon
			}
			darwinWhereMu.Unlock()
			if changed && front.App != "" {
				w.SetFront(front, icon)
			}
			// Another title in a browser is another page, and may be another site.
			if retitled {
				darwinWhereSite(w, front.App)
			}
		}
	}()
	// The stop waits for the poll to end and takes the app-switch observer
	// away (session: with the notch off nothing here runs). A site still
	// being asked of a browser ends by its own deadline and tells a where
	// that no longer says anything.
	var once sync.Once
	return func() {
		once.Do(func() {
			close(quit)
			<-done
			darwinWhere.CompareAndSwap(w, nil)
			C.jarvis_where_stop()
			// Nothing heard before the stop is said after the next start:
			// the start reports the app in front again.
			darwinWhereMu.Lock()
			darwinWhereFront, darwinWherePid, darwinWhereIcon, darwinWhereSiteIcon = notchFront{}, 0, nil, nil
			darwinWhereAway = notchMacAway{}
			darwinWhereMu.Unlock()
		})
	}
}
