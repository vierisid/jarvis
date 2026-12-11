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

// desktopNeverWatchedRefusal is the refusal itself.
func desktopNeverWatchedRefusal(method string) error {
	return &codedError{code: desktopNeverWatchedCode, err: fmt.Errorf("%s refused, nothing was done: %s", method, desktopNeverWatchedWords)}
}
