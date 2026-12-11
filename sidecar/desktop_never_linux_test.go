//go:build linux

package main

import (
	"errors"
	"testing"
)

// The click and type paths macOS shares with Linux (desktop_element_action.go)
// refuse in a never-watched app before anything moves or is typed. Linux has
// no notch and so no list; the Mac's asking is swapped in here.
func TestTheSharedClickAndTypeRefuseWhereThePersonNeverWatches(t *testing.T) {
	s := fakeDesktop(t)
	elems := []any{jxaElement("OK", "AXButton", 100, 200, 80, 30)}
	fakeJXAWalk(t, func() []any { return elems }, nil)
	elementCache.fill(elems, 4242, 5)
	id := float64(desktopElementIDStride * int(elementCache.generation()))

	at, front := desktopNeverAt, desktopNeverInFront
	t.Cleanup(func() { desktopNeverAt, desktopNeverInFront = at, front })
	var askedAt [][2]int
	desktopNeverAt = func(method string, x, y, pid int) error {
		askedAt = append(askedAt, [2]int{x, y})
		return desktopNeverWatchedRefusal(method)
	}
	desktopNeverInFront = func(method string) error { return desktopNeverWatchedRefusal(method) }

	_, err := handleClickElementWith(map[string]any{"element_id": id}, darwinClickReadBack)
	var coded *codedError
	if !errors.As(err, &coded) || coded.code != desktopNeverWatchedCode {
		t.Fatalf("click: got %v, want a %s refusal", err, desktopNeverWatchedCode)
	}
	if len(askedAt) != 1 || askedAt[0] != [2]int{140, 215} {
		t.Errorf("asked at %v, want the place the click would land, (140, 215)", askedAt)
	}
	if acted := s.pointerCalls(); len(acted) != 0 {
		t.Errorf("the pointer moved: %q", acted)
	}

	typed := 0
	keystroke := func(string) error { typed++; return nil }
	if _, err := handleTypeTextWith(map[string]any{"text": "hunter2"}, darwinTypeReadBack, keystroke); !errors.As(err, &coded) || coded.code != desktopNeverWatchedCode {
		t.Fatalf("type: got %v, want a %s refusal", err, desktopNeverWatchedCode)
	}
	if typed != 0 {
		t.Errorf("typed %d times in a never-watched app", typed)
	}

	// Elsewhere both are done.
	desktopNeverAt = func(string, int, int, int) error { return nil }
	desktopNeverInFront = func(string) error { return nil }
	if _, err := handleClickElementWith(map[string]any{"element_id": id}, darwinClickReadBack); err != nil {
		t.Fatalf("click elsewhere: %v", err)
	}
	if _, err := handleTypeTextWith(map[string]any{"text": "hello"}, darwinTypeReadBack, keystroke); err != nil || typed != 1 {
		t.Fatalf("type elsewhere: %v, typed %d", err, typed)
	}
}

// On Linux nothing is held back: there is no notch there, so no list.
func TestLinuxHasNoNeverList(t *testing.T) {
	whereForTest(t, notchFront{App: "gedit", Title: "notes"}, []string{"gedit"})
	if err := desktopNeverAt("click_element", 10, 10, 4242); err != nil {
		t.Errorf("click: %v", err)
	}
	if err := desktopNeverInFront("type_text"); err != nil {
		t.Errorf("type: %v", err)
	}
}
