//go:build !darwin

package main

// platformDefaultInputKind: only the Mac is asked what kind of input its
// default is (audioInputName).
func platformDefaultInputKind() string { return "" }
