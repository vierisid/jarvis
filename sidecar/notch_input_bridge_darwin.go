//go:build darwin

package main

// C to Go bridge for the input thread (a file of its own, by the cgo rule
// that a file with //export may not also define C functions).

import "C"

//export goNotchInputDrain
func goNotchInputDrain() {
	notchInput.Drain()
}
