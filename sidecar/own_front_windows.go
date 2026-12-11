//go:build windows

package main

import "os"

// gwOwner is GW_OWNER for GetWindow; gaRootOwner is GA_ROOTOWNER for GetAncestor.
const (
	gwOwner     = 4
	gaRootOwner = 3
)

var procOwnFrontGetWindow = user32.NewProc("GetWindow")

// platformOwnFront: whether the window in front belongs to this process (the
// desktop app, its panels, the notch), by its process id or its owner's
// (ownFrontVerdict).
func platformOwnFront() bool {
	fg := win32GetForegroundWindow()
	if fg == 0 {
		return false
	}
	pidOf := func(hwnd uintptr) uint32 {
		if hwnd == 0 {
			return 0
		}
		return win32GetWindowPid(hwnd)
	}
	owner, _, _ := procOwnFrontGetWindow.Call(fg, gwOwner)
	root, _, _ := procGetAncestor.Call(fg, gaRootOwner)
	return ownFrontVerdict(pidOf(fg), pidOf(owner), pidOf(root), uint32(os.Getpid()))
}
