package main

import "testing"

func TestAudioTransportKindNamesTheKindNeverTheDevice(t *testing.T) {
	code := func(s string) uint32 { return uint32(s[0])<<24 | uint32(s[1])<<16 | uint32(s[2])<<8 | uint32(s[3]) }
	for in, want := range map[string]string{"bltn": "built-in", "usb ": "USB", "blue": "Bluetooth", "blea": "Bluetooth", "grup": "aggregate", "virt": "virtual", "zzzz": "other"} {
		if got := audioTransportKind(code(in)); got != want {
			t.Errorf("%q: %q, want %q", in, got, want)
		}
	}
	if got := audioTransportKind(0); got != "other" {
		t.Errorf("0: %q", got)
	}
}
