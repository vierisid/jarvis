package main

import "testing"

func TestAudioDefaultInputOfNamesOnlyAnUnambiguousDefault(t *testing.T) {
	if got := audioDefaultInputOf([]audioInputDevice{{Name: "MacBook Air Microphone"}, {Name: "USB Headset", Default: true}}); got != "USB Headset" {
		t.Fatalf("got %q", got)
	}
	if got := audioDefaultInputOf([]audioInputDevice{{Name: "A", Default: true}, {Name: "B", Default: true}}); got != "" {
		t.Fatalf("two defaults cannot be told apart, got %q", got)
	}
	if got := audioDefaultInputOf(nil); got != "" {
		t.Fatalf("got %q", got)
	}
}
