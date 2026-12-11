//go:build windows

package main

import (
	"errors"
	"os"
	"testing"
)

// review4 D9: the never-watch refusal of the Windows handlers against real UI
// Automation, on a window this test owns (openTestDialog,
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

func isNeverWatched(err error) bool {
	var coded *codedError
	return errors.As(err, &coded) && coded.code == desktopNeverWatchedCode
}

func editValue(t *testing.T, id int) string {
	t.Helper()
	res, err := handleClickElement(map[string]any{"element_id": float64(id), "action": "get_value"})
	if err != nil {
		t.Fatalf("get_value in a never-watched window: %v", err)
	}
	value, _ := res.Result.(map[string]any)["value"].(string)
	return value
}

func TestWindowsClickElementIsRefusedInANeverWatchedWindow(t *testing.T) {
	d := openTestDialog(t)
	neverWatchThisProgram(t)
	if err := win32NeverWatched("press_keys", d.top); !isNeverWatched(err) {
		t.Fatalf("the test window: got %v, want a %s refusal", err, desktopNeverWatchedCode)
	}
	ids := snapshotIDs(t)
	send, edit := idOf(t, ids, "101"), idOf(t, ids, "102")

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
		if _, err := handleClickElement(params); !isNeverWatched(err) {
			t.Errorf("%s: got %v, want a %s refusal", c.action, err, desktopNeverWatchedCode)
		}
	}
	// get_value only reads, and is not refused (owner, 11 Dec 2026, decision A);
	// the refused set_value changed nothing.
	if got := editValue(t, edit); got != "hello" {
		t.Errorf("the edit box reads %q after a refused set_value", got)
	}
}

func TestWindowsTypeTextIsRefusedOnAnElementOfANeverWatchedWindow(t *testing.T) {
	d := openTestDialog(t)
	neverWatchThisProgram(t)
	_ = d
	edit := idOf(t, snapshotIDs(t), "102")
	if _, err := handleTypeText(map[string]any{"element_id": float64(edit), "text": "x"}); !isNeverWatched(err) {
		t.Fatalf("got %v, want a %s refusal", err, desktopNeverWatchedCode)
	}
	if got := editValue(t, edit); got != "hello" {
		t.Errorf("the edit box reads %q after a refused type_text", got)
	}
}

// Off the list, the same window is acted in.
func TestWindowsClickElementActsInAWindowNotOnTheList(t *testing.T) {
	openTestDialog(t)
	whereForTest(t, notchFront{App: "notepad", Title: "Untitled - Notepad"}, []string{"1password.exe"})
	edit := idOf(t, snapshotIDs(t), "102")
	if _, err := handleClickElement(map[string]any{"element_id": float64(edit), "action": "set_value", "value": "set"}); err != nil {
		t.Fatalf("set_value off the list: %v", err)
	}
	if got := editValue(t, edit); got != "set" {
		t.Errorf("the edit box reads %q", got)
	}
}
