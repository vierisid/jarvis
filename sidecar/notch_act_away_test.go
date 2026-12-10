package main

import (
	"strings"
	"testing"
)

// The owner, 10 December 2026: nothing is done (a click, keys, words, a copy,
// a paste) while Jarvis is paused or watching is off, nor in an app or on a
// site the person said never to watch, as nothing is looked at there. The
// brain is told why, so that a job can say it.
func TestNothingIsDoneWhilePausedOrWhereThePersonNeverWatches(t *testing.T) {
	in := actIn(0x10, 100, 800, 600)
	acts := []notchAct{
		{Do: "click", Win: in, X: 10, Y: 20},
		{Do: "click", Screen: true, X: 300, Y: 300},
		{Do: "keys", Win: in, Keys: "ctrl,s"},
		{Do: "type", Win: in, Text: "hello"},
		{Do: "copy", Win: in, Keys: "ctrl,c"},
		{Do: "copy", Win: in, Keys: "ctrl,c", Right: 1},
		{Do: "paste", Front: true, Text: "w"},
		{Do: "paste", Win: in, X: 10, Y: 20, Text: "w"},
		{Do: "paste", Screen: true, X: 300, Y: 300, Text: "w", In: notchAppKey("excel.exe")},
	}
	excel := notchAppKey("excel.exe")
	cases := []struct {
		name, why string
		away      func(app, title string) string
	}{
		{"paused", "paused", func(app, title string) string { return "paused" }},
		{"the sheet's app is on the list", "never", func(app, title string) string {
			if app == excel {
				return "never"
			}
			return ""
		}},
		{"the site the sheet shows is on the list", "never", func(app, title string) string {
			if strings.HasPrefix(title, "Payouts") {
				return "never"
			}
			return ""
		}},
	}
	platforms := []struct {
		name string
		p    func(w *actWorld) actPlatform
	}{
		{"windows", func(w *actWorld) actPlatform { return actWinFake{w} }},
		{"mac", func(w *actWorld) actPlatform { return actMacFake{w} }},
	}
	for _, pl := range platforms {
		for _, c := range cases {
			for _, act := range acts {
				w := actDesk()
				w.selection = "a"
				w.clipPut("old")
				result, err, _ := notchActor{p: pl.p(w), hands: w.lookHands(), away: actAway, acts: c.away, sleep: w.sleep}.run(act)
				if err != nil {
					t.Fatal(err)
				}
				got := result.Result.(map[string]any)
				if got["done"] != false || got["why"] != c.why {
					t.Errorf("%s, %s: %s %+v answered %v", pl.name, c.name, act.Do, act, got)
				}
				for _, did := range w.did {
					if strings.HasPrefix(did, "press") || strings.HasPrefix(did, "keys") || strings.HasPrefix(did, "type") || strings.HasPrefix(did, "clip") {
						t.Errorf("%s, %s: %s %+v did %q", pl.name, c.name, act.Do, act, did)
					}
				}
				if text, _ := w.clipRead(); text != "old" {
					t.Errorf("%s, %s: %s left the clipboard %q", pl.name, c.name, act.Do, text)
				}
			}
		}
		// Elsewhere it is done: a click on the mail window, which is not on the list.
		w := actDesk()
		never := func(app, title string) string {
			if app == excel {
				return "never"
			}
			return ""
		}
		result, _, _ := notchActor{p: pl.p(w), hands: w.lookHands(), away: actAway, acts: never, sleep: w.sleep}.run(notchAct{Do: "click", Screen: true, X: 50, Y: 800})
		if got := result.Result.(map[string]any); got["done"] != true {
			t.Errorf("%s: a click on a window not on the list: %v", pl.name, got)
		}
	}
}

func TestWhereSaysWhichWindowsAreNeverWatched(t *testing.T) {
	w, _ := newWhere(t)
	w.SetNever([]string{"Steam.exe", "site:bank.example"}, nil)
	w.SetFront(notchFront{App: "chrome", Name: "Google Chrome", Title: "Account - Bank", Site: "bank.example"}, nil)
	if !w.NeverWatches("Steam.exe", "Store") || !w.NeverWatches("chrome", "Account - Bank") {
		t.Error("an app on the list, or the site in front on the list, is never watched")
	}
	if w.NeverWatches("chrome", "Another tab") || w.NeverWatches("notepad", "Untitled - Notepad") {
		t.Error("another window of the browser, or another app, is judged by its program alone")
	}
	w.Forget()
	if w.NeverWatches("steam", "Store") {
		t.Error("with the notch off nothing here holds anything back")
	}
}

func TestActingIsAwayWhilePaused(t *testing.T) {
	was := screenObserversPaused.Load()
	defer screenObserversPaused.Store(was)
	screenObserversPaused.Store(true)
	if got := notchActAway("notepad", "Untitled"); got != "paused" {
		t.Errorf("paused: %q", got)
	}
	screenObserversPaused.Store(false)
	if got := notchActAway("notepad", "Untitled"); got != "" {
		t.Errorf("awake: %q", got)
	}
}

// A step's find that would bring its window forward does not, while paused
// or where the person never watches (S8): the focus stays where it is.
func TestAWindowIsNotBroughtForwardWhileNothingMayBeDone(t *testing.T) {
	act := notchAct{Do: "find", Win: actIn(0x11, 100, 640, 480), App: "excel.exe", Front: true}
	for _, p := range []func(w *actWorld) actPlatform{
		func(w *actWorld) actPlatform { return actWinFake{w} },
		func(w *actWorld) actPlatform { return actMacFake{w} },
	} {
		w := actDesk()
		paused := func(app, title string) string { return "paused" }
		result, _, _ := notchActor{p: p(w), hands: w.lookHands(), away: actAway, acts: paused, sleep: w.sleep}.run(act)
		if got := result.Result.(map[string]any); got["done"] != false || got["why"] != "paused" || len(w.did) != 0 || w.fg != 0x10 {
			t.Errorf("find while paused: %v, did %q, front 0x%x", got, w.did, w.fg)
		}
		// Without front it only finds the window, and that is no act.
		w = actDesk()
		find := act
		find.Front = false
		result, _, _ = notchActor{p: p(w), hands: w.lookHands(), away: actAway, acts: paused, sleep: w.sleep}.run(find)
		if got := result.Result.(map[string]any); got["done"] != true {
			t.Errorf("a find that brings nothing forward: %v", got)
		}
	}
}

// A Store app on Windows lives in a frame of ApplicationFrameHost. The list
// holds the program inside, as the where-observer names it, and a step in
// that window is judged by that name too (S1).
func TestAFrameHostedAppOnTheListIsNotActedIn(t *testing.T) {
	calc := notchAppKey("CalculatorApp.exe")
	never := func(app, title string) string {
		if app == calc {
			return "never"
		}
		return ""
	}
	in := actIn(0x10, 100, 800, 600)
	for _, act := range []notchAct{
		{Do: "click", Win: in, X: 10, Y: 20},
		{Do: "keys", Win: in, Keys: "ctrl,s"},
		{Do: "type", Win: in, Text: "hello"},
		{Do: "paste", Front: true, Text: "w"},
		{Do: "paste", Win: in, X: 10, Y: 20, Text: "w"},
	} {
		w := actDesk()
		w.wins[0].app, w.wins[0].hosted, w.wins[0].title = "ApplicationFrameHost.exe", "CalculatorApp.exe", "Calculator"
		result, _, _ := notchActor{p: actWinFake{w}, hands: w.lookHands(), away: actAway, acts: never, sleep: w.sleep}.run(act)
		if got := result.Result.(map[string]any); got["done"] != false || got["why"] != "never" {
			t.Errorf("%s in a frame-hosted app on the list: %v", act.Do, got)
		}
	}
}
