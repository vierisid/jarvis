package main

import "fmt"

// audioInputName says which input a capture opened, for the log. Every
// capture opens the system's default input (no device is named in the
// config, and the app has no setting that names one), which miniaudio looks
// up afresh each time it opens. Only its kind is written, never its name:
// inputs are often named after their owner.
func audioInputName() string {
	if kind := platformDefaultInputKind(); kind != "" {
		return fmt.Sprintf("the system's default input (%s)", kind)
	}
	return "the system's default input"
}

// audioTransportKind names a Core Audio transport type
// (kAudioDeviceTransportType..., four characters packed into a number).
func audioTransportKind(transport uint32) string {
	switch string([]byte{byte(transport >> 24), byte(transport >> 16), byte(transport >> 8), byte(transport)}) {
	case "bltn":
		return "built-in"
	case "usb ":
		return "USB"
	case "blue", "blea":
		return "Bluetooth"
	case "grup":
		return "aggregate"
	case "virt":
		return "virtual"
	case "hdmi", "dprt":
		return "display"
	case "airp":
		return "AirPlay"
	case "thun":
		return "Thunderbolt"
	case "pci ", "1394", "eavb":
		return "other wired"
	}
	return "other"
}
