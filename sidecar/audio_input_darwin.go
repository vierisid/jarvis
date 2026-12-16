//go:build darwin

package main

// The system's default input, by name, for the log (audioInputName). On the
// Mac it is asked of Core Audio itself and not of miniaudio's device list:
// that list marks a device that is the default OUTPUT as a default input too
// when it can also record (a USB headset), so it can name the wrong one.
//
// COMPILE-UNVERIFIED here: built only on macOS (CI's sidecar-build-darwin).

/*
#cgo LDFLAGS: -framework CoreAudio -framework CoreFoundation
#include <CoreAudio/CoreAudio.h>
#include <CoreFoundation/CoreFoundation.h>

// Writes the default input device's name into out. 1 when it did, 0 when
// there is none or the system would not say.
static int jarvis_default_input_name(char* out, int n) {
    if (n <= 0) return 0;
    out[0] = 0;
    // Element 0 is the main element (kAudioObjectPropertyElementMain from
    // macOS 12, kAudioObjectPropertyElementMaster before it): written as 0 so
    // that neither the new name's floor nor the old one's deprecation applies.
    AudioObjectPropertyAddress addr = {
        kAudioHardwarePropertyDefaultInputDevice, kAudioObjectPropertyScopeGlobal, 0 };
    AudioDeviceID device = kAudioObjectUnknown;
    UInt32 size = sizeof device;
    if (AudioObjectGetPropertyData(kAudioObjectSystemObject, &addr, 0, NULL, &size, &device) != noErr) return 0;
    if (device == kAudioObjectUnknown) return 0;
    CFStringRef name = NULL;
    size = sizeof name;
    addr.mSelector = kAudioObjectPropertyName;
    if (AudioObjectGetPropertyData(device, &addr, 0, NULL, &size, &name) != noErr || name == NULL) return 0;
    Boolean ok = CFStringGetCString(name, out, (CFIndex)n, kCFStringEncodingUTF8);
    CFRelease(name);
    return ok ? 1 : 0;
}
*/
import "C"

import "unsafe"

// platformDefaultInputName is the system's default input device's name, or "".
func platformDefaultInputName() string {
	buf := make([]byte, 256)
	if C.jarvis_default_input_name((*C.char)(unsafe.Pointer(&buf[0])), C.int(len(buf))) == 0 {
		return ""
	}
	return C.GoString((*C.char)(unsafe.Pointer(&buf[0])))
}
