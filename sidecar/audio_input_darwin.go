//go:build darwin

package main

// What kind of input the system's default is, for the log (audioInputName):
// built in, USB, Bluetooth and so on. Never its name: inputs are often named
// after their owner ("Kuroi's AirPods"), and the log goes into bug reports.
// Asked of Core Audio itself.
//
// COMPILE-UNVERIFIED here: built only on macOS (CI's sidecar-build-darwin).

/*
#cgo LDFLAGS: -framework CoreAudio -framework CoreFoundation
#include <CoreAudio/CoreAudio.h>

// The default input device's transport type (kAudioDeviceTransportType...),
// in *out. 1 when there is one and the system said, 0 otherwise.
static int jarvis_default_input_transport(unsigned int* out) {
    *out = 0;
    // Element 0 is the main element (kAudioObjectPropertyElementMain from
    // macOS 12, kAudioObjectPropertyElementMaster before it).
    AudioObjectPropertyAddress addr = {
        kAudioHardwarePropertyDefaultInputDevice, kAudioObjectPropertyScopeGlobal, 0 };
    AudioDeviceID device = kAudioObjectUnknown;
    UInt32 size = sizeof device;
    if (AudioObjectGetPropertyData(kAudioObjectSystemObject, &addr, 0, NULL, &size, &device) != noErr) return 0;
    if (device == kAudioObjectUnknown) return 0;
    UInt32 transport = 0;
    size = sizeof transport;
    addr.mSelector = kAudioDevicePropertyTransportType;
    if (AudioObjectGetPropertyData(device, &addr, 0, NULL, &size, &transport) != noErr) return 0;
    *out = (unsigned int)transport;
    return 1;
}
*/
import "C"

// platformDefaultInputKind is what kind of input the system's default is
// ("built-in", "USB", "Bluetooth", ...), or "" when the system will not say.
func platformDefaultInputKind() string {
	var transport C.uint
	if C.jarvis_default_input_transport(&transport) == 0 {
		return ""
	}
	return audioTransportKind(uint32(transport))
}
