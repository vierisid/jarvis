package main

// The notch's two pairs of keys, read without any permission.
//
// The keys are watched with an event tap on macOS (notch_keys_darwin.go), and
// a tap needs the Accessibility permission. A person who has not given it yet,
// or whose Mac does not honour it, had a notch that only the mouse could
// answer: on the third run on a real Mac (19 November 2026) the permission was
// switched on and macOS still refused, and the first Mac user stopped there
// ("it doesnt work the hotkeys that are crucial").
//
// The two pairs are modifier keys, and which modifiers are down is something
// any program may ask at any time. So without the tap the keyboard is not
// heard but looked at, many times a second: which modifiers are down now, how
// many keys have gone down since the system started (a count, never which),
// and whether Esc is down. That is enough for the pairs: held, tapped, and
// "another key came in between", which is what tells a tap of Option + Cmd
// from Option + Cmd + D.
//
// What it cannot do is keep a key from the app in front. Esc is heard and
// acted on, and the app in front gets it too. And the mouse is not seen, so
// drawing round a thing while the pair is held still needs the permission.
//
// With the permission the two pairs are read the same way, and the taps are
// kept only for what needs them: keeping Esc from the app in front, and the
// pointer for drawing. On a real Mac (17 December 2026) a tap that heard the
// pairs heard the talk pair once and then not again, while the keyboard's
// own state was right all along. That Mac had another app's slow filter on
// the modifier keys (Wispr Flow Companion, events held for 2 to 53 seconds),
// but the tap failed the same way with every Wispr process quit: why it
// stopped is not established (a tap switched off by the system, or Secure
// Event Input in another app, are the leads the log now looks for).
//
// What a program can do: an ordinary program cannot change the keyboard's
// own state (the HID state). One allowed to post events at the HID level (it
// needs the Accessibility permission or its own to post events) may be able
// to, and so to press the pair; such a program can already type and click
// anywhere, so that is no new power. A tap could tell those apart by the
// poster; the state cannot. The notch's own presses (jarvis_mac_press and
// jarvis_mac_type, notch_mac_darwin.go) are posted from a private event
// source to stay out of it; the desktop tools' typing goes through System
// Events (desktop_darwin.go), which posts ordinary events, and can still
// count as another key during a hold.
//
// This file is the turning of looks into the events the keys' engine takes
// (notch_keys.go), and the loop that looks (notchKeysPollRun). It has no
// platform in it; the looking itself is in notch_keys_darwin.go.

import (
	"sync/atomic"
	"time"
)

// notchKeyLook is the keyboard at one instant.
type notchKeyLook struct {
	// Which modifiers are down.
	Mods notchMods
	// How many keys have gone down since some fixed moment. Only ever compared
	// with the look before; it may wrap round.
	Downs uint32
	// Whether Esc is down.
	Esc bool
}

// notchPolled is one event for the engine.
type notchPolled struct {
	Kind notchKeyKind
	Mods notchMods
}

// The modifiers that make a key somebody's shortcut. Shift alone does not:
// Shift + a letter is typing.
const notchShortcutMods = notchModCtrl | notchModAlt | notchModMeta

// notchKeyPoll remembers the look before.
type notchKeyPoll struct {
	seen bool
	last notchKeyLook
	// Esc is the Esc tap's (the Mac with the Accessibility permission): it
	// is never told as Esc from here, only, like any key, as "another key"
	// while Ctrl, Option or Cmd is held, which is what the tap that heard
	// the pairs before told too.
	escByTap bool
}

// step takes the newest look and gives the events since the one before, in
// the order they are to be fed.
//
// The first look says nothing: a key that was already down when the watching
// began was not pressed for the notch.
func (p *notchKeyPoll) step(now notchKeyLook) []notchPolled {
	if p.escByTap {
		now.Esc = false
	}
	if !p.seen {
		p.seen, p.last = true, now
		return nil
	}
	was := p.last
	p.last = now
	var out []notchPolled
	// How many keys went down between the two looks. Modifiers are not counted
	// by the system among these.
	downs := now.Downs - was.Downs
	if now.Mods != was.Mods {
		// A key that went down in the same instant as modifiers came up was
		// pressed while they were held: it is told first, with them still down,
		// or the letting go would read as a clean tap.
		heldBefore := was.Mods&notchShortcutMods != 0
		releasing := now.Mods&^was.Mods == 0
		if downs > 0 && heldBefore && releasing && !(now.Esc && !was.Esc) {
			out = append(out, notchPolled{Kind: notchKeyOther, Mods: was.Mods})
			downs = 0
		}
		out = append(out, notchPolled{Kind: notchKeyModifiers, Mods: now.Mods})
	}
	if now.Esc != was.Esc {
		if now.Esc {
			out = append(out, notchPolled{Kind: notchKeyEscDown, Mods: now.Mods})
			// Esc going down is one of the keys counted.
			if downs > 0 {
				downs--
			}
		} else {
			out = append(out, notchPolled{Kind: notchKeyEscUp, Mods: now.Mods})
		}
	}
	// On the look where the modifiers first appear, the keys counted since
	// the look before cannot be told apart from typing that ended just
	// before the modifiers went down (the last letter of a word, then the
	// talk pair at once); with looks up to notchKeysPollIdle apart that is
	// common. They are not counted: a key pressed with the pair held is
	// still seen on the next look, notchKeysPollHeld later.
	if was.Mods == 0 && now.Mods != 0 {
		downs = 0
	}
	// Any other key matters only while Ctrl, Option or Cmd is held, as with
	// the tap: plain typing is never told to the engine.
	if downs > 0 && now.Mods&notchShortcutMods != 0 {
		out = append(out, notchPolled{Kind: notchKeyOther, Mods: now.Mods})
	}
	return out
}

// reset forgets the look before, so the next one says nothing. For a watch
// that was interrupted: what happened meanwhile was not seen.
func (p *notchKeyPoll) reset() { p.seen = false }

// How often the keyboard is looked at: every notchKeysPollHeld while any
// modifier is down, and every notchKeysPollIdle while none is. A pair always
// begins with a modifier going down, so the slow looks only decide how soon
// that is seen: up to notchKeysPollIdle late, which delays the start of the
// talking (and of the hold, measured from when the pair is seen) by as much.
// From then on the looks are quick, so the hold time and a tap of the yes
// pair (a tenth of a second or so) are seen as before. A whole tap of a pair
// shorter than notchKeysPollIdle, both keys down and up between two looks,
// is missed. Each look is two or three reads of the keyboard's state, and no
// allocation; the slow looks keep an idle machine from waking this process
// 125 times a second.
const (
	notchKeysPollHeld = 8 * time.Millisecond
	notchKeysPollIdle = 40 * time.Millisecond
)

// notchKeysPollTiming is the two intervals (tests make them short).
type notchKeysPollTiming struct{ held, idle time.Duration }

var notchKeysPollDefault = notchKeysPollTiming{held: notchKeysPollHeld, idle: notchKeysPollIdle}

// next is how long until the next look, after the one just taken.
func (p *notchKeyPoll) next(timing notchKeysPollTiming) time.Duration {
	if p.seen && p.last.Mods != 0 {
		return timing.held
	}
	return timing.idle
}

// A gap longer than this between two looks (the machine slept, or the
// process was held up): what the keyboard did meanwhile was not seen, so no
// key can be taken as still down.
const notchKeysPollGap = time.Second

// notchKeysPollRun feeds the keyboard from looks at the keyboard's state
// (read) until quit is closed. It is the only thing that tells the keys
// about the modifiers and about other keys, with the permission and without
// it: one source, so a press is never told twice. escByTap: while it holds,
// Esc is the Esc tap's (notchKeyPoll.escByTap); nil, or once it is cleared
// (the system refused the Esc tap), Esc is read here too.
func notchKeysPollRun(kb *notchKeyboard, read func() notchKeyLook, timing notchKeysPollTiming, escByTap *atomic.Bool, quit <-chan struct{}) {
	var poll notchKeyPoll
	timer := time.NewTimer(poll.next(timing))
	defer timer.Stop()
	last := time.Now()
	for {
		select {
		case <-quit:
			return
		case now := <-timer.C:
			if now.Sub(last) > notchKeysPollGap {
				poll.reset()
				kb.reset()
			}
			last = now
			poll.escByTap = escByTap != nil && escByTap.Load()
			for _, e := range poll.step(read()) {
				kb.key(e.Kind, e.Mods)
			}
			timer.Reset(poll.next(timing))
		}
	}
}
