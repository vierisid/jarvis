//go:build windows

package main

import (
	"errors"
	"runtime"
	"strings"
	"syscall"
	"testing"
	"time"
	"unsafe"
)

// review3 S1: a browser's popup (an autofill dropdown, a select list, a menu)
// is a top-level window of its own, owned by the main window. Here the test
// owns both: an owner window titled as the bank's page (hidden, so the walk
// finds the popup) and a visible popup with a button in it. The site is on
// the list and the owner's title is the one the where-observer holds, so the
// popup is never-watched through its owner only. Only a pattern action is
// used: nothing moves the pointer.

type testPopup struct {
	owner, popup, button uintptr
	done                 chan struct{}
	stop                 chan struct{}
}

func openTestPopup(t *testing.T) *testPopup {
	t.Helper()
	p := &testPopup{done: make(chan struct{}), stop: make(chan struct{})}
	ready := make(chan error, 1)
	go func() {
		runtime.LockOSThread()
		defer close(p.done)
		inst, cls := registerTestWindowClass()
		const wsOverlapped, wsPopup, wsVisible, wsChild, wsBorder = 0x00CF0000, 0x80000000, 0x10000000, 0x40000000, 0x00800000
		const exToolWindow, exNoActivate, exTopmost = 0x00000080, 0x08000000, 0x00000008
		ownerTitle, _ := syscall.UTF16PtrFromString("Account - Bank")
		p.owner, _, _ = tProcCreateWindowExW.Call(exToolWindow|exNoActivate, uintptr(unsafe.Pointer(cls)), uintptr(unsafe.Pointer(ownerTitle)),
			wsOverlapped, 40, 40, 320, 200, 0, 0, inst, 0)
		if p.owner == 0 {
			ready <- errors.New("CreateWindowExW failed for the owner window")
			return
		}
		popupTitle, _ := syscall.UTF16PtrFromString("Autofill")
		p.popup, _, _ = tProcCreateWindowExW.Call(exToolWindow|exNoActivate|exTopmost, uintptr(unsafe.Pointer(cls)), uintptr(unsafe.Pointer(popupTitle)),
			wsPopup|wsVisible|wsBorder, 60, 80, 200, 60, p.owner, 0, inst, 0)
		if p.popup == 0 {
			tProcDestroyWindow.Call(p.owner)
			ready <- errors.New("CreateWindowExW failed for the popup")
			return
		}
		bc, _ := syscall.UTF16PtrFromString("BUTTON")
		bt, _ := syscall.UTF16PtrFromString("jane@example.com")
		p.button, _, _ = tProcCreateWindowExW.Call(0, uintptr(unsafe.Pointer(bc)), uintptr(unsafe.Pointer(bt)),
			wsChild|wsVisible, 10, 10, 160, 30, p.popup, 201, inst, 0)
		ready <- nil
		var m testMsg
		for {
			select {
			case <-p.stop:
				tProcDestroyWindow.Call(p.popup)
				tProcDestroyWindow.Call(p.owner)
				return
			default:
			}
			for {
				r, _, _ := tProcPeekMessageW.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0, 1 /* PM_REMOVE */)
				if r == 0 {
					break
				}
				tProcTranslateMessage.Call(uintptr(unsafe.Pointer(&m)))
				tProcDispatchMessageW.Call(uintptr(unsafe.Pointer(&m)))
			}
			time.Sleep(5 * time.Millisecond)
		}
	}()
	if err := <-ready; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { close(p.stop); <-p.done })
	return p
}

func TestWindowsAPopupOverANeverWatchedSiteIsRefused(t *testing.T) {
	p := openTestPopup(t)
	if got := win32RootOwnerWindow(p.button); got != p.owner {
		t.Fatalf("GA_ROOTOWNER of the popup's button is %#x, want the owner %#x", got, p.owner)
	}
	app := whereAppOf(p.owner)
	whereForTest(t, notchFront{App: app, Name: app, Title: "Account - Bank", Site: "bank.example"}, []string{"site:bank.example"})

	// The popup alone is not on the list: no title of the bank's.
	if err := desktopNeverWatched("pointer_action", whereAppOf(p.popup), win32WindowTitle(p.popup)); err != nil {
		t.Fatalf("the popup by itself: %v", err)
	}
	// pointer_action, click, scroll and drag judge the window under the point.
	if err := win32NeverWatched("pointer_action", p.button); !isNeverWatched(err) {
		t.Errorf("pointer_action in the popup: got %v, want a %s refusal", err, desktopNeverWatchedCode)
	}
	// click_element on an element of the popup.
	button := idOf(t, snapshotIDs(t), "201")
	if _, err := handleClickElement(map[string]any{"element_id": float64(button), "action": "invoke"}); !isNeverWatched(err) ||
		!strings.Contains(err.Error(), "nothing was done") {
		t.Errorf("click_element in the popup: got %v, want a %s refusal", err, desktopNeverWatchedCode)
	}

	// Another page in front: the popup is not refused.
	whereForTest(t, notchFront{App: app, Name: app, Title: "Search - Elsewhere", Site: "elsewhere.example"}, []string{"site:bank.example"})
	if err := win32NeverWatched("pointer_action", p.button); err != nil {
		t.Errorf("pointer_action in the popup over another page: %v", err)
	}
}
