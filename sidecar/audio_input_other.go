//go:build !darwin

package main

// platformDefaultInputName: off the Mac, miniaudio's own device list says
// which input is the default (audioInputName).
func platformDefaultInputName() string { return "" }
