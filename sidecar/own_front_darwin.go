//go:build darwin

package main

// platformOwnFront: whether the app in front is this process (the desktop
// app, its panels, the notch), by the frontmost application's process id.
func platformOwnFront() bool { return macOwnFront() }
