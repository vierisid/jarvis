//go:build windows

package main

// Windows: the notch window's WebView2 refuses a navigation away from the
// brain's origin (notch_nav.go), through its NavigationStarting event. The
// handler is a single process-wide COM object, as the panels' new-window
// handler is (panels_extnav_windows.go): there is one notch window at a time,
// and it is registered on that window's web view only.

import (
	"log"
	"sync/atomic"
	"syscall"
	"unsafe"

	webview "github.com/webview/webview_go"
	"golang.org/x/sys/windows"
)

type notchNavHandlerVtbl struct {
	QueryInterface uintptr
	AddRef         uintptr
	Release        uintptr
	Invoke         uintptr
}

type notchNavHandler struct {
	lpVtbl *notchNavHandlerVtbl
}

var (
	notchNavObj  notchNavHandler
	notchNavVtbl notchNavHandlerVtbl
	// The page the notch window was opened on: its origin is the only one
	// it may go to.
	notchNavHome atomic.Pointer[string]
)

func init() {
	notchNavVtbl = notchNavHandlerVtbl{
		QueryInterface: syscall.NewCallback(notchNavQueryInterface),
		AddRef:         syscall.NewCallback(nwAddRef),
		Release:        syscall.NewCallback(nwRelease),
		Invoke:         syscall.NewCallback(notchNavInvoke),
	}
	notchNavObj.lpVtbl = &notchNavVtbl
}

func notchNavQueryInterface(this uintptr, riid *comGUID, ppv *uintptr) uintptr {
	if guidEqual(riid, &iidIUnknown) || guidEqual(riid, &iidNavigationStartingHandler) {
		*ppv = this
		return 0 // S_OK
	}
	*ppv = 0
	return 0x80004002 // E_NOINTERFACE
}

// notchNavInvoke is a navigation about to start in the notch window. One that
// leaves the brain's origin, or whose address cannot be read, is cancelled.
func notchNavInvoke(this uintptr, sender, args *comObject) uintptr {
	home := ""
	if h := notchNavHome.Load(); h != nil {
		home = *h
	}
	var uri *uint16
	hr, _, _ := syscall.SyscallN(
		args.vtbl[idxNotchNavArgsGetUri],
		uintptr(unsafe.Pointer(args)),
		uintptr(unsafe.Pointer(&uri)),
	)
	target := ""
	if hr == 0 && uri != nil {
		target = windows.UTF16PtrToString(uri)
		windows.CoTaskMemFree(unsafe.Pointer(uri)) // get_Uri hands us an owned LPWSTR
	}
	if notchNavAllowed(home, target) {
		return 0 // S_OK
	}
	syscall.SyscallN(
		args.vtbl[idxNotchNavArgsPutCancel],
		uintptr(unsafe.Pointer(args)),
		1, // TRUE
	)
	// Never the address: it may carry anything.
	log.Printf("[notch] the notch window was kept from leaving the brain's page")
	return 0 // S_OK
}

// installNotchNavGuard registers the guard on the notch window's WebView2,
// before its first navigation. home is the page it is opened on.
func installNotchNavGuard(wv webview.WebView, home string) {
	notchNavHome.Store(&home)
	c := webview.BrowserController(wv)
	if c == nil {
		log.Printf("[notch] no browser controller; the notch window's navigations are not guarded")
		return
	}
	ctrl := (*comObject)(c)
	var core unsafe.Pointer
	hr, _, _ := syscall.SyscallN(
		ctrl.vtbl[idxPanelControllerGetCoreWebView2],
		uintptr(unsafe.Pointer(ctrl)),
		uintptr(unsafe.Pointer(&core)),
	)
	if hr != 0 || core == nil {
		log.Printf("[notch] get_CoreWebView2 failed (hr=%#x); the notch window's navigations are not guarded", hr)
		return
	}
	coreObj := (*comObject)(core)
	defer syscall.SyscallN(coreObj.vtbl[idxPanelIUnknownRelease], uintptr(unsafe.Pointer(coreObj)))
	var token int64 // EventRegistrationToken; never removed (window lifetime)
	hr, _, _ = syscall.SyscallN(
		coreObj.vtbl[idxNotchCoreWebView2AddNavigationStarting],
		uintptr(unsafe.Pointer(coreObj)),
		uintptr(unsafe.Pointer(&notchNavObj)),
		uintptr(unsafe.Pointer(&token)),
	)
	if hr != 0 {
		log.Printf("[notch] add_NavigationStarting failed (hr=%#x); the notch window's navigations are not guarded", hr)
	}
}
