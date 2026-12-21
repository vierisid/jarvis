package main

import "testing"

// The owner, 10 December 2026: while Jarvis is paused (or watching is off)
// the window's title and the site are not told to the brain, nor the site's
// icon. The app still is, and the payload says the rest was held back, so
// that the brain does not take it for an empty window or a site left.
func TestWhilePausedTheTitleAndTheSiteAreNotTold(t *testing.T) {
	was := screenObserversPaused.Load()
	defer screenObserversPaused.Store(was)
	screenObserversPaused.Store(false)
	w, sent := newWhere(t)
	png := []byte("the site's own icon")
	w.SetFront(notchFront{App: "chrome", Name: "Google Chrome", Title: "Inbox (3) - Gmail", Site: "mail.google.com"}, png)
	if last := (*sent)[len(*sent)-1]; last.payload["title"] != "Inbox (3) - Gmail" || last.payload["site"] != "mail.google.com" || last.payload["paused"] == true {
		t.Fatalf("awake: %v", last.payload)
	}
	screenObserversPaused.Store(true)
	w.tell()
	last := (*sent)[len(*sent)-1]
	if last.payload["title"] != "" || last.payload["site"] != "" || last.payload["icon"] != "" || last.icon != nil || last.payload["paused"] != true {
		t.Errorf("paused: %v (icon %d bytes)", last.payload, len(last.icon))
	}
	if last.payload["app"] != "chrome" {
		t.Errorf("the app is still told: %v", last.payload)
	}
	// A new title while paused is not told either.
	w.SetFront(notchFront{App: "chrome", Name: "Google Chrome", Title: "My bank - statements", Site: "example.org"}, png)
	if last := (*sent)[len(*sent)-1]; last.payload["title"] != "" || last.payload["site"] != "" {
		t.Errorf("a new title while paused: %v", last.payload)
	}
	screenObserversPaused.Store(false)
	w.tell()
	if last := (*sent)[len(*sent)-1]; last.payload["title"] != "My bank - statements" || last.payload["site"] != "example.org" || last.payload["paused"] == true {
		t.Errorf("awake again: %v", last.payload)
	}
}

// Nor is why it would look away: "bank" or "password" says what is in front
// as well as a title does (S6).
func TestWhilePausedWhyItWouldLookAwayIsNotTold(t *testing.T) {
	was := screenObserversPaused.Load()
	defer screenObserversPaused.Store(was)
	screenObserversPaused.Store(true)
	w, sent := newWhere(t)
	w.SetNever([]string{"site:secret.example"}, nil)
	for _, front := range []notchFront{
		{App: "chrome", Name: "Google Chrome", Title: "Accounts", Site: "paypal.com"},
		{App: "notepad", Name: "Notepad", Title: "x", Password: true},
		{App: "chrome", Name: "Google Chrome", Title: "Secret", Site: "secret.example"},
	} {
		w.SetFront(front, nil)
		if last := (*sent)[len(*sent)-1]; last.payload["look"] != "" || last.payload["paused"] != true {
			t.Errorf("paused, %s: %v", front.Title, last.payload)
		}
	}
	screenObserversPaused.Store(false)
	w.tell()
	if last := (*sent)[len(*sent)-1]; last.payload["look"] != "never" {
		t.Errorf("awake again: %v", last.payload)
	}
}

// A pause or a wake from the brain is told at once, not with the next window.
func TestAPauseFromTheBrainIsToldAtOnce(t *testing.T) {
	was := screenObserversPaused.Load()
	defer screenObserversPaused.Store(was)
	screenObserversPaused.Store(false)
	var sent []map[string]any
	notchWhere.Use(func(payload map[string]any, icon []byte) { sent = append(sent, payload) })
	defer notchWhere.Forget()
	notchWhere.SetFront(notchFront{App: "notepad", Name: "Notepad", Title: "secret.txt - Notepad"}, nil)
	handler := makeObserversSetPausedHandler()
	if _, err := handler(map[string]any{"screen": true}); err != nil {
		t.Fatal(err)
	}
	if last := sent[len(sent)-1]; last["title"] != "" || last["paused"] != true {
		t.Errorf("paused: %v", last)
	}
	if _, err := handler(map[string]any{"screen": false}); err != nil {
		t.Fatal(err)
	}
	if last := sent[len(sent)-1]; last["title"] != "secret.txt - Notepad" || last["paused"] == true {
		t.Errorf("awake: %v", last)
	}
}
