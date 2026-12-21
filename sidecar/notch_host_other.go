//go:build !windows && !darwin

package main

import (
	"fmt"
	"log"
	"unsafe"
)

// The notch's window is built for Windows and macOS only. Elsewhere there is
// no notch (owner, 10 Dec 2026): notchWindowBuilt is false, so notch.configure
// answers "none" and these are never reached; they stay so the file builds.

func platformNotchSetUp(handle unsafe.Pointer, done <-chan struct{}) {
	if handle == nil {
		return
	}
	screenW, _ := platformGetScreenSize()
	if err := platformMoveWindowKeepZOrder(handle, notchTopCentre(screenW, notchWindowW), 0); err != nil {
		log.Printf("[notch] placing the window: %v", err)
	}
}

func platformNotchReveal(handle unsafe.Pointer) {
	_ = platformSetWindowVisible(handle, true)
}

func platformNotchWindowSize(handle unsafe.Pointer) (int, int) {
	return notchWindowW, notchWindowH
}

func platformNotchSetOutline(handle unsafe.Pointer, shapes [][]notchVertex, cuts [][]notchPoint) error {
	return fmt.Errorf("the notch's shape is not built for this system yet")
}

func platformNotchCursor(handle unsafe.Pointer) (int, int, bool, bool) { return 0, 0, false, false }

func platformNotchTearDown(handle unsafe.Pointer) {}

// No display here has a camera housing the system tells of.
func platformNotchHousing() (int, int) { return 0, 0 }

// The fullscreen rule is not applied on this platform, so there is nothing to
// come back from.
func platformNotchAsking(handle unsafe.Pointer, asking bool) {}

// Nothing here watches the keyboard or the pointer on the window's thread, so
// there is nothing to hold off while that thread stands still (notch_pulse.go).
func platformNotchInputStalled(stalled bool) {}

func platformNotchFocus(handle unsafe.Pointer, take bool) bool {
	if take {
		return platformFocusWindow(handle) == nil
	}
	return false
}

// The keys are not watched on this system yet.
func platformNotchKeysStart(kb *notchKeyboard) (stop func(), err error) {
	return nil, fmt.Errorf("the notch's keys are not built for this system yet")
}

func platformNotchKeysAvailable() string { return notchKeysNone }
