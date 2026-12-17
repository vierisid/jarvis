//go:build darwin

package main

// The notch's keys on macOS.
//
// The two pairs (talk, yes) are read from the keyboard's own state, many
// times a second, with the Accessibility permission and without it
// (notch_keys_poll.go has how, and why). Until December 2026 a tap heard them
// when the permission was given; on a real Mac on 17 December that tap heard
// the talk pair once and then not again, with a slow foreign filter on the
// modifier keys and also with none, while the keyboard's state was right all
// along. Why the tap stopped is not established. Reading the state needs no
// permission and no filter stands in front of it.
//
// A tap is kept for what only a tap can do, with the permission: keeping Esc
// from the app in front while the notch has something on, and letting it
// through while the notch is out of sight (NotchService.setHidden) or its page has stopped answering
// (notch_pulse.go). The pointer, for drawing round a thing while the talk
// pair is held, is the look's own tap (notch_look_darwin.go). A global key
// monitor (hotkeys_darwin.go) cannot keep a key; docs/PEBBLE_HOTKEYS.md weighs
// a tap against that monitor for an ordinary hotkey and rejects it, and
// docs/notch/README.md says what a tap may look at.
//
// The Esc tap is on the input thread (notch_input_darwin.go). It is active,
// sees keys going down and up, and is in use only while an Esc could be kept
// (notch_keys_esc.go): a sheet claims Esc, a second Esc would make "twice", a
// taken Esc is still down, or a line is being drawn. So typing can wait on
// Jarvis only while a sheet holds Esc, and plain typing is passed on at once
// in C, never crossing into Go.
//
// Without the permission Esc is read from the keyboard's state too: heard,
// and not kept from the app in front. The third run on a real Mac, 19
// November 2026, is why that path exists: the permission was on in the list
// and macOS did not honour it.

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Cocoa -framework ApplicationServices -framework Security -framework Carbon

#import <Cocoa/Cocoa.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Carbon/Carbon.h>
#import <Security/Security.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <libproc.h>

extern int goNotchKey(int kind, int mods);

// Held off because the main thread stands still (jarvis_notch_tap_hold).
// While it is, the Esc tap is not switched on. Written under notchTapMu, read by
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

// kind (notchTapEscDown and the rest in notch_keyboard.go): 1 Esc down,
// 2 Esc up, 4 the tap was switched off by the system and is back, 5 Esc
// repeating while held. The modifiers and other keys are read from the
// keyboard's state, not from a tap (notch_keys_poll.go).

// The Esc tap: an active tap on keys going down and up, in only while an Esc
// could be kept from the app in front (notch_keys_esc.go): the page claims
// it, a second Esc would make "twice", a taken Esc is still down, or a line
// is being drawn. While it is in, every key goes through it, so it is in for
// no longer than that; plain typing is passed on at once in C.
static CFMachPortRef jarvis_notch_esc_tap = NULL;
static CFRunLoopSourceRef jarvis_notch_esc_source = NULL;
// Wanted, as the input thread last made it. Read by the tap.
static _Atomic int jarvis_notch_esc_wanted = 0;

// The system's notices that the Esc tap was switched off, by timeout [0] and
// by user input [1], and how many of [1] found Secure Event Input on at the
// notice [2], since Go last asked (jarvis_notch_esc_offs). Secure Input is
// read right there because the once-a-second look misses an app that turns
// it on and off again within the second.
static _Atomic int jarvis_notch_esc_off[3];

static void jarvis_notch_esc_offs(int* timeout, int* user, int* secure) {
    *timeout = atomic_exchange(&jarvis_notch_esc_off[0], 0);
    *user = atomic_exchange(&jarvis_notch_esc_off[1], 0);
    *secure = atomic_exchange(&jarvis_notch_esc_off[2], 0);
}

static CGEventRef jarvis_notch_esc_callback(CGEventTapProxy proxy, CGEventType type, CGEventRef event, void* info) {
    if (type == kCGEventTapDisabledByTimeout || type == kCGEventTapDisabledByUserInput) {
        atomic_fetch_add(&jarvis_notch_esc_off[type == kCGEventTapDisabledByTimeout ? 0 : 1], 1);
        if (type == kCGEventTapDisabledByUserInput && IsSecureEventInputEnabled()) atomic_fetch_add(&jarvis_notch_esc_off[2], 1);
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

// The keyboard right now, asked of the system and not heard from it: which
// modifiers are down, how many keys have gone down since the system started,
// and whether Esc is down. The keyboard itself only (the HID state), so a key
// Jarvis presses in another app is not taken for the person's. None of the
// three needs a permission, and none says which key was typed.
// wantEsc 0: Esc is the Esc tap's, and is not read (*esc is 0).
static void jarvis_notch_keys_now(int* mods, unsigned int* downs, int* esc, int wantEsc) {
    *mods = jarvis_notch_mods(CGEventSourceFlagsState(kCGEventSourceStateHIDSystemState));
    *downs = (unsigned int)CGEventSourceCounterForEventType(kCGEventSourceStateHIDSystemState, kCGEventKeyDown);
    *esc = (wantEsc && CGEventSourceKeyState(kCGEventSourceStateHIDSystemState, (CGKeyCode)53)) ? 1 : 0;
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

// Holds the Esc tap off, or lets it go again. For the one case where the main
// thread stands still: the tap's thread can wait a moment for it
// (lookMac.Own), and a tap that is not served keeps every key on the machine
// waiting. It only tells the system, so it is safe from any thread; the
// pulse's goroutine calls it, not the input thread.
static void jarvis_notch_tap_hold(int hold) {
    jarvis_notch_tap_held = hold;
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

// Whether Secure Event Input is on (1) and, if the system says, the pid of
// the process holding it and its app's name (never a path). Any thread.
static int jarvis_notch_secure_input(int* pid, char* name, int n) {
    *pid = 0;
    if (n > 0) name[0] = 0;
    if (!IsSecureEventInputEnabled()) return 0;
    @autoreleasepool {
        CFDictionaryRef d = CGSessionCopyCurrentDictionary();
        if (d != NULL) {
            CFTypeRef v = CFDictionaryGetValue(d, CFSTR("kCGSSessionSecureInputPID"));
            if (v != NULL && CFGetTypeID(v) == CFNumberGetTypeID()) {
                int p = 0;
                if (CFNumberGetValue((CFNumberRef)v, kCFNumberIntType, &p)) *pid = p;
            }
            CFRelease(d);
        }
        if (*pid > 0 && n > 0) {
            NSRunningApplication* app = [NSRunningApplication runningApplicationWithProcessIdentifier:(pid_t)*pid];
            NSString* localized = app != nil ? app.localizedName : nil;
            if (localized != nil && localized.UTF8String != NULL) {
                snprintf(name, (size_t)n, "%s", localized.UTF8String);
            } else if (proc_name(*pid, name, (uint32_t)n) <= 0) {
                name[0] = 0;
            }
        }
    }
    return 1;
}

// Takes the Esc tap out. On the input thread only.
static void jarvis_notch_tap_stop(void) {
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

// The keyboard the Esc tap feeds. One notch per process, so one of these.
var notchTapKeyboard atomic.Pointer[notchKeyboard]

// notchInputBeatStart runs, beside the Esc tap, the heartbeat of the taps'
// thread. It ends when the tap is no longer this keyboard's; the function it
// returns ends it and waits.
func notchInputBeatStart(kb *notchKeyboard) (stop func()) {
	quit := make(chan struct{})
	done := make(chan struct{})
	ours := func() bool { return notchTapKeyboard.Load() == kb }
	go func() {
		defer close(done)
		notchInputHeartbeat(quit, ours)
	}()
	var once sync.Once
	return func() {
		once.Do(func() {
			close(quit)
			<-done
		})
	}
}

// How often the tap's thread is checked, and how long it may take to run a
// job before that is said.
const (
	notchInputBeatEvery = time.Second
	notchInputBeatLimit = 3 * time.Second
)

// notchInputHeartbeat puts a job on the taps' thread once a second and says
// when one has waited longer than notchInputBeatLimit: the main thread has
// the pulse, and nothing else watches this one. A thread that stands still
// serves no tap: Esc is not kept from the app in front and the pointer is not
// seen for drawing. The talk and yes keys are read from the keyboard's state
// on a goroutine of their own, and are still heard.
func notchInputHeartbeat(quit <-chan struct{}, ours func() bool) {
	var beat notchBeat
	var secure notchSecureInput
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
			notchLogTapsAndSecureInput(now, &secure)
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
				log.Printf("[notch] keys: the taps' thread has not run for %v: no tap is served, so Esc is not kept and drawing is not seen (the talk and yes keys are read from the keyboard and still work). Every goroutine:\n%s", late.Round(time.Second), stacks)
				notchLogOwnTaps("the taps' thread stands still")
			}
		}
	}
}

// notchTapOffsSeen counts the system's notices that our taps were switched
// off, for the log (notchTapOffs).
var notchTapOffsSeen notchTapOffs

// notchLogTapsAndSecureInput writes, once a second at most and only on a
// change or within notchTapOffs' limit: how often the system switched each of
// our taps off and why, and Secure Event Input going on (and who holds it)
// or off. For the next run on a Mac: a tap the system keeps switching off,
// or that Secure Input silences, is the lead for the tap that stopped
// hearing the talk keys.
func notchLogTapsAndSecureInput(now time.Time, secure *notchSecureInput) {
	var t, u, sec C.int
	C.jarvis_notch_esc_offs(&t, &u, &sec)
	lt, lu := lookMacTapOffs()
	wt, wu := watchMacTapOffs()
	// Only the Esc tap reads Secure Input at its notices (-1: the others do not).
	for _, tap := range []struct {
		name                  string
		timeout, user, secure int
	}{{"esc", int(t), int(u), int(sec)}, {"pointer", lt, lu, -1}, {"watch", wt, wu, -1}} {
		if line := notchTapOffsSeen.note(tap.name, tap.timeout, tap.user, tap.secure, now); line != "" {
			log.Print(line)
		}
	}
	var pid C.int
	buf := make([]byte, 128)
	on := C.jarvis_notch_secure_input(&pid, (*C.char)(unsafe.Pointer(&buf[0])), C.int(len(buf))) != 0
	if line := secure.step(on, int(pid), C.GoString((*C.char)(unsafe.Pointer(&buf[0])))); line != "" {
		log.Print(line)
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

// notchTapSeen is what the Esc tap's callback hands to Go. It reports whether
// to keep the key from the app in front.
func notchTapSeen(kind, mods int) bool {
	kb := notchTapKeyboard.Load()
	if kb == nil {
		return false
	}
	if kind == notchTapOff {
		// The system switched the tap off for a while. A filter that holds
		// the keys too long is one way that happens: who filters them is
		// written down again (at most once a minute), off this thread.
		go notchLogOtherTaps(false)
	}
	return kb.fromTap(kind, notchMods(mods), notchKeysEscDown)
}

// notchKeysEscDown is whether Esc is down on the keyboard itself (the HID
// state), for putting Esc right after the tap missed it.
func notchKeysEscDown() (down, ok bool) {
	var mods, esc C.int
	var downs C.uint
	C.jarvis_notch_keys_now(&mods, &downs, &esc, 1)
	return esc != 0, true
}

// notchKeysTapHold holds the Esc tap off while the main thread stands still,
// and lets it go when it runs again (platformNotchInputStalled). Esc may have
// come up unseen meanwhile, so afterwards the keyboard is asked
// (notchKeyboard.escResync). The pairs are read from the keyboard's state
// throughout, so a hold that was not needed ends nobody's talking.
func notchKeysTapHold(hold bool) {
	notchTapMu.Lock()
	C.jarvis_notch_tap_hold(boolToCInt(hold))
	notchTapMu.Unlock()
	if hold {
		return
	}
	if kb := notchTapKeyboard.Load(); kb != nil {
		if down, ok := notchKeysEscDown(); ok {
			kb.escResync(down)
		}
	}
}

// platformNotchKeysAvailable says how the keys can be watched here: the two
// pairs are read from the keyboard's state either way; with the Accessibility
// permission Esc is kept by a tap and the pointer is seen for drawing. It
// never prompts.
func platformNotchKeysAvailable() string {
	if !setupAXTrusted() {
		return notchKeysPairs
	}
	return notchKeysWatch
}

// notchAXAsked is set once this process has asked macOS for the Accessibility
// permission; notchMicAsked, the microphone.
var (
	notchAXAsked  atomic.Bool
	notchMicAsked atomic.Bool
)

// notchPermWatchOnce starts the watch for the answer once in the life of the
// program.
var notchPermWatchOnce sync.Once

// notchAskForPermissions asks macOS for the two permissions the notch cannot
// do without, once each in the life of the program and only as the app it
// is, and then watches for the answer (notch_perms.go). The microphone is
// asked for too when macOS has never asked the person about it.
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
	// The microphone, asked now and not at the first press of the talk keys:
	// asked then, its window comes up while the keys are held and the device
	// gives no sound until it is answered, so the first recording is lost
	// (the first press after a new build on a real Mac, 17 December 2026: 0
	// pieces in 1.57 s, every later press had sound within 80 ms). Asking
	// opens no device: the microphone's light stays off.
	if setupMicStatus() == "undetermined" && notchMicAsked.CompareAndSwap(false, true) {
		setupRequestPermission("microphone")
		log.Printf("[notch] macOS was asked for the Microphone permission now, so that its window does not come up during the first talk")
	}
	notchPermWatchOnce.Do(notchWatchPermissions)
}

// notchWatchPermissions watches for what macOS allows since the start, and
// starts the app again when it is time (notch_perms.go says when). What was
// given takes effect only in a program that starts with it, and on newer
// macOS a running program is not even told that it was given: each look asks
// a program of this app's own that has only just started
// (notchPermsAllowedFresh), for what is still missing only. Looked for often
// at first, then less and less, for the life of the program. The restart
// waits for a quiet moment (sidecar_busy.go), and a permission this line of
// programs was already started again for is never a reason again.
func notchWatchPermissions() {
	w := newNotchPermWatcher(notchPermState{Accessibility: setupAXTrusted(), Screen: setupScreenAllowed()},
		os.Getenv(notchRestartedForEnv))
	for _, line := range notchPermStuckLines(w) {
		log.Print(line)
	}
	if !w.needed() {
		return
	}
	log.Printf("[notch] permissions: watching for Accessibility (now %v) and Screen Recording (now %v) to be given; Jarvis starts again by itself once they are",
		w.start.Accessibility, w.start.Screen)
	go func() {
		started := time.Now()
		every := time.Duration(0)
		for {
			since := time.Since(started)
			if next := notchPermLookAfter(since); next != every {
				if every != 0 {
					log.Printf("[notch] permissions: still not given after %v; looking every %v from now on", since.Round(time.Minute), next)
				}
				every = next
			}
			time.Sleep(every)
			missing := w.missing()
			fresh := notchPermsAllowedFresh(missing)
			now := notchPermState{
				Accessibility: missing.Accessibility && (setupAXTrusted() || fresh.Accessibility),
				Screen:        missing.Screen && fresh.Screen,
			}
			before := w.last
			restart := w.seen(now, time.Now())
			if w.last != before && !restart {
				log.Printf("[notch] permissions: macOS now allows Accessibility: %v, Screen Recording: %v; starting again once the other is given, or in %v without it",
					w.last.Accessibility, w.last.Screen, notchPermSettle)
			}
			if !restart {
				continue
			}
			log.Printf("[notch] macOS now allows Jarvis more than when it started (Accessibility: %v, Screen Recording: %v): "+
				"starting again, so that it takes effect", w.last.Accessibility, w.last.Screen)
			waitQuiet(sidecarBusy.why, time.Sleep, func(why string) {
				log.Printf("[notch] permissions: waiting to start again until nothing is going on: %s", why)
			})
			client := trayClientDarwin
			if client == nil {
				log.Printf("[notch] could not start again by itself: quit Jarvis and start it again")
				return
			}
			if err := client.RestartWith(w.restartEnv()); err != nil {
				log.Printf("[notch] could not start again by itself (%v): quit Jarvis and start it again", err)
			}
			return
		}
	}()
}

// The name a program of this app is started under to answer one question
// about a permission and end (platformPermissionProbe). Its value says which
// permissions to answer for: "accessibility,screen".
const notchProbeEnv = "JARVIS_PERMISSION_PROBE"

// notchPermsAllowedFresh asks what macOS lets Jarvis do, of a program that
// has only just started: a running one's answers do not change. Only what is
// asked for is answered, and with nothing asked no program is started. The
// program is this app's own, started for the one question, and macOS counts
// it as Jarvis.
func notchPermsAllowedFresh(ask notchPermState) notchPermState {
	words := notchPermWords(ask)
	if words == "" {
		return notchPermState{}
	}
	exe, err := os.Executable()
	if err != nil {
		return notchPermState{}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, exe)
	cmd.Env = append(os.Environ(), notchProbeEnv+"="+words)
	out, err := cmd.Output()
	if err != nil {
		return notchPermState{}
	}
	got := notchPermProbeRead(string(out))
	return notchPermState{Accessibility: ask.Accessibility && got.Accessibility, Screen: ask.Screen && got.Screen}
}

// platformPermissionProbe answers the one question and says the program is
// done, when it was started for that. Called first thing in main.
func platformPermissionProbe() bool {
	v := os.Getenv(notchProbeEnv)
	if v == "" {
		return false
	}
	// Started to answer, whatever it was asked: never a whole second Jarvis.
	ask := notchPermFromWords(v)
	os.Stdout.WriteString(notchPermProbeAnswer(notchPermState{
		Accessibility: ask.Accessibility && setupAXTrusted(),
		Screen:        ask.Screen && setupScreenAllowed(),
	}))
	return true
}

// platformNotchKeysStart starts the watch on the keyboard: the two pairs read
// from the keyboard's state always, and with the Accessibility permission the
// Esc tap beside it. The function it returns ends it.
func platformNotchKeysStart(kb *notchKeyboard) (stop func(), err error) {
	// On a goroutine: checking the signature reads the whole program from disk.
	go notchLogMacPermissions()
	notchAskForPermissions()
	if !setupAXTrusted() {
		notchKeysWithoutTapSaid()
		return notchKeysLookStart(kb, nil), nil
	}
	// The pairs: from the keyboard's state, as without the permission. Esc
	// is the tap's, and is not read there, until the system refuses the tap
	// (notchKeysEscSettle): then it is read there, heard and not kept.
	escByTap := &atomic.Bool{}
	escByTap.Store(true)
	look := notchKeysLookStart(kb, escByTap)
	log.Printf("[notch] keys: the two pairs are read from the keyboard's state; a tap keeps Esc from the app in front, and the pointer is seen for drawing")
	// The Esc tap is put in on the input thread, and this comes back at once:
	// it is called on the main thread, which must never wait for the input
	// thread (a tap there can wait a moment for the main thread).
	notchTapKeyboard.Store(kb)
	// The Esc tap follows the keyboard's word on whether an Esc could be kept
	// (notch_keys_esc.go): each time that may change, the input thread looks.
	settle := &notchInputSettle{q: notchInput}
	settle.settle = func() { notchKeysEscSettle(kb, settle, escByTap) }
	ask := settle.Ask
	kb.escHook.Store(&ask)
	notchTapEsc.Store(settle)
	// The heartbeat of the taps' thread, and this program's own taps written
	// down at the first talk.
	kb.onFirstTalk = func() { notchLogOwnTaps("first talk") }
	beatStop := notchInputBeatStart(kb)
	// Who else filters the modifier keys, and how slowly: Esc and drawing
	// go through the same queue of events behind them.
	go notchLogOtherTaps(true)
	settle.Ask()
	var once sync.Once
	return func() {
		once.Do(func() {
			// From here the Esc tap feeds this keyboard nothing, whenever the
			// input thread gets to taking it out.
			notchTapKeyboard.CompareAndSwap(kb, nil)
			kb.escHook.Store(nil)
			notchTapEsc.CompareAndSwap(settle, nil)
			// Off the main thread's way: each only waits for its own goroutine.
			go beatStop()
			go look()
			notchInput.Do(func() {
				notchTapMu.Lock()
				C.jarvis_notch_tap_stop()
				notchTapMu.Unlock()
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
//
// Should the system refuse the tap (the permission is listed and not
// honoured, as on 19 November 2026), Esc is read from the keyboard's state
// from then on (escByTap cleared), as without the permission: heard, and not
// kept from the app in front. The tap is not tried again, so Esc never has
// two sources.
func notchKeysEscSettle(kb *notchKeyboard, settle *notchInputSettle, escByTap *atomic.Bool) {
	if notchTapKeyboard.Load() != kb {
		// Stopped: its stop takes the tap out. A later keyboard's tap is not
		// this one's to switch.
		return
	}
	if !escByTap.Load() {
		return
	}
	on, again := kb.escTap()
	notchTapMu.Lock()
	set := C.jarvis_notch_esc_set(boolToCInt(on)) != 0
	notchTapMu.Unlock()
	if !set && on {
		escByTap.Store(false)
		if notchEscRefusedSaid.CompareAndSwap(false, true) {
			log.Printf("[notch] keys: the system refused the tap that keeps Esc from the app in front; Esc is read from the keyboard's state instead: heard, and not kept from the app in front")
		}
		return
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
// goroutine of its own (notchKeysPollRun). escByTap: while it holds, Esc is
// the Esc tap's and is not read; nil: Esc is always read. The function it
// returns ends it and waits for it.
func notchKeysLookStart(kb *notchKeyboard, escByTap *atomic.Bool) (stop func()) {
	read := func() notchKeyLook {
		var mods, esc C.int
		var downs C.uint
		wantEsc := C.int(1)
		if escByTap != nil && escByTap.Load() {
			wantEsc = 0
		}
		C.jarvis_notch_keys_now(&mods, &downs, &esc, wantEsc)
		return notchKeyLook{Mods: notchMods(mods), Downs: uint32(downs), Esc: esc != 0}
	}
	quit := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		notchKeysPollRun(kb, read, notchKeysPollDefault, escByTap, quit)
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
// start of each watch, and once a minute at most otherwise; what it says is
// written only when it changed (notchOtherTapsWritten).
var (
	notchOtherTapsLooked  notchOtherTapsGate
	notchOtherTapsWritten notchOtherTapsSaid
)

// notchLogOtherTaps writes which other apps filter the modifier keys, and
// warns of one slow enough that Esc and drawing may lag
// (notch_keys_taps.go). start: the watch has just begun.
func notchLogOtherTaps(start bool) {
	if !notchOtherTapsLooked.due(time.Now(), start) {
		return
	}
	buf := make([]byte, 16384)
	C.jarvis_notch_other_taps((*C.char)(unsafe.Pointer(&buf[0])), C.int(len(buf)))
	for _, line := range notchOtherTapsWritten.lines(notchParseOtherTaps(C.GoString((*C.char)(unsafe.Pointer(&buf[0]))))) {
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
		"Accessibility: %s. Hearing keys: %s. Pressing keys: %s. Screen recording: %s. Microphone: %s.",
		parts[0], parts[1], parts[2], holds, yes(ax), yes(listen), yes(post), yes(screen), setupMicStatus())
}
