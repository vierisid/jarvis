//go:build windows

package main

// platformOwnFront: whether the window in front belongs to this process (the
// desktop app, its panels, the notch), by the window's process id.
func platformOwnFront() bool { return ownWindow(win32GetForegroundWindow()) }
