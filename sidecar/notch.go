package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"runtime"
	"sync"
	"sync/atomic"
	"time"
)

// The notch: a desktop surface the brain can ask this app to host.
//
// Whether it is hosted is the brain's decision alone. This app advertises
// CapNotch to say it understands notch.*, and hosts nothing until the brain
// sends notch.configure {enabled: true}. The switch lives in memory and does
// not outlive the connection that set it (see connectAndServe): a brain that
// reconnects with the notch off never mentions it, so the state has to fall
// back to off by itself or a stale "on" would survive a brain restart. Turning
// the switch off, by request or by disconnect, also takes the window away.
//
// The reply to notch.configure names the surface this build can show, so the
// brain can tell "accepted, nothing to show" from "ready for notch.spawn".
const (
	notchSurfaceNone   = "none"   // understands the switch, cannot show a window
	notchSurfaceWindow = "window" // can host the notch's window (notch_host.go)
)

// notchWindowBuilt says whether this system has the notch's window: its
// shape, click-through and keys are built for Windows and macOS only. Off
// them there is no notch (owner, 10 Dec 2026): notch.configure answers
// "none" and the window handlers are not offered. A var so tests can flip it.
var notchWindowBuilt = runtime.GOOS == "windows" || runtime.GOOS == "darwin"

// The same reply says whether this machine can watch the keyboard for the
// notch's keys, so the brain knows a notch that only the mouse can answer.
const (
	notchKeysNone    = "none"    // not built for this system
	notchKeysWatch   = "watch"   // can watch for them
	notchKeysBlocked = "blocked" // the system has not allowed it yet, and there is no other way
	// The two pairs work, read from the keyboard's state without a permission
	// (macOS without Accessibility). Esc is not kept from the app in front and
	// the pointer is not seen.
	notchKeysPairs = "pairs"
)

// A message between the brain and the notch's page may be this long, as JSON
// text. A line of the notch is a few hundred bytes; this is room for a sheet.
const notchMessageMax = 64 * 1024

// NotchService holds the switch the brain last set, the panels the window is
// opened through, and the two ends of the line between the brain and the
// notch's page.
//
// That line runs through this app because this app's connection to the brain
// is the one that is signed in for good and comes back by itself. A page that
// talked to the brain directly would hang on a session that ends after twelve
// hours. This app carries the messages and reads none of them: what they say
// is between the brain and the page.
type NotchService struct {
	enabled   atomic.Bool
	mu        sync.Mutex
	panels    PanelService
	toPage    func(script string) // runs a script in the page; nil while no page is up
	toBrain   func(text string)   // sends the brain one message; nil while not connected
	dashboard func()              // opens the dashboard's window on this machine; nil when it cannot
	// The keys (notch_keyboard.go). pairs is what the settings say; keys is
	// the watch on the keyboard, which exists only while a page is up.
	pairs notchKeyPairs
	keys  *notchKeyboard
	// Whether the page says Esc would do something on the notch, and whether
	// the window is out of sight (behind a fullscreen video). Esc is taken
	// from the app in front only when the first holds and the second does
	// not (wantEsc, setHidden). Nor is it taken while the page that said so
	// has stopped answering (setStalled, notch_pulse.go): what a page said
	// before it hung is not something Esc can be kept from every app for.
	escWanted bool
	hidden    bool
	stalled   bool
	// The page's lease on Esc (__notch_esc_lease, notch_host.go): a claim
	// stands this long after the page last said it, and lapses if it is not
	// said again. 0 is no lease: a page that never sends one keeps Esc until
	// it says false, as before the lease. escSaid is when the page last said
	// whether it wants Esc (a claim is only ever timed from a true).
	escLease time.Duration
	escSaid  time.Time
}

// notch is the process-wide service. It is safe before any connection exists:
// the zero value is "off, no surface".
var notch = &NotchService{}

// notchTalk makes a recording while the talk keys are held (notch_talk.go).
// It has no microphone until a connection gives it one.
var notchTalk = newNotchTalker()

// usePanels records the panel service the notch's window is opened through.
// nil means this build or machine has no windows to offer.
func (n *NotchService) usePanels(panels PanelService) {
	n.mu.Lock()
	n.panels = panels
	n.mu.Unlock()
}

// surface names what this app can show right now.
func (n *NotchService) surface() string {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.panels == nil {
		return notchSurfaceNone
	}
	return notchSurfaceWindow
}

// closeSurface takes the notch's window away if there is one. It reports
// whether a window was closed.
func (n *NotchService) closeSurface() bool {
	n.mu.Lock()
	panels := n.panels
	n.mu.Unlock()
	if panels == nil {
		return false
	}
	err := panels.Close(notchPanelID)
	if err != nil {
		if !errors.Is(err, ErrPanelUnknown) {
			log.Printf("[notch] closing the window: %v", err)
		}
		return false
	}
	log.Printf("[notch] window closed")
	return true
}

// Configure sets the switch and reports whether it changed. Turning it off
// closes the window.
func (n *NotchService) Configure(enabled bool) bool {
	changed := n.enabled.Swap(enabled) != enabled
	if !enabled {
		// The keys first, and at once: closing the window takes a moment, and
		// for that moment Esc must not still be taken from the app in front.
		n.stopKeys()
		n.closeSurface()
		// And what the hands do is no longer watched: nobody is left to tell.
		notchWatchOff()
		// Nor is a call listened to with the notch off. (The connection's
		// session hears the same word from the read loop:
		// notchConfigureOnSession.)
		notchCalls.Stop("off")
	}
	return changed
}

// Enabled reports the switch as the brain last set it on this connection.
func (n *NotchService) Enabled() bool {
	return n.enabled.Load()
}

// errNotchOff answers a request that reads the screen or acts on it while the
// switch is off.
var errNotchOff = errors.New("the notch is switched off")

// notchOnly lets a request through only while the switch is on.
//
// With the switch off this program is told nothing of where it must not
// look, so every check it has would let everything through: a picture of a
// window would be taken whatever the window was. Only a brain that breaks
// its own rule asks then, and it is refused here, not trusted.
func notchOnly(svc *NotchService, name string, handler RPCHandler) RPCHandler {
	return func(params map[string]any) (*RPCResult, error) {
		if !svc.Enabled() {
			return nil, fmt.Errorf("%s: %w", name, errNotchOff)
		}
		return handler(params)
	}
}

// Reset turns the switch off and says why, if it was on.
func (n *NotchService) Reset(reason string) {
	if n.Configure(false) {
		log.Printf("[notch] switch off (%s)", reason)
	}
}

// attachPage records how to run a script in the notch's page. The window calls
// it when the page's functions are bound, and detachPage before the web view
// goes away.
func (n *NotchService) attachPage(run func(script string)) {
	n.mu.Lock()
	n.toPage = run
	n.mu.Unlock()
}

// watchKeys starts the watch on the keyboard. The window calls it once its
// page is attached, and detachPage ends it: the keys are watched for as long
// as there is a page to tell, and no longer. With no notch on screen nothing
// looks at the keyboard.
func (n *NotchService) watchKeys() {
	n.mu.Lock()
	pairs, running, attached := n.pairs, n.keys != nil, n.toPage != nil
	n.mu.Unlock()
	if running || !attached {
		return
	}
	if !pairs.valid() {
		pairs = notchDefaultPairs(runtime.GOOS)
	}
	kb := newNotchKeyboard(pairs, func(action notchKeyAction) {
		// A notch nobody can see has nothing a yes could mean. Told to the
		// page it opened Home there, unseen, and could take the keyboard
		// from the film.
		if action == notchKeyYes && n.isHidden() {
			return
		}
		// The microphone first: it must not wait on the page.
		notchTalk.key(action)
		n.runInPage(notchKeyScript(action))
	}, nil)
	// While the talk pair is down the pointer is the look's (notch_looker.go).
	kb.look = notchLooker
	if err := kb.watch(); err != nil {
		log.Printf("[notch] keys: not watching: %v", err)
		return
	}
	n.useKeys(kb)
}

// useKeys makes kb the watch on the keyboard and tells it what the page
// already claimed of Esc, lease and all.
func (n *NotchService) useKeys(kb *notchKeyboard) {
	n.mu.Lock()
	n.keys = kb
	want, until := n.takesEsc()
	n.mu.Unlock()
	kb.wantEscUntil(want, until)
}

// detachPage returns only when no message is on its way into the page, so the
// web view can be destroyed after it. The watch on the keyboard ends with it.
func (n *NotchService) detachPage() {
	n.mu.Lock()
	n.toPage = nil
	// What the page wanted, where its window was and whether it answered go
	// with it.
	n.escWanted, n.hidden, n.stalled = false, false, false
	n.escLease, n.escSaid = 0, time.Time{}
	n.mu.Unlock()
	n.stopKeys()
}

// stopKeys ends the watch on the keyboard, if there is one.
func (n *NotchService) stopKeys() {
	n.mu.Lock()
	kb := n.keys
	n.keys = nil
	n.mu.Unlock()
	if kb != nil {
		kb.close()
		// If the person was talking, that ends here and nothing of it is
		// sent. It is said to the microphone directly: what the keys say is
		// carried by the watch, and the watch has just ended, so the "talk
		// cancelled" it would have carried reached nobody. The microphone
		// then stayed open to its cap and the recording went to the brain.
		notchTalk.key(notchKeyTalkCancel)
	}
}

// runInPage runs a script in the notch's page, if there is one.
func (n *NotchService) runInPage(script string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.toPage != nil {
		n.toPage(script)
	}
}

// SetKeyPairs takes the pairs the settings name. A watch that is running
// changes to them at once, and the page is told so its hints show them.
func (n *NotchService) SetKeyPairs(pairs notchKeyPairs) {
	if !pairs.valid() {
		pairs = notchDefaultPairs(runtime.GOOS)
	}
	n.mu.Lock()
	n.pairs = pairs
	kb := n.keys
	n.mu.Unlock()
	if kb != nil {
		kb.setPairs(pairs)
		n.runInPage(notchPairsScript(pairs))
	}
}

// KeyPairs is the pairs in force.
func (n *NotchService) KeyPairs() notchKeyPairs {
	n.mu.Lock()
	defer n.mu.Unlock()
	if !n.pairs.valid() {
		return notchDefaultPairs(runtime.GOOS)
	}
	return n.pairs
}

// wantEsc is the page saying whether Esc would do anything on the notch now.
// A page with a lease says true again before it runs out; each saying renews
// it.
func (n *NotchService) wantEsc(want bool) { n.wantEscAt(want, time.Now()) }

func (n *NotchService) wantEscAt(want bool, now time.Time) {
	n.mu.Lock()
	n.escWanted, n.escSaid = want, now
	kb := n.keys
	take, until := n.takesEsc()
	n.mu.Unlock()
	if kb != nil {
		kb.wantEscUntil(take, until)
	}
}

// Bounds on the lease a page asks for. Shorter than the floor would lapse
// between two renewals of a page timer that is a little late; longer than the
// ceiling is hardly a lease. The page asks for 6 s (NOTCH_ESC_LEASE_MS).
const (
	notchEscLeaseMin = time.Second
	notchEscLeaseMax = time.Minute
)

// setEscLease is the page saying that it says its claim on Esc again well
// within ms, so a claim not said again for that long may lapse. 0, less, or
// not a number takes the lease away: the claim then stands until false.
func (n *NotchService) setEscLease(ms float64) {
	var lease time.Duration
	if ms > 0 { // not for 0, less, or NaN
		ms = math.Max(float64(notchEscLeaseMin/time.Millisecond), math.Min(ms, float64(notchEscLeaseMax/time.Millisecond)))
		lease = time.Duration(ms) * time.Millisecond
	}
	n.mu.Lock()
	n.escLease = lease
	kb := n.keys
	take, until := n.takesEsc()
	n.mu.Unlock()
	if kb != nil {
		kb.wantEscUntil(take, until)
	}
}

// setHidden is the window saying whether it is out of sight: hidden behind a
// fullscreen video. A notch nobody can see takes no Esc from the app in
// front. Esc there is how a person leaves the fullscreen, and it was eaten by
// an answer left on a notch they could not see.
func (n *NotchService) setHidden(hidden bool) {
	n.mu.Lock()
	n.hidden = hidden
	kb := n.keys
	take, until := n.takesEsc()
	n.mu.Unlock()
	if kb != nil {
		kb.wantEscUntil(take, until)
	}
}

// setStalled is the pulse saying whether the page has stopped answering, or
// the thread its window runs on has stopped running (notch_pulse.go). Until
// it answers again Esc is the app's: the page cannot say that it no longer
// wants it.
func (n *NotchService) setStalled(stalled bool) {
	n.mu.Lock()
	n.stalled = stalled
	kb := n.keys
	take, until := n.takesEsc()
	n.mu.Unlock()
	if kb != nil {
		kb.wantEscUntil(take, until)
	}
}

// takesEsc is whether Esc is kept from the app in front right now: the page
// says it would do something, the window can be seen, and the page is there
// to hear it. until is when that lapses unless the page says it again (its
// lease); the zero time when it has no lease. The keys judge until against
// each Esc as it comes (notchKeys.escClaimed), so a lapse needs no timer:
// the first Esc after it goes to the app in front, and the next renewal takes
// Esc back. With the lock held.
func (n *NotchService) takesEsc() (take bool, until time.Time) {
	take = n.escWanted && !n.hidden && !n.stalled
	if take && n.escLease > 0 {
		until = n.escSaid.Add(n.escLease)
	}
	return take, until
}

func (n *NotchService) isHidden() bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.hidden
}

// notchPairsFromSettings reads the two pairs as the settings write them. An
// empty or unreadable pair, or the same pair twice, falls back to this
// system's defaults: a typo in a file must not leave the notch without keys.
func notchPairsFromSettings(talk, yes, goos string) notchKeyPairs {
	pairs := notchDefaultPairs(goos)
	if p, err := notchParsePair(talk); err == nil {
		pairs.Talk = p
	}
	if p, err := notchParsePair(yes); err == nil {
		pairs.Yes = p
	}
	if !pairs.valid() {
		return notchDefaultPairs(goos)
	}
	return pairs
}

// OnOpenDashboard sets how the dashboard is opened on this machine.
func (n *NotchService) OnOpenDashboard(open func()) {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.dashboard = open
}

// OpenDashboard opens the dashboard's window, as the tray's own entry does.
// It reports whether there was a way to.
func (n *NotchService) OpenDashboard() bool {
	n.mu.Lock()
	open := n.dashboard
	n.mu.Unlock()
	if open == nil {
		return false
	}
	open()
	return true
}

// OnMessage sets where the page's messages go. nil while no brain is connected.
func (n *NotchService) OnMessage(send func(text string)) {
	n.mu.Lock()
	n.toBrain = send
	n.mu.Unlock()
}

// Push hands the page one message from the brain. The page receives it as the
// argument of window.__notch_receive.
func (n *NotchService) Push(message any) error {
	if message == nil {
		return fmt.Errorf("missing required parameter: message")
	}
	raw, err := json.Marshal(message)
	if err != nil {
		return fmt.Errorf("the message is not JSON: %w", err)
	}
	if len(raw) > notchMessageMax {
		return fmt.Errorf("the message is %d bytes, the limit is %d", len(raw), notchMessageMax)
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.toPage == nil {
		return fmt.Errorf("the notch's page is not up")
	}
	n.toPage(notchReceiveScript(raw))
	return nil
}

// notchReceiveScript is the script that hands the page one message. raw is
// JSON as encoding/json writes it: every character that could end a script or
// a line early is escaped, so it can stand in the script as it is.
func notchReceiveScript(raw []byte) string {
	return "window.__notch_receive&&window.__notch_receive(" + string(raw) + ");"
}

// fromPage takes one message from the page for the brain. It must be JSON
// text; nothing else about it is looked at.
func (n *NotchService) fromPage(text string) error {
	if len(text) > notchMessageMax {
		return fmt.Errorf("the message is %d bytes, the limit is %d", len(text), notchMessageMax)
	}
	if !json.Valid([]byte(text)) {
		return fmt.Errorf("the message is not JSON")
	}
	n.mu.Lock()
	send := n.toBrain
	n.mu.Unlock()
	if send == nil {
		return fmt.Errorf("no brain is connected")
	}
	send(text)
	return nil
}

// notch.push - the brain hands the notch's page one message.
//
//	Params: { "message": any JSON value }
//	Result: { "pushed": true }
func makeNotchPushHandler(svc *NotchService) RPCHandler {
	return func(params map[string]any) (*RPCResult, error) {
		if !svc.Enabled() {
			return nil, fmt.Errorf("the notch is off: notch.configure {enabled: true} comes first")
		}
		if err := svc.Push(params["message"]); err != nil {
			return nil, err
		}
		return &RPCResult{Result: map[string]any{"pushed": true}}, nil
	}
}

// notch.open_dashboard - the brain asks for the dashboard to be opened here.
// A line on the notch that cannot be answered with a key says where it can be
// answered, and yes on it opens that place. Nothing is decided by opening it.
//
//	Params: none
//	Result: { "opened": bool }
func makeNotchOpenDashboardHandler(svc *NotchService) RPCHandler {
	return func(params map[string]any) (*RPCResult, error) {
		if !svc.Enabled() {
			return nil, fmt.Errorf("the notch is off: notch.configure {enabled: true} comes first")
		}
		return &RPCResult{Result: map[string]any{"opened": svc.OpenDashboard()}}, nil
	}
}

// notch.configure - the brain tells this app whether to host the notch.
//
//	Params: { "enabled": bool }
//	Result: { "configured": true, "enabled": bool, "surface": "none" | "window",
//	          "keys": "none" | "watch" | "blocked" }
func makeNotchConfigureHandler(svc *NotchService) RPCHandler {
	return func(params map[string]any) (*RPCResult, error) {
		raw, ok := params["enabled"]
		if !ok {
			return nil, fmt.Errorf("missing required parameter: enabled")
		}
		enabled, ok := raw.(bool)
		if !ok {
			return nil, fmt.Errorf("enabled must be a boolean")
		}
		surface := svc.surface()
		if svc.Configure(enabled) {
			if enabled {
				log.Printf("[notch] switch on (surface: %s)", surface)
			} else {
				log.Printf("[notch] switch off (brain)")
			}
		}
		return &RPCResult{Result: map[string]any{
			"configured": true,
			"enabled":    enabled,
			"surface":    surface,
			"keys":       platformNotchKeysAvailable(),
		}}, nil
	}
}
