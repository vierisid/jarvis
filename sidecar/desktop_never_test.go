package main

import (
	"errors"
	"strings"
	"testing"
)

// The owner, 11 Dec 2026: the agent's desktop_* tools that press, type, click
// or drag do nothing in an app or on a site the person said never to watch, as
// notch.act does nothing there. Watching switched off, or paused, does not
// stop them: that is the person's choice for looking.
func TestTheAgentDoesNothingWhereThePersonNeverWatches(t *testing.T) {
	whereForTest(t, notchFront{App: "chrome", Name: "Google Chrome", Title: "Account - Bank", Site: "bank.example"},
		[]string{"1Password.exe", "CalculatorApp.exe", "site:bank.example"})
	was := screenObserversPaused.Load()
	defer screenObserversPaused.Store(was)

	for _, paused := range []bool{false, true} {
		screenObserversPaused.Store(paused)
		for _, never := range []struct{ app, title string }{
			{"1Password.exe", "Vault"},
			// A Store app, named as whereAppOf names it (S1).
			{"CalculatorApp.exe", "Calculator"},
			// The site in front.
			{"chrome", "Account - Bank"},
		} {
			err := desktopNeverWatched("type_text", never.app, never.title)
			var coded *codedError
			if !errors.As(err, &coded) || coded.code != desktopNeverWatchedCode {
				t.Fatalf("paused %v, %s %q: got %v, want a %s refusal", paused, never.app, never.title, err, desktopNeverWatchedCode)
			}
			if !strings.Contains(err.Error(), "That is an app or site you told me never to watch, so I do nothing there.") ||
				!strings.Contains(err.Error(), "type_text refused, nothing was done") {
				t.Errorf("the refusal does not say why: %v", err)
			}
		}
		// Elsewhere it is done, paused or not.
		for _, other := range []struct{ app, title string }{
			{"notepad.exe", "Untitled - Notepad"},
			{"ApplicationFrameHost.exe", "Calculator"},
			{"chrome", "Another tab"},
		} {
			if err := desktopNeverWatched("type_text", other.app, other.title); err != nil {
				t.Errorf("paused %v, %s %q: %v", paused, other.app, other.title, err)
			}
		}
	}
}

// Each handler that acts asks before it acts, for the window its input goes
// to. The Windows and macOS handlers cannot run here; their text is read
// (desktop_wiring_test.go).
func TestDesktopHandlersAskTheNeverListBeforeTheyAct(t *testing.T) {
	click := goFunc(t, "desktop_windows.go", "handleClickElement")
	before(t, "handleClickElement (windows)", click, "return uiaPerformAction(", "uiaElementNeverWatched(")
	typing := goFunc(t, "desktop_windows.go", "handleTypeText")
	before(t, "handleTypeText (windows), the element", typing, `uiaPerformAction(state, int(elemID), "click", "")`, "uiaElementNeverWatched(")
	before(t, "handleTypeText (windows)", typing, "typeTextNative(", `win32NeverWatched("type_text", front)`)
	keys := goFunc(t, "desktop_windows.go", "handlePressKeys")
	before(t, "handlePressKeys (windows)", keys, "pressKeysNative(", `win32NeverWatched("press_keys", front)`)
	pointer := goFunc(t, "desktop_pointer_windows.go", "handlePointerAction")
	before(t, "handlePointerAction (windows)", pointer, "switch req.Action {", `win32NeverWatched("pointer_action", win32WindowFromPoint(x, y))`)
	before(t, "handlePointerAction (windows), the drag's end", pointer, "win32Drag(", `win32NeverWatched("pointer_action", win32WindowFromPoint(toX, toY))`)
	never := goFunc(t, "desktop_windows.go", "win32NeverWatched")
	if !strings.Contains(never, "whereAppOf(") {
		t.Error("win32NeverWatched must name a Store app by the program inside its frame (whereAppOf)")
	}

	macKeys := goFunc(t, "desktop_darwin.go", "handlePressKeys")
	before(t, "handlePressKeys (macOS)", macKeys, "runOsascript(", `desktopNeverInFront("press_keys")`)
	shared := goFunc(t, "desktop_element_action.go", "clickElement")
	before(t, "clickElement (macOS, Linux)", shared, "dispatchPointer(", "desktopNeverAt(")
	sharedType := goFunc(t, "desktop_element_action.go", "handleTypeTextWith")
	before(t, "handleTypeTextWith (macOS, Linux)", sharedType, "keystroke(text)", `desktopNeverInFront("type_text")`)
}

// review4 D3: keys and words go to the frontmost application, so they are
// judged by it, not by a window: a listed app whose only window is a floating
// panel (or none) is in front while another app's window is the top ordinary
// one. The window rule is the fallback when the front app cannot be read.
func TestKeysAreJudgedByTheAppInFront(t *testing.T) {
	whereForTest(t, notchFront{App: "safari", Name: "Safari", Title: "Start"}, []string{"1Password"})
	behind := func() (string, string, bool) { return "Safari", "Start", true }
	panel := func() (string, string, bool, bool) { return "1Password", "Quick Access", false, true }
	var coded *codedError
	if err := desktopNeverForKeys("type_text", panel, behind); !errors.As(err, &coded) || coded.code != desktopNeverWatchedCode {
		t.Fatalf("the listed app in front: got %v, want a refusal", err)
	}
	own := func() (string, string, bool, bool) { return "", "", true, true }
	listedBehind := func() (string, string, bool) { return "1Password", "Vault", true }
	if err := desktopNeverForKeys("type_text", own, listedBehind); err != nil {
		t.Errorf("Jarvis in front takes the keys itself: %v", err)
	}
	unknown := func() (string, string, bool, bool) { return "", "", false, false }
	if err := desktopNeverForKeys("press_keys", unknown, listedBehind); !errors.As(err, &coded) {
		t.Errorf("front app unknown: the window rule decides, got %v", err)
	}
	if err := desktopNeverForKeys("press_keys", unknown, behind); err != nil {
		t.Errorf("front app unknown, an unlisted window: %v", err)
	}
	other := func() (string, string, bool, bool) { return "Safari", "Start", false, true }
	if err := desktopNeverForKeys("press_keys", other, listedBehind); err != nil {
		t.Errorf("an unlisted app in front is acted in, whatever window is behind: %v", err)
	}
}

// review4 D8a: a click is judged by every name the place could have: the
// topmost window there (which may be a mouse-transparent overlay of another
// program), the topmost ordinary window there, and the element's own program.
// Any one on the list refuses.
func TestAClickIsRefusedWhenAnyNameOfItsPlaceIsListed(t *testing.T) {
	whereForTest(t, notchFront{App: "safari", Title: "Start"}, []string{"1Password"})
	overlay, vault, safari := [2]string{"Annotate", ""}, [2]string{"1Password", "Vault"}, [2]string{"Safari", "Start"}
	if err := desktopNeverAnyOf("click_element", overlay, vault, safari); err == nil {
		t.Error("an overlay over a listed window: the click lands in the listed window and must be refused")
	}
	if err := desktopNeverAnyOf("click_element", overlay, safari, safari); err != nil {
		t.Errorf("nothing listed: %v", err)
	}
}

// review4 D8b: an element with no window of its own found, in a program that
// hosts other apps' content, is named by the first ancestor that is not such
// a host; with none, it cannot be told, and nothing is done.
func TestAHostedElementIsNamedByTheAppAroundIt(t *testing.T) {
	if app, ok := neverHostOwner([]string{"msedgewebview2.exe", "msedgewebview2.exe", "olk.exe", "explorer.exe"}); !ok || app != "olk.exe" {
		t.Errorf("got %q %v, want olk.exe", app, ok)
	}
	if app, ok := neverHostOwner([]string{"ApplicationFrameHost.exe", "CalculatorApp.exe"}); !ok || app != "CalculatorApp.exe" {
		t.Errorf("got %q %v, want CalculatorApp.exe", app, ok)
	}
	if app, ok := neverHostOwner([]string{"notepad.exe"}); !ok || app != "notepad.exe" {
		t.Errorf("an ordinary program names itself: %q %v", app, ok)
	}
	if _, ok := neverHostOwner([]string{"msedgewebview2.exe"}); ok {
		t.Error("only a host: the app cannot be told")
	}
	if _, ok := neverHostOwner(nil); ok {
		t.Error("nothing: the app cannot be told")
	}
}

func TestTheNamingOfTheMacAndWindowsChecksIsWired(t *testing.T) {
	front := goFunc(t, "desktop_darwin.go", "desktopNeverInFrontMac")
	for _, asked := range []string{"desktopNeverForKeys(", "macFrontApp()", "macWinFront()"} {
		if !strings.Contains(front, asked) {
			t.Errorf("desktopNeverInFrontMac must use %s", asked)
		}
	}
	at := goFunc(t, "desktop_darwin.go", "desktopNeverAtMac")
	for _, asked := range []string{"desktopNeverAnyOf(", "macWinAt(", "macWinAtOrdinary(", "macAppName(pid)"} {
		if !strings.Contains(at, asked) {
			t.Errorf("desktopNeverAtMac must use %s", asked)
		}
	}
	paste := goFunc(t, "notch_watch_darwin.go", "(macActPlatform) PasteFront")
	if !strings.Contains(paste, "macFrontApp()") {
		t.Error("notch.act's paste at the caret on the Mac must be judged by the app in front")
	}
	element := goFunc(t, "desktop_windows.go", "uiaElementNeverWatched")
	if !strings.Contains(element, "neverHostOwner(") {
		t.Error("uiaElementNeverWatched must name a hosted element by the app around it")
	}
	click := goFunc(t, "desktop_windows.go", "handleClickElement")
	if !strings.Contains(click, `if action != "get_value" {`) {
		t.Error("every click_element action but get_value must be checked")
	}
}
