//go:build darwin

package main

// The notch's keys on macOS: an event tap.
//
// Written alongside the Windows hook on a machine that cannot build for
// macOS. It has run on a real Mac once: on 19 November 2026, in the sixth run
// written down in docs/notch/README.md, the tap went in and the keys were
// watched with it. What it does with Esc has never been tried by a person:
// kept from the app in front while the notch has something on, let through
// while the notch is out of sight (NotchService.setHidden) or its page has
// stopped answering (notch_pulse.go). Nor has jarvis_notch_tap_hold.
//
// A tap, because the keys are pairs of modifiers held and let go, and because
// Esc has to be kept from the app in front while the notch has something on.
// A global key monitor (hotkeys_darwin.go) can do neither: it hears key-downs
// only and cannot keep a key. docs/PEBBLE_HOTKEYS.md weighs a tap against that
// monitor for an ordinary hotkey and rejects it; this is the case it does not
// cover, and docs/notch/README.md says what the tap may look at.
//
// Two taps, on the input thread (notch_input_darwin.go). One only listens, for
// the modifiers and for a key pressed with one held: no key ever waits on it.
// The other is active and sees keys going down and up, and is in use only
// while an Esc could be kept (notch_keys_esc.go): a sheet claims Esc, a
// second Esc would make "twice", a taken Esc is still down, or a line is
// being drawn. So typing can wait on Jarvis only while a sheet holds Esc.
// Should the system refuse a tap that only listens, the first is an active
// tap that keeps nothing, as before. Both need the Accessibility permission,
// which the app already asks for in its setup; whether the one that only
// listens wants Input Monitoring as well has never been seen. Nothing here
// asks for a permission on purpose, but making a tap that only listens may
// itself make macOS show its Input Monitoring prompt: never seen either.
//
// Without the permission the keys are not dead: the two pairs are read by
// looking at the keyboard's state instead, which any program may do
// (notch_keys_poll.go has why, and what that cannot do). The third run on a
// real Mac, 19 November 2026, is why: the permission was on in the list and
// macOS did not honour it.
//
// Most of the deciding whether to wake Go at all is done in C, because a tap
// sees every key pressed on the machine: plain typing, with no Ctrl, Option or
// Cmd down, never crosses into Go. What does cross is a change of modifiers,
// Esc, and a key pressed while a modifier is held, and of that last only the
// fact, never the key.

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Cocoa -framework ApplicationServices -framework Security

#import <Cocoa/Cocoa.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Security/Security.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <libproc.h>

extern int goNotchKey(int kind, int mods);

static CFMachPortRef jarvis_notch_tap = NULL;
static CFRunLoopSourceRef jarvis_notch_tap_source = NULL;
// Held off because the main thread stands still (jarvis_notch_tap_hold).
// While it is, the tap is not switched on. Written under notchTapMu, read by
// the tap, which takes no lock.
static _Atomic int jarvis_notch_tap_held = 0;

// The same bits as notchMods in notch_keys.go.
static int jarvis_notch_mods(CGEventFlags flags) {
    int mods = 0;
    if (flags & kCGEventFlagMaskControl) mods |= 1;
    if (flags & kCGEventFlagMaskAlternate) mods |= 2;
    if (flags & kCGEventFlagMaskCommand) mods |= 4;
    if (flags & kCGEventFlagMaskShift) mods |= 8;
    return mods;
}

// kind: 0 modifiers changed, 1 Esc down, 2 Esc up, 3 another key down,
// 4 the tap was switched off by the system and is back (forget every key),
// 5 Esc repeating while held (the Esc tap only), 6 a change of modifiers
// another program posted, dropped (for the log only; Go feeds it to nothing).
static CGEventRef jarvis_notch_tap_callback(CGEventTapProxy proxy, CGEventType type, CGEventRef event, void* info) {
    if (type == kCGEventTapDisabledByTimeout || type == kCGEventTapDisabledByUserInput) {
        if (jarvis_notch_tap != NULL && !jarvis_notch_tap_held) CGEventTapEnable(jarvis_notch_tap, true);
        goNotchKey(4, 0);
        return event;
    }
    // A key a program posted is not a key a person pressed, and only a person
    // talks to the notch: Jarvis itself presses keys in other apps. Events from
    // the keyboard carry no process id; posted ones carry the poster's.
    // This stays: no program may start talking. A posted change of the
    // modifiers from a program other than Jarvis is only told to Go, which
    // writes it in the log when it held the talk pair.
    int64_t poster = CGEventGetIntegerValueField(event, kCGEventSourceUnixProcessID);
    if (poster != 0) {
        if (type == kCGEventFlagsChanged && poster != (int64_t)getpid()) {
            goNotchKey(6, jarvis_notch_mods(CGEventGetFlags(event)));
        }
        return event;
    }
    CGEventFlags flags = CGEventGetFlags(event);
    int mods = jarvis_notch_mods(flags);
    if (type == kCGEventFlagsChanged) {
        goNotchKey(0, mods);
        return event;
    }
    if (type != kCGEventKeyDown) return event;
    int64_t code = CGEventGetIntegerValueField(event, kCGKeyboardEventKeycode);
    if (code == 53) {
        // Esc on its own is the Esc tap's (below), which is in only while it
        // could be kept. With a modifier it is somebody's shortcut, as for
        // any key, and is never kept.
        if (mods != 0) goNotchKey(3, mods);
        return event;
    }
    // Any other key: only its going down matters, and only while Ctrl, Option
    // or Cmd is held (it makes the modifiers somebody's shortcut). Plain
    // typing goes straight on, unseen by Go.
    if ((flags & (kCGEventFlagMaskControl | kCGEventFlagMaskAlternate | kCGEventFlagMaskCommand)) != 0) {
        goNotchKey(3, mods);
    }
    return event;
}

// Whether the keys' tap only listens (1) or is an active tap because the
// system refused one that only listens (0).
static _Atomic int jarvis_notch_tap_listens = 0;

// Returns 1 when the tap is in, 0 when the system refused it. On the input
// thread only: a tap is served by the run loop of the thread that makes it.
// A tap that only listens: no key ever waits on it. Should the system refuse
// that (it may want a permission of its own, Input Monitoring, beside
// Accessibility), an active tap that keeps nothing, as before.
static int jarvis_notch_tap_start(void) {
    if (jarvis_notch_tap != NULL) return 1;
    CGEventMask mask = CGEventMaskBit(kCGEventFlagsChanged) | CGEventMaskBit(kCGEventKeyDown);
    CFMachPortRef tap = CGEventTapCreate(kCGSessionEventTap, kCGHeadInsertEventTap, kCGEventTapOptionListenOnly,
        mask, jarvis_notch_tap_callback, NULL);
    jarvis_notch_tap_listens = tap != NULL ? 1 : 0;
    if (tap == NULL) {
        tap = CGEventTapCreate(kCGSessionEventTap, kCGHeadInsertEventTap, kCGEventTapOptionDefault,
            mask, jarvis_notch_tap_callback, NULL);
    }
    if (tap == NULL) return 0;
    CFRunLoopSourceRef source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0);
    if (source == NULL) {
        CFRelease(tap);
        return 0;
    }
    jarvis_notch_tap = tap;
    jarvis_notch_tap_source = source;
    // On the input thread's run loop (notch_input_darwin.go), not the main
    // thread's: a key must not wait while the window is busy.
    CFRunLoopAddSource(CFRunLoopGetCurrent(), source, kCFRunLoopCommonModes);
    CGEventTapEnable(tap, jarvis_notch_tap_held ? false : true);
    return 1;
}

// The Esc tap: an active tap on keys going down and up, in only while an Esc
// could be kept from the app in front (notch_keys_esc.go): the page claims
// it, a second Esc would make "twice", a taken Esc is still down, or a line
// is being drawn. While it is in, every key goes through it, so it is in for
// no longer than that; plain typing is passed on at once in C.
static CFMachPortRef jarvis_notch_esc_tap = NULL;
static CFRunLoopSourceRef jarvis_notch_esc_source = NULL;
// Wanted, as the input thread last made it. Read by the tap.
static _Atomic int jarvis_notch_esc_wanted = 0;

static CGEventRef jarvis_notch_esc_callback(CGEventTapProxy proxy, CGEventType type, CGEventRef event, void* info) {
    if (type == kCGEventTapDisabledByTimeout || type == kCGEventTapDisabledByUserInput) {
        if (jarvis_notch_esc_tap != NULL && jarvis_notch_esc_wanted && !jarvis_notch_tap_held) CGEventTapEnable(jarvis_notch_esc_tap, true);
        goNotchKey(4, 0);
        return event;
    }
    if (type != kCGEventKeyDown && type != kCGEventKeyUp) return event;
    if (CGEventGetIntegerValueField(event, kCGKeyboardEventKeycode) != 53) return event;
    if (CGEventGetIntegerValueField(event, kCGEventSourceUnixProcessID) != 0) return event;
    int mods = jarvis_notch_mods(CGEventGetFlags(event));
    // Esc repeating while held: kept only if the Esc it repeats was taken
    // (kind 5). An Esc held since before the claim is not a fresh one.
    if (type == kCGEventKeyDown && CGEventGetIntegerValueField(event, kCGKeyboardEventAutorepeat) != 0) {
        return goNotchKey(5, mods) ? NULL : event;
    }
    // Esc. The only key that is ever kept from the app in front.
    return goNotchKey(type == kCGEventKeyDown ? 1 : 2, mods) ? NULL : event;
}

// Puts the Esc tap in or takes it out of use. 1 when it is as asked, 0 when
// the system refused it. On the input thread only. Made the first time it is
// wanted, then only switched.
static int jarvis_notch_esc_set(int on) {
    jarvis_notch_esc_wanted = on;
    if (jarvis_notch_esc_tap == NULL) {
        if (!on) return 1;
        CGEventMask mask = CGEventMaskBit(kCGEventKeyDown) | CGEventMaskBit(kCGEventKeyUp);
        CFMachPortRef tap = CGEventTapCreate(kCGSessionEventTap, kCGHeadInsertEventTap, kCGEventTapOptionDefault,
            mask, jarvis_notch_esc_callback, NULL);
        if (tap == NULL) return 0;
        CFRunLoopSourceRef source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0);
        if (source == NULL) {
            CFRelease(tap);
            return 0;
        }
        jarvis_notch_esc_tap = tap;
        jarvis_notch_esc_source = source;
        CFRunLoopAddSource(CFRunLoopGetCurrent(), source, kCFRunLoopCommonModes);
    }
    CGEventTapEnable(jarvis_notch_esc_tap, (on && !jarvis_notch_tap_held) ? true : false);
    return 1;
}

static int jarvis_notch_tap_listens_only(void) {
    return jarvis_notch_tap_listens;
}

// The keyboard right now, asked of the system and not heard from it: which
// modifiers are down, how many keys have gone down since the system started,
// and whether Esc is down. The keyboard itself only (the HID state), so a key
// Jarvis presses in another app is not taken for the person's. None of the
// three needs a permission, and none says which key was typed.
static void jarvis_notch_keys_now(int* mods, unsigned int* downs, int* esc) {
    *mods = jarvis_notch_mods(CGEventSourceFlagsState(kCGEventSourceStateHIDSystemState));
    *downs = (unsigned int)CGEventSourceCounterForEventType(kCGEventSourceStateHIDSystemState, kCGEventKeyDown);
    *esc = CGEventSourceKeyState(kCGEventSourceStateHIDSystemState, (CGKeyCode)53) ? 1 : 0;
}

// What macOS makes of this program, for one line in the log. A permission that
// is on in System Settings and not honoured (the third run on a real Mac) can
// only be told apart from one that was never given by what is written here:
// who macOS takes the program for, whether its signature holds for the program
// as it runs, and what each permission answers when asked without prompting.
//
// out: "<bundle id>|<signed as>|<signature flags, hex>|<0 when the signature holds, else the system's code>"
static void jarvis_notch_self(char* out, int n) {
    if (n <= 0) return;
    out[0] = 0;
    @autoreleasepool {
        NSString* bundle = [[NSBundle mainBundle] bundleIdentifier];
        NSString* signedAs = @"?";
        unsigned int flags = 0;
        int holds = -1;
        SecCodeRef me = NULL;
        if (SecCodeCopySelf(kSecCSDefaultFlags, &me) == errSecSuccess && me != NULL) {
            holds = (int)SecCodeCheckValidity(me, kSecCSDefaultFlags, NULL);
            SecStaticCodeRef onDisk = NULL;
            if (SecCodeCopyStaticCode(me, kSecCSDefaultFlags, &onDisk) == errSecSuccess && onDisk != NULL) {
                CFDictionaryRef info = NULL;
                if (SecCodeCopySigningInformation(onDisk, kSecCSSigningInformation, &info) == errSecSuccess && info != NULL) {
                    NSDictionary* d = (__bridge NSDictionary*)info;
                    id name = d[(__bridge NSString*)kSecCodeInfoIdentifier];
                    if ([name isKindOfClass:[NSString class]]) signedAs = [(NSString*)name copy];
                    id f = d[(__bridge NSString*)kSecCodeInfoFlags];
                    if ([f isKindOfClass:[NSNumber class]]) flags = [(NSNumber*)f unsignedIntValue];
                    CFRelease(info);
                }
                CFRelease(onDisk);
            }
            CFRelease(me);
        }
        snprintf(out, (size_t)n, "%s|%s|%x|%d", bundle != nil ? bundle.UTF8String : "none", signedAs.UTF8String, flags, holds);
    }
}

// Each permission's answer when asked without prompting. 1 yes, 0 no.
static void jarvis_notch_permissions(int* ax, int* listen, int* post, int* screen) {
    *ax = AXIsProcessTrusted() ? 1 : 0;
    *listen = CGPreflightListenEventAccess() ? 1 : 0;
    *post = CGPreflightPostEventAccess() ? 1 : 0;
    *screen = CGPreflightScreenCaptureAccess() ? 1 : 0;
}

// Holds the tap off, or lets it go again. For the one case where the main
// thread stands still: the tap's thread can wait a moment for it
// (lookMac.Own), and a tap that is not served keeps every key on the machine
// waiting. It only tells the system, so it is safe from any thread; the
// pulse's goroutine calls it, not the input thread.
static void jarvis_notch_tap_hold(int hold) {
    jarvis_notch_tap_held = hold;
    CFMachPortRef tap = jarvis_notch_tap;
    if (tap != NULL) CGEventTapEnable(tap, hold ? false : true);
    CFMachPortRef esc = jarvis_notch_esc_tap;
    if (esc != NULL) CGEventTapEnable(esc, (!hold && jarvis_notch_esc_wanted) ? true : false);
}

static void jarvis_notch_tap_drop(CFMachPortRef tap, CFRunLoopSourceRef source) {
    if (tap != NULL) CGEventTapEnable(tap, false);
    if (source != NULL) {
        CFRunLoopRemoveSource(CFRunLoopGetCurrent(), source, kCFRunLoopCommonModes);
        CFRelease(source);
    }
    if (tap != NULL) {
        CFMachPortInvalidate(tap);
        CFRelease(tap);
    }
}

// Other programs' ACTIVE taps that see modifier changes (a tap that only
// listens cannot hold a key, so it is left out), for the log: one line each,
// "pid<TAB>average usec<TAB>worst usec<TAB>name", the name the app's own
// (never a path). Returns how many were written. Any thread.
static int jarvis_notch_other_taps(char* out, int n) {
    if (n <= 0) return 0;
    out[0] = 0;
    uint32_t count = 0;
    if (CGGetEventTapList(0, NULL, &count) != kCGErrorSuccess || count == 0) return 0;
    if (count > 256) count = 256;
    CGEventTapInformation* taps = calloc(count, sizeof *taps);
    if (taps == NULL) return 0;
    if (CGGetEventTapList(count, taps, &count) != kCGErrorSuccess) {
        free(taps);
        return 0;
    }
    pid_t me = getpid();
    int used = 0, found = 0;
    @autoreleasepool {
        for (uint32_t i = 0; i < count; i++) {
            CGEventTapInformation* t = &taps[i];
            if (!t->enabled) continue;
            if (t->options != kCGEventTapOptionDefault) continue;
            if ((t->eventsOfInterest & CGEventMaskBit(kCGEventFlagsChanged)) == 0) continue;
            if (t->tappingProcess == me) continue;
            char name[128];
            name[0] = 0;
            NSRunningApplication* app = [NSRunningApplication runningApplicationWithProcessIdentifier:t->tappingProcess];
            NSString* localized = app != nil ? app.localizedName : nil;
            if (localized != nil && localized.UTF8String != NULL) {
                snprintf(name, sizeof name, "%s", localized.UTF8String);
            } else if (proc_name(t->tappingProcess, name, (uint32_t)sizeof name) <= 0) {
                name[0] = 0;
            }
            int w = snprintf(out + used, (size_t)(n - used), "%d\t%.0f\t%.0f\t%s\n",
                (int)t->tappingProcess, (double)t->avgUsecLatency, (double)t->maxUsecLatency, name);
            if (w < 0 || w >= n - used) break;
            used += w;
            found++;
        }
    }
    free(taps);
    return found;
}

// This program's own taps, for the log: one line each,
// "enabled<TAB>listens<TAB>event mask<TAB>average usec". Any thread.
static void jarvis_notch_own_taps(char* out, int n) {
    if (n <= 0) return;
    out[0] = 0;
    uint32_t count = 0;
    if (CGGetEventTapList(0, NULL, &count) != kCGErrorSuccess || count == 0) return;
    if (count > 256) count = 256;
    CGEventTapInformation* taps = calloc(count, sizeof *taps);
    if (taps == NULL) return;
    if (CGGetEventTapList(count, taps, &count) != kCGErrorSuccess) {
        free(taps);
        return;
    }
    pid_t me = getpid();
    int used = 0;
    for (uint32_t i = 0; i < count; i++) {
        CGEventTapInformation* t = &taps[i];
        if (t->tappingProcess != me) continue;
        int w = snprintf(out + used, (size_t)(n - used), "%d\t%d\t%llu\t%.0f\n",
            t->enabled ? 1 : 0, t->options == kCGEventTapOptionListenOnly ? 1 : 0,
            (unsigned long long)t->eventsOfInterest, (double)t->avgUsecLatency);
        if (w < 0 || w >= n - used) break;
        used += w;
    }
    free(taps);
}

// Takes both taps out. On the input thread only.
static void jarvis_notch_tap_stop(void) {
    CFMachPortRef tap = jarvis_notch_tap;
    CFRunLoopSourceRef source = jarvis_notch_tap_source;
    jarvis_notch_tap = NULL;
    jarvis_notch_tap_source = NULL;
    jarvis_notch_tap_drop(tap, source);
    CFMachPortRef esc = jarvis_notch_esc_tap;
    CFRunLoopSourceRef escSource = jarvis_notch_esc_source;
    jarvis_notch_esc_tap = NULL;
    jarvis_notch_esc_source = NULL;
    jarvis_notch_esc_wanted = 0;
    jarvis_notch_tap_drop(esc, escSource);
}
*/
import "C"

import (
	"context"
	"log"
	"os"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unsafe"
)

// The keyboard the tap feeds. One notch per process, so one of these.
var notchTapKeyboard atomic.Pointer[notchKeyboard]

// notchTapHeld: the tap is held off (notchKeysTapHold), and the watchdog
// leaves the keys alone meanwhile: the hold puts them right when it ends.
var notchTapHeld atomic.Bool

// notchKeysWatchdogStart runs, beside the tap, the watchdog that lets keys
// go when the tap missed their release (notch_keyboard.go), and the
// heartbeat of the tap's thread. The watchdog looks only while the keys
// believe a modifier is down, and sleeps otherwise; both end when the tap is
// no longer this keyboard's (stopped, or refused). The function it returns
// ends them and waits.
func notchKeysWatchdogStart(kb *notchKeyboard) (stop func()) {
	quit := make(chan struct{})
	done := make(chan struct{})
	ours := func() bool { return notchTapKeyboard.Load() == kb }
	go func() {
		defer close(done)
		var w notchKeysWatchdog
		for {
			if believed, _ := kb.believed(); believed == 0 {
				// Nothing down: nothing to let go. Asleep until something is.
				w = notchKeysWatchdog{}
				select {
				case <-quit:
					return
				case <-kb.downs:
				}
				continue
			}
			select {
			case <-quit:
				return
			case <-time.After(notchKeysWatchdogEvery):
			}
			if !ours() {
				return
			}
			if notchTapHeld.Load() {
				w = notchKeysWatchdog{}
				continue
			}
			var mods, esc C.int
			var downs C.uint
			C.jarvis_notch_keys_now(&mods, &downs, &esc)
			// The letting go runs on the tap's own thread, in order with
			// what the tap delivers.
			kb.watchdogStep(&w, time.Now(), notchMods(mods), notchKeysHardware, notchInput.Do)
		}
	}()
	beatDone := make(chan struct{})
	go func() {
		defer close(beatDone)
		notchInputHeartbeat(quit, ours)
	}()
	var once sync.Once
	return func() {
		once.Do(func() {
			close(quit)
			<-done
			<-beatDone
		})
	}
}

// How often the tap's thread is checked, and how long it may take to run a
// job before that is said.
const (
	notchInputBeatEvery = time.Second
	notchInputBeatLimit = 3 * time.Second
)

// notchInputHeartbeat puts a job on the tap's thread once a second and says
// when one has waited longer than notchInputBeatLimit: the main thread has
// the pulse, and nothing else watches this one. A thread that stands still
// serves no tap, and the keys hear nothing.
func notchInputHeartbeat(quit <-chan struct{}, ours func() bool) {
	var beat notchBeat
	ticker := time.NewTicker(notchInputBeatEvery)
	defer ticker.Stop()
	for {
		select {
		case <-quit:
			return
		case now := <-ticker.C:
			if !ours() {
				return
			}
			post, late := beat.tick(now, notchInputBeatLimit)
			if post {
				notchInput.Do(func() {
					if beat.ran() {
						log.Printf("[notch] keys: the taps' thread runs again")
					}
				})
			}
			if late > 0 {
				stacks := "(not written again so soon: see the last time)"
				if notchDumps.allow(now) {
					stacks = string(notchAllStacks())
				}
				log.Printf("[notch] keys: the taps' thread has not run for %v: no tap is served, and the keys hear nothing. Every goroutine:\n%s", late.Round(time.Second), stacks)
				notchLogOwnTaps("the taps' thread stands still")
			}
		}
	}
}

// notchLogOwnTaps writes this program's taps as the system lists them:
// which is on, which only listens, how slow each is.
func notchLogOwnTaps(when string) {
	buf := make([]byte, 4096)
	C.jarvis_notch_own_taps((*C.char)(unsafe.Pointer(&buf[0])), C.int(len(buf)))
	log.Print(notchOwnTapsLine(when, notchParseOwnTaps(C.GoString((*C.char)(unsafe.Pointer(&buf[0]))))))
}

// notchTapMu is held while the tap is put in, taken out, or held off, so that
// it is not taken out from under a goroutine that is holding it off. Put in
// and taken out on the input thread, held off by the pulse's goroutine. The
// tap itself never takes it, and nothing that holds it waits for anything.
var notchTapMu sync.Mutex

// notchTapSeen is what the tap's callback hands to Go. It reports whether to
// keep the key from the app in front.
func notchTapSeen(kind, mods int) bool {
	kb := notchTapKeyboard.Load()
	if kb == nil {
		return false
	}
	// What the keyboard did (kind 0 counts itself in tapModifiers); not the
	// system switching the tap off (4) nor a change a program posted (6).
	if kind == 1 || kind == 2 || kind == 3 || kind == 5 {
		kb.tapEvents.Add(1)
	}
	switch kind {
	case 0:
		// Checked against the keyboard once the tap is known to run behind
		// (notchKeyboard.tapModifiers).
		return kb.tapModifiers(notchMods(mods), notchKeysHardware)
	case 1:
		return kb.key(notchKeyEscDown, notchMods(mods))
	case 2:
		return kb.key(notchKeyEscUp, notchMods(mods))
	case 3:
		return kb.key(notchKeyOther, notchMods(mods))
	case 4:
		// The system switched the tap off for a while: keys came and went
		// unseen, so none can be taken as still down. A filter that holds
		// the keys too long is one way that happens: who filters them is
		// written down again (at most once a minute), off this thread.
		kb.reset()
		go notchLogOtherTaps(false)
	case 5:
		return kb.escRepeat()
	case 6:
		// Dropped by the tap: only written down (notchKeyboard.posted).
		kb.posted(notchMods(mods), notchKeysHardware)
	}
	return false
}

// notchKeysHardware is the keyboard's own state, which no program can post
// (the HID state): for putting the keys right after a program posted the
// pair's release (notchKeyboard.posted).
func notchKeysHardware() (notchMods, bool, bool) {
	var mods, esc C.int
	var downs C.uint
	C.jarvis_notch_keys_now(&mods, &downs, &esc)
	return notchMods(mods), esc != 0, true
}

// notchKeysTapHold holds the keyboard tap off while the main thread stands
// still, and lets it go when it runs again (platformNotchInputStalled). Keys
// came and went unseen meanwhile, so afterwards the keyboard is asked what
// is down now and only what differs is put right (notchKeyboard.resync): a
// hold that was not needed does not end somebody's talking.
func notchKeysTapHold(hold bool) {
	notchTapHeld.Store(hold)
	notchTapMu.Lock()
	C.jarvis_notch_tap_hold(boolToCInt(hold))
	notchTapMu.Unlock()
	if hold {
		return
	}
	if kb := notchTapKeyboard.Load(); kb != nil {
		var mods, esc C.int
		var downs C.uint
		C.jarvis_notch_keys_now(&mods, &downs, &esc)
		kb.resync(notchMods(mods), esc != 0)
	}
}

// platformNotchKeysAvailable says how the keys can be watched here: with the
// tap when the Accessibility permission is given, and by looking at the
// keyboard's state when it is not. Either way the two pairs work. It never
// prompts.
func platformNotchKeysAvailable() string {
	if !setupAXTrusted() {
		return notchKeysPairs
	}
	return notchKeysWatch
}

// notchAXAsked is set once this process has asked macOS for the Accessibility
// permission.
var notchAXAsked atomic.Bool

// notchPermWatchOnce starts the watch for the answer once in the life of the
// program.
var notchPermWatchOnce sync.Once

// How often the answer is looked for. The screen's answer costs a small
// program of its own each time (notchScreenAllowedFresh).
const notchPermLookEvery = 3 * time.Second

// notchAskForPermissions asks macOS for the two permissions the notch cannot
// do without, once each in the life of the program and only as the app it
// is, and then watches for the answer (notch_perms.go).
//
// Asking is how an app gets into the list where a permission is given. The
// notch never asked: it left that to the first-launch screen
// (setup_onboarding.go), which an install by scripts/notch/try.sh never
// shows. So on the fifth run on a real Mac (19 November 2026) the person
// went to System Settings to give it by hand, chose Jarvis, and Jarvis did
// not appear in the list at all. macOS shows its own window for each, with a
// button that opens the list; nothing of the notch's is added.
//
// A program that is not an app is not asked for: the permission would be
// offered to whatever started it (permissions_rpc.go has the same rule).
func notchAskForPermissions() {
	if !setupProcessBundled() {
		return
	}
	if !setupAXTrusted() && notchAXAsked.CompareAndSwap(false, true) {
		setupRequestPermission("accessibility")
		log.Printf("[notch] macOS was asked for the Accessibility permission, so that Jarvis is in its list " +
			"(System Settings, Privacy & Security, Accessibility; newer versions of macOS call the list Device Control and Data Access)")
	}
	if !setupScreenAllowed() && screenAsked.CompareAndSwap(false, true) {
		setupRequestPermission("screen")
		log.Printf("[notch] macOS was asked for the Screen Recording permission, so that Jarvis is in its list " +
			"(System Settings, Privacy & Security, Screen & System Audio Recording)")
	}
	notchPermWatchOnce.Do(notchWatchPermissions)
}

// notchWatchPermissions watches for what macOS allows since the start, and
// starts the app again when it is time (notch_perms.go says when). What was
// given takes effect only in a program that starts with it.
func notchWatchPermissions() {
	w := newNotchPermWatcher(notchPermState{Accessibility: setupAXTrusted(), Screen: setupScreenAllowed()})
	if !w.needed() {
		return
	}
	go func() {
		until := time.Now().Add(notchPermWatchFor)
		for time.Now().Before(until) {
			time.Sleep(notchPermLookEvery)
			// The screen's answer is fixed for the life of a program, so it is
			// asked of a new one each time, until it is yes.
			now := notchPermState{Accessibility: setupAXTrusted(), Screen: w.last.Screen || notchScreenAllowedFresh()}
			if !w.seen(now, time.Now()) {
				continue
			}
			log.Printf("[notch] macOS now allows Jarvis more than when it started (Accessibility: %v, Screen Recording: %v): "+
				"starting again, so that it takes effect", w.last.Accessibility, w.last.Screen)
			client := trayClientDarwin
			if client == nil {
				log.Printf("[notch] could not start again by itself: quit Jarvis and start it again")
				return
			}
			if err := client.Restart(); err != nil {
				log.Printf("[notch] could not start again by itself (%v): quit Jarvis and start it again", err)
			}
			return
		}
	}()
}

// The name a program of this app is started under to answer one question
// about a permission and end (platformPermissionProbe).
const notchProbeEnv = "JARVIS_PERMISSION_PROBE"

// notchScreenAllowedFresh asks whether macOS lets Jarvis see the screen, of a
// program that has only just started: this one's answer does not change while
// it runs. The program is this app's own, started for the one question, and
// macOS counts it as Jarvis.
func notchScreenAllowedFresh() bool {
	exe, err := os.Executable()
	if err != nil {
		return false
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, exe)
	cmd.Env = append(os.Environ(), notchProbeEnv+"=screen")
	out, err := cmd.Output()
	return err == nil && strings.TrimSpace(string(out)) == "yes"
}

// platformPermissionProbe answers the one question and says the program is
// done, when it was started for that. Called first thing in main.
func platformPermissionProbe() bool {
	if os.Getenv(notchProbeEnv) != "screen" {
		return false
	}
	if setupScreenAllowed() {
		os.Stdout.WriteString("yes")
	} else {
		os.Stdout.WriteString("no")
	}
	return true
}

// How often the keyboard is looked at without the tap. A tap of a pair lasts
// a tenth of a second or so; this sees each key of it go down and come up.
const notchKeysLookEvery = 8 * time.Millisecond

// platformNotchKeysStart starts the watch on the keyboard: the tap when it is
// allowed, else the looking. The function it returns ends it.
func platformNotchKeysStart(kb *notchKeyboard) (stop func(), err error) {
	// On a goroutine: checking the signature reads the whole program from disk.
	go notchLogMacPermissions()
	notchAskForPermissions()
	if !setupAXTrusted() {
		notchKeysWithoutTapSaid()
		return notchKeysLookStart(kb), nil
	}
	// The tap is put in on the input thread, and this comes back at once: it
	// is called on the main thread, which must never wait for the input
	// thread (a tap there can wait a moment for the main thread). Should the
	// system refuse the tap, the keyboard's state is looked at instead, from
	// there.
	notchTapKeyboard.Store(kb)
	// The Esc tap follows the keyboard's word on whether an Esc could be kept
	// (notch_keys_esc.go): each time that may change, the input thread looks.
	settle := &notchInputSettle{q: notchInput}
	settle.settle = func() { notchKeysEscSettle(kb, settle) }
	ask := settle.Ask
	kb.escHook.Store(&ask)
	notchTapEsc.Store(settle)
	var look func() // the looking, when the tap was refused; input thread only
	// The watchdog and the heartbeat beside the tap (notchKeysWatchdogStart):
	// the watchdog only lets keys go, and only while the keys believe one is
	// down; both end if the tap is refused. And this program's own taps are
	// written down at the first talk and after each correction.
	kb.onFirstTalk = func() { notchLogOwnTaps("first talk") }
	kb.onCorrected = func() { go notchLogOwnTaps("after the watchdog let keys go") }
	watchdogStop := notchKeysWatchdogStart(kb)
	notchInput.Do(func() {
		if notchTapKeyboard.Load() != kb {
			// Stopped before it was put in.
			return
		}
		notchTapMu.Lock()
		in := C.jarvis_notch_tap_start() != 0
		notchTapMu.Unlock()
		if in {
			go notchLogOtherTaps(true)
			if C.jarvis_notch_tap_listens_only() == 0 {
				log.Printf("[notch] keys: the system refused a tap that only listens; the keys are heard by a tap that keeps nothing but Esc, as before")
			}
			settle.Ask()
			return
		}
		notchTapKeyboard.CompareAndSwap(kb, nil)
		log.Printf("[notch] keys: the system refused the keyboard tap although the Accessibility permission is given")
		notchKeysWithoutTapSaid()
		look = notchKeysLookStart(kb)
	})
	var once sync.Once
	return func() {
		once.Do(func() {
			// From here the tap feeds this keyboard nothing, whenever the
			// input thread gets to taking it out.
			notchTapKeyboard.CompareAndSwap(kb, nil)
			kb.escHook.Store(nil)
			notchTapEsc.CompareAndSwap(settle, nil)
			// Off the main thread's way: it only waits for its own goroutine.
			go watchdogStop()
			notchInput.Do(func() {
				notchTapMu.Lock()
				C.jarvis_notch_tap_stop()
				notchTapMu.Unlock()
				if look != nil {
					// Ending the looking waits for its goroutine: not here,
					// where every tap waits with it.
					go look()
				}
			})
		})
	}, nil
}

// notchTapEsc is the look at the Esc tap of the keyboard the tap feeds, for
// the look on the pointer to ask when a line begins or ends
// (notchKeysEscAsk).
var notchTapEsc atomic.Pointer[notchInputSettle]

// notchKeysEscAsk asks the input thread to look at the Esc tap again. Never
// waits.
func notchKeysEscAsk() {
	if s := notchTapEsc.Load(); s != nil {
		s.Ask()
	}
}

// notchEscRefusedSaid: the system's refusal of the Esc tap is said once.
var notchEscRefusedSaid atomic.Bool

// notchKeysEscSettle puts the Esc tap in use while an Esc could be kept and
// out of use otherwise, on the input thread. When the answer can change by
// itself (a lease running out, the window for a second Esc closing), it asks
// again then.
func notchKeysEscSettle(kb *notchKeyboard, settle *notchInputSettle) {
	if notchTapKeyboard.Load() != kb {
		// Stopped: its stop takes the tap out. A later keyboard's tap is not
		// this one's to switch.
		return
	}
	on, again := kb.escTap()
	notchTapMu.Lock()
	set := C.jarvis_notch_esc_set(boolToCInt(on)) != 0
	notchTapMu.Unlock()
	if !set && on && notchEscRefusedSaid.CompareAndSwap(false, true) {
		log.Printf("[notch] keys: the system refused the tap that keeps Esc from the app in front; Esc goes to the app, and the notch does not hear it")
	}
	if again > 0 {
		time.AfterFunc(again, settle.Ask)
	}
}

// notchKeysWithoutTapSaid says in the log what the keys can do without the tap.
func notchKeysWithoutTapSaid() {
	log.Printf("[notch] keys: without the Accessibility permission the two pairs are read from the keyboard's state. " +
		"Esc is heard and not kept from the app in front, and drawing round a thing needs the permission " +
		"(System Settings, Privacy & Security, Accessibility; newer versions of macOS call the list Device Control and Data Access), then Jarvis started again")
}

// notchKeysLookStart feeds the keyboard from looks at its state, on a
// goroutine of its own. The function it returns ends it and waits for it.
func notchKeysLookStart(kb *notchKeyboard) (stop func()) {
	quit := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		ticker := time.NewTicker(notchKeysLookEvery)
		defer ticker.Stop()
		var poll notchKeyPoll
		last := time.Now()
		for {
			select {
			case <-quit:
				return
			case now := <-ticker.C:
				// The machine slept, or this was held up: what the keyboard did
				// meanwhile was not seen, so no key can be taken as still down.
				if now.Sub(last) > time.Second {
					poll.reset()
					kb.reset()
				}
				last = now
				var mods, esc C.int
				var downs C.uint
				C.jarvis_notch_keys_now(&mods, &downs, &esc)
				for _, e := range poll.step(notchKeyLook{Mods: notchMods(mods), Downs: uint32(downs), Esc: esc != 0}) {
					kb.key(e.Kind, e.Mods)
				}
			}
		}
	}()
	var once sync.Once
	return func() {
		once.Do(func() {
			close(quit)
			<-done
		})
	}
}

// notchOtherTapsLooked keeps the listing of other programs' taps to the
// start of each watch, and once a minute at most otherwise.
var notchOtherTapsLooked notchOtherTapsGate

// notchLogOtherTaps writes which other apps filter the modifier keys, and
// warns of one slow enough that the talk keys may not be heard
// (notch_keys_taps.go). start: the watch has just begun.
func notchLogOtherTaps(start bool) {
	if !notchOtherTapsLooked.due(time.Now(), start) {
		return
	}
	buf := make([]byte, 16384)
	C.jarvis_notch_other_taps((*C.char)(unsafe.Pointer(&buf[0])), C.int(len(buf)))
	for _, line := range notchOtherTapLines(notchParseOtherTaps(C.GoString((*C.char)(unsafe.Pointer(&buf[0]))))) {
		log.Print(line)
	}
}

// notchLogMacPermissions writes what macOS makes of this program: one line,
// once for each time the keys are started.
func notchLogMacPermissions() {
	buf := make([]byte, 512)
	C.jarvis_notch_self((*C.char)(unsafe.Pointer(&buf[0])), C.int(len(buf)))
	parts := strings.SplitN(C.GoString((*C.char)(unsafe.Pointer(&buf[0]))), "|", 4)
	for len(parts) < 4 {
		parts = append(parts, "?")
	}
	var ax, listen, post, screen C.int
	C.jarvis_notch_permissions(&ax, &listen, &post, &screen)
	yes := func(v C.int) string {
		if v != 0 {
			return "yes"
		}
		return "no"
	}
	holds := "holds"
	if parts[3] != "0" {
		holds = "does NOT hold (the system's code " + parts[3] + ")"
	}
	log.Printf("[notch] to macOS this program is %q, signed as %q (flags %s); its signature %s as it runs. "+
		"Accessibility: %s. Hearing keys: %s. Pressing keys: %s. Screen recording: %s.",
		parts[0], parts[1], parts[2], holds, yes(ax), yes(listen), yes(post), yes(screen))
}
