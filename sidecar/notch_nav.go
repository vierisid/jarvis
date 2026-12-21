package main

// The notch window stays on the brain's page. Its bindings (__notch_send
// speaks to the brain as the person, __notch_focus, __notch_esc, ...) are
// there for whatever page the window shows, so a page of anywhere else, come
// to by a link or a script in something the notch rendered, would speak with
// the person's voice. A navigation away from the brain's own origin is
// refused before it starts (notch_nav_windows.go). Not built on the Mac yet:
// there it needs a navigation delegate of its own (review R10-6).
//
// The values below are ABI facts about Microsoft's SDK header, in a file with
// no build tag so that notch_nav_test.go re-derives them from the vendored
// WebView2.h on any host (as panels_extnav_ids.go does).

import (
	"net/url"
	"strings"
)

// notchNavAllowed says whether the notch window may go to uri: only to the
// origin of home, the brain's page it was opened on (scheme, host and port).
func notchNavAllowed(home, uri string) bool {
	h, err := url.Parse(home)
	if err != nil || h.Host == "" {
		return false
	}
	u, err := url.Parse(uri)
	if err != nil || u.Host == "" {
		return false
	}
	if scheme := strings.ToLower(u.Scheme); scheme != "http" && scheme != "https" {
		return false
	}
	return strings.EqualFold(u.Scheme, h.Scheme) && strings.EqualFold(u.Host, h.Host)
}

// iidNavigationStartingHandler is
// IID_ICoreWebView2NavigationStartingEventHandler.
var iidNavigationStartingHandler = comGUID{
	0x9adbe429, 0xf36d, 0x432b,
	[8]byte{0x9d, 0xdc, 0xf8, 0x88, 0x1f, 0xbd, 0x76, 0xe3},
}

const (
	// ICoreWebView2Vtbl
	idxNotchCoreWebView2AddNavigationStarting = 7

	// ICoreWebView2NavigationStartingEventArgsVtbl
	idxNotchNavArgsGetUri    = 3
	idxNotchNavArgsPutCancel = 8
)
