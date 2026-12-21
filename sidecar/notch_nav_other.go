//go:build !windows

package main

import webview "github.com/webview/webview_go"

// installNotchNavGuard: not built here yet (notch_nav.go). On the Mac it
// needs a navigation delegate of its own on the notch window's WKWebView.
func installNotchNavGuard(wv webview.WebView, home string) {}
