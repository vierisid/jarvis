package main

import "fmt"

// The agent's own hands (desktop_click, desktop_type, desktop_press_keys,
// desktop_pointer) do nothing in an app or on a site the person said never to
// watch, as notch.act does nothing there (owner, 11 Dec 2026). Only "never"
// applies to them: watching switched off, or paused, is the person's choice
// for looking, and the agent's tools go on working then (desktop control off
// and the emergency pause already stop them in the brain).
//
// The list lives in this program (notch_where.go), and only this program knows
// the window the input would go to: each handler asks here before any key,
// click or pointer move. The brain keeps the lists it is told
// (src/notch/never-list.ts) only for its own local desktop path, used when no
// desktop app is connected.

// desktopNeverWatchedCode marks such a refusal: nothing was done. The daemon
// reports it as not started (NOT_STARTED_RPC_CODES in
// src/actions/tools/sidecar-route.ts).
const desktopNeverWatchedCode = "DESKTOP_NEVER_WATCHED"

// desktopNeverWatchedWords is what the agent is given to say.
const desktopNeverWatchedWords = "That is an app or site you told me never to watch, so I do nothing there."

// desktopNeverWatched refuses `method` in a window of `app` showing `title`
// when the person never watches it, by the rule notch.act uses
// (NotchWhere.NeverWatches; on Windows `app` is named as whereAppOf names it,
// so a Store app is its own program and not its frame's host). nil otherwise,
// paused or not.
func desktopNeverWatched(method, app, title string) error {
	if !notchWhere.NeverWatches(notchAppKey(app), title) {
		return nil
	}
	return desktopNeverWatchedRefusal(method)
}

// desktopNeverForKeys judges keys and words by the program they go to: the
// frontmost application (review4 D3). frontApp answers its name and its top
// window's title, own when it is Jarvis itself (the keys then go to Jarvis),
// ok false when it cannot be read; only then is the window rule asked
// (frontWin: the top ordinary window of the app in front, or of any app).
func desktopNeverForKeys(method string, frontApp func() (app, title string, own, ok bool), frontWin func() (app, title string, ok bool)) error {
	if app, title, own, ok := frontApp(); ok {
		if own {
			return nil
		}
		return desktopNeverWatched(method, app, title)
	}
	if app, title, ok := frontWin(); ok {
		return desktopNeverWatched(method, app, title)
	}
	return nil
}

// desktopNeverAnyOf refuses when any of the names a place could have (an app
// and a title each) is never watched (review4 D8a): what is drawn topmost
// there may be a mouse-transparent overlay of another program, and the click
// lands in the window under it.
func desktopNeverAnyOf(method string, named ...[2]string) error {
	for _, n := range named {
		if err := desktopNeverWatched(method, n[0], n[1]); err != nil {
			return err
		}
	}
	return nil
}

// neverRootAndOwner names a window for desktopNeverAnyOf by its top-level
// window (root) and by the window that owns it (owner, GA_ROOTOWNER on
// Windows), when that is another window (review3 S1). A browser's popup (an
// autofill dropdown, a select list, a menu) is a top-level window of its own
// with no title; its owner is the main window, whose title is the one the
// where-observer holds, so a site on the list covers the popup too, as the
// Mac's ordinary window under the point does (desktopNeverAtMac).
func neverRootAndOwner(root, owner uintptr, name func(uintptr) [2]string) [][2]string {
	named := [][2]string{name(root)}
	if owner != 0 && owner != root {
		named = append(named, name(owner))
	}
	return named
}

// neverHosts are programs that show other apps' content in their own
// process: a WebView2 app's page, a Store app's frame. An element of one is
// not that program's (review4 D8b).
var neverHosts = map[string]bool{"msedgewebview2": true, "applicationframehost": true}

// neverHostOwner names an element by the first of its process names (its
// own, then each ancestor's, outward) that is not a host; ok is false when
// every one is, and then the app it belongs to cannot be told.
func neverHostOwner(names []string) (string, bool) {
	for _, name := range names {
		if name != "" && !neverHosts[notchAppKey(name)] {
			return name, true
		}
	}
	return "", false
}

// desktopNeverReadWords is what a refused read gives the agent to say (owner,
// 11 Dec 2026, D1): what only reads a window (an element tree, a find, a
// field's value, a picture of the screen) is refused there too.
const desktopNeverReadWords = "That is an app or site you told me never to watch, so I read nothing there."

// desktopNeverRead is desktopNeverWatched for a read: same rule, same code.
func desktopNeverRead(method, app, title string) error {
	if !notchWhere.NeverWatches(notchAppKey(app), title) {
		return nil
	}
	return desktopNeverReadRefusal(method)
}

func desktopNeverReadRefusal(method string) error {
	return &codedError{code: desktopNeverWatchedCode, err: fmt.Errorf("%s refused, nothing was read: %s", method, desktopNeverReadWords)}
}

// neverBlankTitle is a window's title as a list of windows gives it: none for
// a window the person never watches, which is still listed (D1).
func neverBlankTitle(app, title string) string {
	if notchWhere.NeverWatches(notchAppKey(app), title) {
		return ""
	}
	return title
}

// neverHostedNames is what an element with no window found is judged by
// (review4b F1): the app around a host when the walk found one; otherwise the
// names as they are, so that a walk that failed part way, or a dead element
// whose program cannot be read, goes ahead unless one of them is itself
// listed. The sidecar fails open where it cannot tell, and a dead element is
// then refused by the stale-element check, with its hint.
func neverHostedNames(names []string) [][2]string {
	if app, ok := neverHostOwner(names); ok {
		return [][2]string{{app, ""}}
	}
	out := make([][2]string, 0, len(names))
	for _, name := range names {
		out = append(out, [2]string{name, ""})
	}
	return out
}

// desktopNeverWatchedRefusal is the refusal itself.
func desktopNeverWatchedRefusal(method string) error {
	return &codedError{code: desktopNeverWatchedCode, err: fmt.Errorf("%s refused, nothing was done: %s", method, desktopNeverWatchedWords)}
}
