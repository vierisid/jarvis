package main

import (
	"os"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

// Review R10-6: the notch window's bindings speak to the brain as the person,
// so the window goes nowhere but the brain's own origin.
func TestNotchWindowGoesOnlyToTheBrainsOrigin(t *testing.T) {
	home := "http://127.0.0.1:3142/notch.html?token=abc"
	for uri, want := range map[string]bool{
		"http://127.0.0.1:3142/notch.html?token=abc": true,  // the first load
		"http://127.0.0.1:3142/notch.html":           true,  // a reload
		"HTTP://127.0.0.1:3142/other":                true,  // the same origin, written otherwise
		"http://127.0.0.1:3143/notch.html":           false, // another port
		"https://127.0.0.1:3142/notch.html":          false, // another scheme
		"https://evil.example/notch.html":            false,
		"http://127.0.0.1.evil.example:3142/":        false,
		"javascript:alert(1)":                        false,
		"file:///C:/Users/me/notes.html":             false,
		"data:text/html,<script>1</script>":          false,
		"about:blank":                                false,
		"":                                           false,
	} {
		if got := notchNavAllowed(home, uri); got != want {
			t.Errorf("%q: allowed = %v, want %v", uri, got, want)
		}
	}
	if notchNavAllowed("", "http://127.0.0.1:3142/") {
		t.Error("with no page known, a navigation is allowed")
	}
	// The guard is set up for the notch window, before its first navigation.
	raw, err := os.ReadFile("panels_runtime.go")
	if err != nil {
		t.Fatal(err)
	}
	src := string(raw)
	guard := strings.Index(src, "installNotchNavGuard(wv, spec.URL)")
	first := strings.Index(src, "wv.Navigate(spec.URL)")
	if guard < 0 || first < 0 || guard > first {
		t.Error("the notch window's navigations are not guarded before its first one")
	}
}

// The slots and IID in notch_nav.go are ABI numbers no compiler checks: they
// are re-derived from the vendored SDK header, as panels_extnav_ids_test.go
// does for the panels' handler.
func TestNotchNavVtableIndicesMatchTheVendoredSDK(t *testing.T) {
	src := readPanelWebView2Header(t)
	for _, c := range []struct {
		iface, method string
		want          int
	}{
		{"ICoreWebView2", "add_NavigationStarting", idxNotchCoreWebView2AddNavigationStarting},
		{"ICoreWebView2NavigationStartingEventArgs", "get_Uri", idxNotchNavArgsGetUri},
		{"ICoreWebView2NavigationStartingEventArgs", "put_Cancel", idxNotchNavArgsPutCancel},
	} {
		methods := panelVtableMethods(t, src, c.iface)
		got := -1
		for i, m := range methods {
			if m == c.method {
				got = i
				break
			}
		}
		if got != c.want {
			t.Errorf("%s::%s is vtable slot %d, notch_nav.go says %d", c.iface, c.method, got, c.want)
		}
	}
	m := regexp.MustCompile(`IID_ICoreWebView2NavigationStartingEventHandler\s*=\s*\{\s*(0x[0-9a-fA-F]+)\s*,\s*(0x[0-9a-fA-F]+)\s*,\s*(0x[0-9a-fA-F]+)\s*,\s*\{([^}]*)\}`).FindStringSubmatch(src)
	if m == nil {
		t.Fatal("IID_ICoreWebView2NavigationStartingEventHandler is not declared in the vendored header")
	}
	hex := func(s string) uint64 {
		v, err := strconv.ParseUint(strings.TrimPrefix(strings.TrimSpace(s), "0x"), 16, 64)
		if err != nil {
			t.Fatalf("bad literal %q: %v", s, err)
		}
		return v
	}
	var want comGUID
	want.Data1, want.Data2, want.Data3 = uint32(hex(m[1])), uint16(hex(m[2])), uint16(hex(m[3]))
	parts := strings.Split(m[4], ",")
	if len(parts) != 8 {
		t.Fatalf("Data4 has %d bytes, want 8", len(parts))
	}
	for i, p := range parts {
		want.Data4[i] = byte(hex(p))
	}
	if want != iidNavigationStartingHandler {
		t.Errorf("IID drift:\n  header: %#v\n  ours:   %#v", want, iidNavigationStartingHandler)
	}
}
