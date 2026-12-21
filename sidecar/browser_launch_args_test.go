package main

import "testing"

// Google's sign-in refuses a browser whose navigator.webdriver is true, which
// --remote-debugging-pipe sets unless AutomationControlled is switched off.
func TestTheBrowserIsNotMarkedAsAutomatedForGoogleSignIn(t *testing.T) {
	for _, headless := range []bool{false, true} {
		args := chromiumLaunchArgs("/tmp/profile", headless)
		pipe, off := false, false
		for _, a := range args {
			if a == "--remote-debugging-pipe" {
				pipe = true
			}
			if a == "--disable-blink-features=AutomationControlled" {
				off = true
			}
		}
		if pipe && !off {
			t.Fatalf("headless=%v: the browser is driven over the pipe but still says it is automated: %v", headless, args)
		}
	}
}
