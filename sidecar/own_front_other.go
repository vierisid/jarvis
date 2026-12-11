//go:build !windows && !darwin

package main

// platformOwnFront: on Linux the desktop app's windows are not told apart
// from others yet, so nothing is taken for Jarvis's own.
func platformOwnFront() bool { return false }
