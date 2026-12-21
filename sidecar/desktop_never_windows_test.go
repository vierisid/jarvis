//go:build windows

package main

import (
	"os"
	"strings"
	"syscall"
	"testing"
)

// review4 D9 and D1: the never-watch refusal of the Windows handlers against
// real UI Automation, on a window this test owns (openTestDialog,
// uia_element_guard_windows_test.go). The test's own program is put on the
// list, so the window is a never-watched one. Only pattern actions are used:
// nothing moves the pointer, and a refused type_text types nothing anywhere.

func neverWatchThisProgram(t *testing.T) {
	t.Helper()
	me := processBaseName(uint32(os.Getpid()))
	if me == "" {
		t.Fatal("this test's own program has no name")
	}
	whereForTest(t, notchFront{App: "notepad", Name: "Notepad", Title: "Untitled - Notepad"}, []string{me})
}

// editValue reads the edit box past every check: uiaPerformAction itself.
func editValue(t *testing.T, id int) string {
	t.Helper()
	res, err := act(id)
	if err != nil {
		t.Fatalf("reading the edit box: %v", err)
	}
	value, _ := res["value"].(string)
	return value
}

func TestWindowsClickElementIsRefusedInANeverWatchedWindow(t *testing.T) {
	d := openTestDialog(t)
	ids := snapshotIDs(t)
	send, edit := idOf(t, ids, "101"), idOf(t, ids, "102")
	neverWatchThisProgram(t)
	if err := win32NeverWatched("press_keys", d.top); !isNeverWatched(err) {
		t.Fatalf("the test window: got %v, want a %s refusal", err, desktopNeverWatchedCode)
	}

	for _, c := range []struct {
		id     int
		action string
		value  string
	}{
		{send, "click", ""}, {send, "invoke", ""}, {edit, "set_value", "typed by the agent"},
		{send, "toggle", ""}, {send, "expand", ""}, {send, "select", ""}, {edit, "scroll_into_view", ""},
	} {
		params := map[string]any{"element_id": float64(c.id), "action": c.action}
		if c.value != "" {
			params["value"] = c.value
		}
		if _, err := handleClickElement(params); !isNeverWatched(err) || !strings.Contains(err.Error(), "nothing was done") {
			t.Errorf("%s: got %v, want a %s refusal", c.action, err, desktopNeverWatchedCode)
		}
	}
	// get_value only reads, and is refused as a read (owner, D1).
	if _, err := handleClickElement(map[string]any{"element_id": float64(edit), "action": "get_value"}); !isNeverWatched(err) ||
		!strings.Contains(err.Error(), "nothing was read") {
		t.Errorf("get_value: got %v, want a read refusal", err)
	}
	if got := editValue(t, edit); got != "hello" {
		t.Errorf("the edit box reads %q after a refused set_value", got)
	}
}

// It cannot type into anyone's window even if the refusal breaks (review4b
// F8): the element named is the button, whose click is Invoke (no pointer
// moves), and the typing itself is swapped for a recorder.
func TestWindowsTypeTextIsRefusedOnAnElementOfANeverWatchedWindow(t *testing.T) {
	openTestDialog(t)
	send := idOf(t, snapshotIDs(t), "101")
	neverWatchThisProgram(t)
	typed := []string{}
	was := typeTextForAgent
	t.Cleanup(func() { typeTextForAgent = was })
	typeTextForAgent = func(text string, _ bool) error { typed = append(typed, text); return nil }
	if _, err := handleTypeText(map[string]any{"element_id": float64(send), "text": "x"}); !isNeverWatched(err) {
		t.Fatalf("got %v, want a %s refusal", err, desktopNeverWatchedCode)
	}
	if len(typed) != 0 {
		t.Errorf("typed %q in a never-watched window", typed)
	}
}

// D1: a never-watched window's elements are not read, and it is listed
// without its title.
func TestWindowsReadsOfANeverWatchedWindowAreRefused(t *testing.T) {
	d := openTestDialog(t)
	neverWatchThisProgram(t)
	me := float64(syscall.Getpid())
	if _, err := handleGetWindowTree(map[string]any{"pid": me}); !isNeverWatched(err) || !strings.Contains(err.Error(), "nothing was read") {
		t.Errorf("get_window_tree: got %v, want a read refusal", err)
	}
	if _, err := handleFindElement(map[string]any{"pid": me, "automation_id": "102"}); !isNeverWatched(err) {
		t.Errorf("find_element: got %v, want a read refusal", err)
	}
	res, err := handleListWindows(map[string]any{})
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, w := range res.Result.(map[string]any)["windows"].([]windowInfo) {
		if w.Hwnd == d.top {
			found = true
			if w.Title != "" {
				t.Errorf("the never-watched window is listed with its title %q", w.Title)
			}
		}
	}
	if !found {
		t.Error("the never-watched window must still be listed, without its title")
	}
}

// review4b F1: an element whose window has closed is refused as stale, with
// its hint, whatever the list holds; the never check does not answer first
// for an element whose app it cannot tell.
func TestWindowsAGoneElementIsStaleWhateverTheList(t *testing.T) {
	for _, never := range [][]string{nil, {"1password.exe"}, {processBaseName(uint32(os.Getpid()))}} {
		d := openTestDialog(t)
		send := idOf(t, snapshotIDs(t), "101")
		whereForTest(t, notchFront{App: "notepad", Title: "Untitled - Notepad"}, never)
		d.on(func() { tProcDestroyWindow.Call(d.top) })
		_, err := handleClickElement(map[string]any{"element_id": float64(send), "action": "invoke"})
		if !isStale(err) {
			t.Errorf("list %v: got %v, want a %s refusal", never, err, desktopStaleElementCode)
		}
	}
}

// Off the list, the same window is read and acted in.
func TestWindowsClickElementActsInAWindowNotOnTheList(t *testing.T) {
	openTestDialog(t)
	whereForTest(t, notchFront{App: "notepad", Title: "Untitled - Notepad"}, []string{"1password.exe"})
	edit := idOf(t, snapshotIDs(t), "102")
	if _, err := handleClickElement(map[string]any{"element_id": float64(edit), "action": "set_value", "value": "set"}); err != nil {
		t.Fatalf("set_value off the list: %v", err)
	}
	res, err := handleClickElement(map[string]any{"element_id": float64(edit), "action": "get_value"})
	if err != nil {
		t.Fatalf("get_value off the list: %v", err)
	}
	if got, _ := res.Result.(map[string]any)["value"].(string); got != "set" {
		t.Errorf("the edit box reads %q", got)
	}
}
