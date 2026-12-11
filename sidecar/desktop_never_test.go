package main

import (
	"errors"
	"os"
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
	before(t, "handleTypeText (windows)", typing, "typeTextForAgent(", `win32NeverWatched("type_text", front)`)
	keys := goFunc(t, "desktop_windows.go", "handlePressKeys")
	before(t, "handlePressKeys (windows)", keys, "pressKeysNative(", `win32NeverWatched("press_keys", front)`)
	pointer := goFunc(t, "desktop_pointer_windows.go", "handlePointerAction")
	before(t, "handlePointerAction (windows)", pointer, "switch req.Action {", `win32NeverWatched("pointer_action", win32WindowFromPoint(x, y))`)
	before(t, "handlePointerAction (windows), the drag's end", pointer, "win32Drag(", `win32NeverWatched("pointer_action", win32WindowFromPoint(toX, toY))`)
	never := goFunc(t, "desktop_windows.go", "win32NeverWatched")
	if !strings.Contains(never, "win32NeverName") || !strings.Contains(goFunc(t, "desktop_windows.go", "win32NeverName"), "whereAppOf(") {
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

// review4b F1: what an element with no window found is judged by. The app
// around a host when the walk found one; otherwise the names as they are, so
// that a walk that failed part way, or a dead element whose program cannot be
// read at all, goes ahead unless one of those names is itself on the list (the
// sidecar fails open where it cannot tell), and a dead element is refused by
// the stale-element check with its hint, not here.
func TestAnElementWhoseAppCannotBeToldIsNotRefusedForThat(t *testing.T) {
	whereForTest(t, notchFront{App: "notepad", Title: "Untitled"}, []string{"olk.exe"})
	judge := func(names ...string) error {
		return desktopNeverAnyOf("click_element", neverHostedNames(names)...)
	}
	if err := judge("msedgewebview2.exe", "olk.exe"); !isNeverWatchedErr(err) {
		t.Errorf("the listed app around a WebView2 element: got %v, want a refusal", err)
	}
	if err := judge("msedgewebview2.exe", ""); err != nil {
		t.Errorf("a walk that failed part way, nothing on the list: %v", err)
	}
	if err := judge(""); err != nil {
		t.Errorf("a dead element: %v", err)
	}
	if err := judge("msedgewebview2.exe"); err != nil {
		t.Errorf("only a host, not on the list: %v", err)
	}
	// With no list nothing is named at all.
	if !notchWhere.HasNever() {
		t.Error("a list with an entry")
	}
	whereForTest(t, notchFront{App: "notepad", Title: "Untitled"}, nil)
	if notchWhere.HasNever() {
		t.Error("an empty list holds nothing")
	}
	off := &NotchWhere{icons: map[string][]byte{}}
	off.SetNever([]string{"olk.exe"}, nil)
	if off.HasNever() {
		t.Error("with the notch off the list holds nothing back")
	}
}

func isNeverWatchedErr(err error) bool {
	var coded *codedError
	return errors.As(err, &coded) && coded.code == desktopNeverWatchedCode
}

func TestTheElementCheckAsksNothingWithoutAList(t *testing.T) {
	element := goFunc(t, "desktop_windows.go", "uiaElementNeverWatched")
	before(t, "uiaElementNeverWatched", element, "state.cache.get(id)", "if !notchWhere.HasNever() {")
	if strings.Contains(element, "desktopTargetUnreachableCode") {
		t.Error("an element whose app cannot be told is not refused for that")
	}
	if !strings.Contains(element, "neverHostedNames(names)") {
		t.Error("uiaElementNeverWatched must judge by neverHostedNames")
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
	// Every click_element action is checked, get_value (a read) too (owner, D1).
	click := goFunc(t, "desktop_windows.go", "handleClickElement")
	before(t, "handleClickElement (windows)", click, "return uiaPerformAction(", `uiaElementNeverWatched(state, "click_element", int(elemID), action == "get_value")`)
	if strings.Contains(click, `if action != "get_value"`) {
		t.Error("get_value must not be let through any more")
	}
}

// The owner, 11 Dec 2026 (D1): what reads a window is refused there too, with
// a sentence that says nothing was read.
func TestReadsAreRefusedWhereThePersonNeverWatches(t *testing.T) {
	whereForTest(t, notchFront{App: "chrome", Name: "Google Chrome", Title: "Account - Bank", Site: "bank.example"},
		[]string{"1Password.exe", "site:bank.example"})
	for _, never := range [][2]string{{"1Password.exe", "Vault"}, {"chrome", "Account - Bank"}} {
		err := desktopNeverRead("get_window_tree", never[0], never[1])
		var coded *codedError
		if !errors.As(err, &coded) || coded.code != desktopNeverWatchedCode {
			t.Fatalf("%v: got %v, want a %s refusal", never, err, desktopNeverWatchedCode)
		}
		if !strings.Contains(err.Error(), "get_window_tree refused, nothing was read: That is an app or site you told me never to watch, so I read nothing there.") {
			t.Errorf("the refusal does not say nothing was read: %v", err)
		}
	}
	if err := desktopNeverRead("get_window_tree", "notepad.exe", "Untitled"); err != nil {
		t.Errorf("another app: %v", err)
	}
	// A list of windows keeps a listed one, without its title.
	if got := neverBlankTitle("1Password.exe", "Vault - Personal"); got != "" {
		t.Errorf("a listed app's title: %q", got)
	}
	if got := neverBlankTitle("chrome", "Account - Bank"); got != "" {
		t.Errorf("the listed site's title: %q", got)
	}
	if got := neverBlankTitle("notepad", "Untitled - Notepad"); got != "Untitled - Notepad" {
		t.Errorf("another app's title: %q", got)
	}
}

// A picture of the screen is refused while a never-watched app or site is in
// front, by the rule the look uses (notchWhere.Look), before anything is captured.
func TestAScreenshotIsRefusedWhileANeverWatchedAppIsInFront(t *testing.T) {
	whereForTest(t, notchFront{App: "keepass", Name: "KeePass", Title: "Vault"}, []string{"KeePass.exe"})
	captured := 0
	was := captureScreenForAgent
	t.Cleanup(func() { captureScreenForAgent = was })
	captureScreenForAgent = func() ([]byte, error) { captured++; return nil, errors.New("no screen here") }
	_, err := handleCaptureScreen(map[string]any{})
	var coded *codedError
	if !errors.As(err, &coded) || coded.code != desktopNeverWatchedCode || !strings.Contains(err.Error(), "nothing was read") {
		t.Fatalf("got %v, want a %s refusal", err, desktopNeverWatchedCode)
	}
	if captured != 0 {
		t.Error("the screen was captured before the refusal")
	}
	// With another app in front it is taken.
	whereForTest(t, notchFront{App: "notepad", Name: "Notepad", Title: "Untitled"}, []string{"KeePass.exe"})
	if _, err := handleCaptureScreen(map[string]any{}); errors.As(err, &coded) && coded.code == desktopNeverWatchedCode {
		t.Fatalf("another app in front: %v", err)
	}
	if captured != 1 {
		t.Errorf("captured %d times, want 1", captured)
	}
}

// review4b F7: the person's own screenshot (the brain's attachment, which
// alone says person_asked) is theirs, not the agent's, and is taken.
func TestThePersonsOwnScreenshotIsTakenWhereTheAgentsIsNot(t *testing.T) {
	whereForTest(t, notchFront{App: "keepass", Name: "KeePass", Title: "Vault"}, []string{"KeePass.exe"})
	captured := 0
	was := captureScreenForAgent
	t.Cleanup(func() { captureScreenForAgent = was })
	captureScreenForAgent = func() ([]byte, error) { captured++; return nil, errors.New("no screen here") }
	if _, err := handleCaptureScreen(map[string]any{"person_asked": true}); isNeverWatchedErr(err) {
		t.Fatalf("the person's own screenshot: %v", err)
	}
	if captured != 1 {
		t.Errorf("captured %d times, want 1", captured)
	}
	// Anything but a plain true is not the person.
	if _, err := handleCaptureScreen(map[string]any{"person_asked": "true"}); !isNeverWatchedErr(err) {
		t.Errorf("a string is not the person: %v", err)
	}
}

func TestTheReadsAskTheNeverListBeforeTheyRead(t *testing.T) {
	tree := goFunc(t, "desktop_windows.go", "handleGetWindowTree")
	before(t, "handleGetWindowTree (windows)", tree, "return uiaInspect(", `uiaPidNeverRead(state, "get_window_tree", pid)`)
	find := goFunc(t, "desktop_windows.go", "handleFindElement")
	before(t, "handleFindElement (windows)", find, "return uiaFindElements(", `uiaPidNeverRead(state, "find_element", pid)`)
	list := goFunc(t, "desktop_windows.go", "handleListWindows")
	if !strings.Contains(list, "neverBlankTitle(") {
		t.Error("handleListWindows (windows) must blank the titles of never-watched windows")
	}
	macTree := goFunc(t, "desktop_darwin.go", "handleGetWindowTree")
	before(t, "handleGetWindowTree (macOS)", macTree, "walkDarwinTree(", `desktopNeverReadPid("get_window_tree", pid)`)
	macList := goFunc(t, "desktop_darwin.go", "handleListWindows")
	if !strings.Contains(macList, "neverBlankTitle(procName, title)") {
		t.Error("handleListWindows (macOS) must blank the titles of never-watched windows")
	}
}

// review4b F2: the Mac's front title for the never check is taken as the
// where-observer takes it (jarvis_where_title: the front app's first layer-0
// window), or a site on the list would not match while a browser's popup is
// up. Any layer only when the app has no layer-0 window. Darwin C cannot run
// here: its text is read.
func TestTheMacFrontTitleIsTheWhereObserversTitle(t *testing.T) {
	raw, err := os.ReadFile("notch_mac_darwin.go")
	if err != nil {
		t.Fatal(err)
	}
	src := string(raw)
	start := strings.Index(src, "static int jarvis_mac_front_app(")
	if start < 0 {
		t.Fatal("no jarvis_mac_front_app")
	}
	end := strings.Index(src[start:], "\n}\n")
	body := src[start : start+end]
	layer := strings.Index(body, "[info[(__bridge NSString *)kCGWindowLayer] intValue] != 0) continue;")
	name := strings.Index(body, "kCGWindowName")
	if layer < 0 || name < 0 || layer > name {
		t.Error("the title must be read from the first layer-0 window of the front app before any other")
	}
	if !strings.Contains(body, "if (!ordinary) {") {
		t.Error("any layer is the fallback only for an app with no layer-0 window")
	}
}

// review3 S1: on Windows a popup (an autofill dropdown, a select list, a
// menu) is a top-level window of its own, owned by the browser's main window,
// with no title of its own. It is judged by its owner too, as the Mac judges
// the ordinary window under the point, so a click in it over a never-watched
// site is refused.
func TestAPopupIsJudgedByTheWindowThatOwnsIt(t *testing.T) {
	whereForTest(t, notchFront{App: "chrome", Name: "Google Chrome", Title: "Account - Bank", Site: "bank.example"},
		[]string{"site:bank.example"})
	const popup, browser = uintptr(0x200), uintptr(0x100)
	name := func(h uintptr) [2]string {
		if h == browser {
			return [2]string{"chrome.exe", "Account - Bank"}
		}
		return [2]string{"chrome.exe", ""}
	}
	if err := desktopNeverAnyOf("pointer_action", neverRootAndOwner(popup, 0, name)...); err != nil {
		t.Fatalf("the popup alone is not on the list: %v", err)
	}
	if err := desktopNeverAnyOf("pointer_action", neverRootAndOwner(popup, browser, name)...); !isNeverWatchedErr(err) {
		t.Errorf("a popup owned by the bank's window: got %v, want a %s refusal", err, desktopNeverWatchedCode)
	}
	if got := neverRootAndOwner(browser, browser, name); len(got) != 1 {
		t.Errorf("a window that is its own owner is named %d times, want once", len(got))
	}

	// The Windows checks ask for the owner (they cannot run here).
	for _, fn := range []string{"win32NeverWatched", "uiaElementNeverWatched"} {
		body := goFunc(t, "desktop_windows.go", fn)
		if !strings.Contains(body, "neverRootAndOwner(root, win32RootOwnerWindow(root)") {
			t.Errorf("%s must judge a popup by its owner too (neverRootAndOwner, GA_ROOTOWNER)", fn)
		}
	}
}
