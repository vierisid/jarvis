package main

import "testing"

// Review 7 V6: a file picker or print dialog that WebView2 opens for a
// Jarvis panel is a window of msedgewebview2.exe, owned by the panel's
// window. It is Jarvis's own too: by its owner or its root owner's process.
func TestOwnFrontVerdictFollowsTheOwnerWindow(t *testing.T) {
	const self, other, webview = 100, 200, 300
	cases := []struct {
		name                    string
		front, owner, rootOwner uint32
		want                    bool
	}{
		{"a Jarvis window", self, 0, self, true},
		{"another app", other, 0, other, false},
		{"a WebView2 picker owned by a Jarvis panel", webview, self, self, true},
		{"a picker owned by a dialog owned by Jarvis", webview, webview, self, true},
		{"another app's own dialog", webview, other, other, false},
		{"no window in front", 0, 0, 0, false},
	}
	for _, c := range cases {
		if got := ownFrontVerdict(c.front, c.owner, c.rootOwner, self); got != c.want {
			t.Errorf("%s: %v, want %v", c.name, got, c.want)
		}
	}
}
