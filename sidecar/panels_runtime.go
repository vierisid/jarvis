package main

import (
	"fmt"
	"log"
	"runtime"
	"sync"
	"sync/atomic"
	"time"
	"unsafe"

	webview "github.com/webview/webview_go"
)

// panelSharedLoop is true on platforms where one process-wide native run loop,
// owned elsewhere, services every panel window: the macOS tray's [NSApp run],
// and on Linux the GTK main loop the pebble overlays run (gtk_main_linux.go).
// There, panels must NOT start their own loop and every window/webview mutation
// must be marshalled onto that loop's thread. On Linux that is not optional: a
// panel running its own gtk_main beside the overlays' put two threads inside
// GTK and crashed the sidecar as the window opened. On Windows each panel
// goroutine owns its window and runs its own loop, so this is false.
const panelSharedLoop = runtime.GOOS == "darwin" || runtime.GOOS == "linux"

// uiSync runs fn on the thread that owns the panel windows and blocks until it
// finishes. On shared-loop platforms that's the loop's thread: Linux reaches it
// through gtkInvokeSync (runOnSharedUIThread, inline when already there), macOS
// through the webview's main-queue dispatch. On Windows the caller already owns
// the window so fn runs inline.
func uiSync(wv webview.WebView, fn func()) {
	if panelSharedLoop && runOnSharedUIThread(fn) {
		return
	}
	if !panelSharedLoop || wv == nil {
		fn()
		return
	}
	done := make(chan struct{})
	wv.Dispatch(func() {
		defer close(done)
		fn()
	})
	<-done
}

// panelImpl wraps a single webview window and the channel used to control it.
type panelImpl struct {
	spec       PanelSpec
	wvMu       sync.RWMutex    // guards wv; see setWV/loadWV/clearWV/fireSummon
	wv         webview.WebView // set once by the runner goroutine, cleared at teardown
	ready      chan struct{}   // closed once wv is set + flags applied
	done       chan struct{}   // closed when Run() returns
	following  atomic.Bool     // when true, cursor-tracker actively moves window
	followStop chan struct{}   // closed by Close()/Stop() to halt the tracker
	hotkeyStop func()          // unregister + stop the hotkey listener
	// createFailed is set, before ready is closed, when the webview could not
	// be created, so Spawn can report the failure instead of an id for a window
	// that will never exist. Read only after <-ready.
	createFailed bool
	// Shared-loop teardown (macOS, Linux): uiClosed is closed (once) when the
	// window is gone so the spawn goroutine, which does not run its own loop
	// there, can return. Unused on Windows (it blocks in wv.Run()).
	uiClosed    chan struct{}
	uiCloseOnce sync.Once
}

// setWV / loadWV guard the webview handle, which is written once by the runner
// goroutine and read concurrently by the close-watcher, the hotkey listener, and
// the service methods (Close/Focus/SetInteractiveRegions/...). loadWV returns
// nil until the runner has assigned it and again once teardown has cleared it.
// Callers must snapshot once and reuse the local, not call loadWV twice in a
// nil-check + use.
func (p *panelImpl) setWV(wv webview.WebView) {
	p.wvMu.Lock()
	p.wv = wv
	p.wvMu.Unlock()
}

func (p *panelImpl) loadWV() webview.WebView {
	p.wvMu.RLock()
	defer p.wvMu.RUnlock()
	return p.wv
}

// clearWV drops the handle at teardown, before the hotkey is stopped and the
// engine destroyed. It takes the write lock, so from the moment it returns
// a summon callback that was claimed before the hotkey was invalidated (#587:
// such a callback may still start after stop() returns) finds nothing to
// dispatch to, and none is between loading the handle and queuing work on it
// (fireSummon holds the read lock across both).
func (p *panelImpl) clearWV() {
	p.wvMu.Lock()
	p.wv = nil
	p.wvMu.Unlock()
}

// panelService is the cross-platform PanelService implementation. The actual
// window-flag work (always-on-top, transparent, frameless, click-through) is
// delegated to applyPlatformFlags which is implemented per OS in panels_<os>.go.
type panelService struct {
	mu              sync.Mutex
	reg             *panelRegistry
	boundsChangedCb func(id PanelID, x, y, w, h int)
	closedCb        func(id PanelID)
}

// NewPanelService constructs a PanelService that uses webview_go for window
// hosting. macOS callers should ensure the main goroutine runs the first
// webview's event loop on the main OS thread (see runPanelMainLoop).
func NewPanelService() PanelService {
	return &panelService{reg: newPanelRegistry()}
}

// spawnReadyWait bounds how long Spawn waits for a new window to be created (or
// fail) before answering. WebView2's first environment in a login session can
// take several seconds, and the answer matters: it is how the brain learns
// whether its first-run dashboard really opened.
const spawnReadyWait = 10 * time.Second

// panelLoopWait is how long a window's creation waits for the app's own loop
// where it has to (macOS). The tray is up within a moment of the start; this
// is for a start that is slow, not for one that never comes. Under
// spawnReadyWait, so a caller hears "not made" from the creation itself.
const panelLoopWait = 8 * time.Second

// deleteIf removes id's entry only while it still belongs to handle, so a panel
// tearing down late cannot remove a newer panel that has since taken its id.
func (r *panelRegistry) deleteIf(id PanelID, handle any) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if e, ok := r.entries[id]; ok && e.handle == handle {
		delete(r.entries, id)
	}
}

func (s *panelService) Spawn(spec PanelSpec) (PanelID, error) {
	if err := validateSpec(spec); err != nil {
		return "", err
	}
	spec = resolveSpec(spec)
	// Waiting out a same-id panel below gets half the budget, and this panel's
	// own creation still gets all of spawnReadyWait afterwards: a creation that
	// started late must not be reported as opened just because the wait before it
	// used up the time. Both together (plus the panel token mint in the RPC
	// handler) stay well inside the brain's RPC timeout.
	deadline := time.Now().Add(spawnReadyWait / 2)

	s.mu.Lock()
	if !spec.MultiInstance {
		// A same-id panel that is still being created is waited out, bounded,
		// before answering. Two opens of the dashboard can race (the brain's
		// first-run intro and the sidecar's own open-at-startup), and answering
		// "panel already exists" while the other creation is still running would
		// tell the loser the dashboard is up even when that creation then fails.
		// A failed creation removes its entry before it signals ready, so the
		// re-check sees the truth; with several waiters, the first to wake
		// creates and the rest wait on that creation in turn.
		for {
			e, exists := s.reg.get(spec.ID)
			if !exists {
				break
			}
			pending, creating := e.handle.(*panelImpl)
			if creating {
				select {
				case <-pending.ready:
					creating = false
				default:
				}
			}
			remaining := time.Until(deadline)
			if !creating || remaining <= 0 {
				s.mu.Unlock()
				return spec.ID, formatPanelError("spawn", spec.ID, ErrPanelExists)
			}
			s.mu.Unlock()
			select {
			case <-pending.ready:
			case <-time.After(remaining):
			}
			s.mu.Lock()
		}
	}
	impl := &panelImpl{
		spec:       spec,
		ready:      make(chan struct{}),
		done:       make(chan struct{}),
		followStop: make(chan struct{}),
		uiClosed:   make(chan struct{}),
	}
	if spec.FollowCursor {
		impl.following.Store(true)
	}
	s.reg.put(spec.ID, &panelEntry{spec: spec, handle: impl})
	s.mu.Unlock()

	go func() {
		// Each webview owns its goroutine. On macOS the first instance must
		// run on the main OS thread; the daemon is responsible for arranging
		// that via runPanelMainLoop. For non-macOS platforms LockOSThread is
		// a cheap no-op that keeps cgo callbacks consistent.
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()

		// Windows owns the loop and Destroys the webview after Run()
		// returns. Declared FIRST so defer LIFO runs it LAST: hotkey teardown,
		// follower shutdown, close(impl.done), and registry removal all happen
		// before the engine is freed — with Destroy first (the old order), the
		// still-registered summon hotkey could Dispatch into freed memory, and
		// a Close()/reopen could reach the dead entry. The delayShow reveal
		// timer and the close watcher are joined here too, for the same reason
		// (same fix as webview_reveal.go's stop). On the shared-loop platforms
		// the window closes under a loop this goroutine does not run. On macOS
		// webview's own on_window_will_close dispatch still references the
		// engine, so destroying it here frees the engine out from under it ->
		// use-after-free crash. On Linux ~gtk_webkit_engine pumps the GTK loop
		// from the calling thread, which is the two-threads-in-GTK crash again.
		// Leak the engine there instead (the timer and watcher are joined
		// either way). That is not always rare: the Linux palette opens and
		// closes on every Ctrl+K and leaks one small engine each time. TODO:
		// reclaim it, e.g. Destroy on the loop's thread after the destroy
		// signal, where the engine's own loop pump is a legal nested iteration.
		// wv/stopReveal/stopCloseWatch are populated later; they stay nil/no-op
		// on the webview.New failure path.
		var wv webview.WebView
		stopReveal := func() {}
		stopCloseWatch := func() {}
		stopNotch := func() {}
		defer func() {
			stopCloseWatch()
			stopReveal()
			stopNotch()
			if wv != nil && !panelSharedLoop {
				wv.Destroy()
			}
		}()

		defer s.reg.deleteIf(spec.ID, impl)
		defer close(impl.done)
		defer func() {
			// idempotent close — guard against double-close panic if
			// SetFollow already closed this channel before us.
			defer func() { _ = recover() }()
			close(impl.followStop)
		}()
		defer func() {
			if impl.hotkeyStop != nil {
				impl.hotkeyStop()
			}
		}()
		// Declared after the hotkey stop so it runs BEFORE it: a summon
		// callback claimed before the invalidation can still start after
		// hotkeyStop returns (#587), and by then it must find no webview to
		// dispatch to. The registry entry is deliberately NOT removed here:
		// Spawn treats a live entry as "this id is taken", and freeing it before
		// hotkeyStop would let a same-id respawn register the summon key while
		// this panel still holds the grab.
		defer impl.clearWV()

		// The loop this window will live under has to be there first. On macOS
		// it is not, for a moment at every start: the client connects before
		// the tray is set up, and a brain that asks for a window as soon as it
		// is connected (the notch) got one made on this goroutine with no app
		// delegate set. The engine then starts an app loop of its own, off the
		// main thread, and AppKit ends the process for it (the second run on a
		// Mac, 19 November 2026). Waited out, bounded; without the loop the
		// window is not made, and the caller is told so.
		if !panelLoopReady() {
			log.Printf("[panels] spawn(%s): the app's own loop is not up; the window was not made", spec.ID)
			impl.createFailed = true
			s.reg.deleteIf(spec.ID, impl)
			close(impl.ready)
			return
		}
		log.Printf("[panels] spawn(%s): creating webview", spec.ID)
		debug := false
		if platformBeforeWebview != nil {
			platformBeforeWebview()
		}
		wv = newPanelWebview(debug)
		if wv == nil {
			log.Printf("[panels] spawn(%s): could not create the webview — no display, webview runtime missing, or its init failed", spec.ID)
			impl.createFailed = true
			// Free the id before signalling, so whoever reads the failure (this
			// Spawn, or a same-id Spawn waiting on it) can create it again at once.
			s.reg.deleteIf(spec.ID, impl)
			close(impl.ready)
			return
		}
		impl.setWV(wv)
		log.Printf("[panels] spawn(%s): webview created", spec.ID)

		// Hide normal panels while the page loads, then reveal them once the
		// page fires `load` (the page keeps loading + rendering while hidden,
		// so it appears fully-formed instead of showing the empty webview that
		// fills + resizes as it loads). Fullscreen / cursor-follow panels (the
		// transparent overlays) must be visible from the start, so they opt out.
		// All window/webview setup below touches AppKit/GTK/WebKit objects,
		// which on the shared-loop platforms must run on that loop's thread (the
		// main thread on macOS, the GTK main loop's on Linux). uiSync marshals
		// the whole sequence there and blocks until done; on Windows it runs
		// inline on this goroutine. earlyHandle/handle/
		// delayShow are hoisted because later goroutines (follow, bounds, close
		// watcher) read them.
		var earlyHandle, handle unsafe.Pointer
		var delayShow bool
		uiSync(wv, func() {
			earlyHandle = wv.Window()
			if earlyHandle == nil && panelSharedLoop {
				// Shared loop: the window was destroyed between its creation and
				// this setup (a Close() or the user's close button got there
				// first), and the engine's calls below would each hit a null
				// window. Nothing to set up; end the panel.
				log.Printf("[panels] spawn(%s): window closed before setup", spec.ID)
				impl.uiCloseOnce.Do(func() { close(impl.uiClosed) })
				return
			}
			delayShow = !spec.Fullscreen && !spec.FollowCursor && earlyHandle != nil
			if delayShow {
				_ = platformSetWindowVisible(earlyHandle, false)
			}

			if spec.Title != "" {
				wv.SetTitle(spec.Title)
			}
			// Fullscreen mode (W2-T7) overrides bounds with the virtual screen
			// dimensions and positions the window at the virtual screen's origin
			// — secondary monitors extending left/up of primary have negative
			// origin coords. Page renders pebble at OS cursor pos via CSS.
			w, h := spec.Bounds.W, spec.Bounds.H
			if spec.Fullscreen {
				w, h = platformGetScreenSize()
			}
			if w > 0 || h > 0 {
				if w <= 0 {
					w = 200
				}
				if h <= 0 {
					h = 60
				}
				var hint webview.Hint = webview.HintNone
				if !spec.Resizable {
					hint = webview.HintFixed
				}
				wv.SetSize(w, h, hint)
				log.Printf("[panels] spawn(%s): size set to %dx%d (fullscreen=%v)", spec.ID, w, h, spec.Fullscreen)
			}

			handle = wv.Window()
			log.Printf("[panels] spawn(%s): native handle=%v", spec.ID, handle)
			if err := applyPlatformFlags(handle, spec); err != nil {
				log.Printf("[panels] applyPlatformFlags(%s): %v", spec.ID, err)
			}

			// Reposition fullscreen window to the virtual-screen origin so it
			// truly covers every connected monitor (secondaries can extend
			// left/up of primary, giving negative origin coords).
			if spec.Fullscreen {
				origX, origY := platformGetVirtualScreenOrigin()
				if err := platformMoveWindow(handle, origX, origY); err != nil {
					log.Printf("[panels] spawn(%s): move to (%d,%d): %v", spec.ID, origX, origY, err)
				} else {
					log.Printf("[panels] spawn(%s): positioned at virtual-screen origin (%d,%d)", spec.ID, origX, origY)
				}
			} else if spec.Bounds.X >= 0 && spec.Bounds.Y >= 0 {
				// W3-T3 — daemon passed an explicit top-left (restored from
				// ~/.jarvis/window-state.json, or palette positioning). The
				// sentinel for "let the sidecar pick" is x<0/y<0; treat
				// 0,0 and positive coords as authoritative and move there.
				// Use the keep-z-order variant so a non-always-on-top panel
				// doesn't get promoted to topmost just because we repositioned
				// it (platformMoveWindow does that for the cursor-follow path).
				if err := platformMoveWindowKeepZOrder(handle, spec.Bounds.X, spec.Bounds.Y); err != nil {
					log.Printf("[panels] spawn(%s): move to saved (%d,%d): %v", spec.ID, spec.Bounds.X, spec.Bounds.Y, err)
				} else {
					log.Printf("[panels] spawn(%s): positioned at saved (%d,%d)", spec.ID, spec.Bounds.X, spec.Bounds.Y)
				}
			} else if spec.Center && w > 0 && h > 0 {
				// The middle of the display the person works on (panels_centre.go).
				sw, sh := platformGetScreenSize()
				if platformPrimaryScreenSize != nil {
					sw, sh = platformPrimaryScreenSize()
				}
				// The size the window really has on this screen, where the
				// system says it: on a scaled display that is more than what
				// was asked for, and the middle is the middle of that.
				cw, ch := w, h
				if _, _, rw, rh, err := platformGetWindowRect(handle); err == nil && rw > 0 && rh > 0 {
					cw, ch = rw, rh
				}
				if sw > 0 && sh > 0 {
					x, y := panelCentred(sw, sh, cw, ch)
					if err := platformMoveWindowKeepZOrder(handle, x, y); err != nil {
						log.Printf("[panels] spawn(%s): move to the middle: %v", spec.ID, err)
					}
				}
			}
			if spec.Notch {
				// Top centre of the main display, cut to nothing until the page
				// reports its outline, and watched for the fullscreen rule.
				platformNotchSetUp(handle, impl.done)
			}

			// JS-callable bindings: page calls these directly via webview, no
			// daemon round-trip. Must be bound before Run.
			panelID := spec.ID
			if err := wv.Bind("__sidecar_set_regions", func(rects []PanelRect) error {
				return s.SetInteractiveRegions(panelID, rects)
			}); err != nil {
				log.Printf("[panels] spawn(%s): Bind(__sidecar_set_regions) failed: %v", spec.ID, err)
			}
			if err := wv.Bind("__sidecar_set_clickthrough", func(ct bool) error {
				return s.SetClickThrough(panelID, ct)
			}); err != nil {
				log.Printf("[panels] spawn(%s): Bind(__sidecar_set_clickthrough) failed: %v", spec.ID, err)
			}
			if spec.Notch {
				stopNotch = bindNotch(wv, handle)
			}

			// Reveal the (hidden) panel once its page has loaded, with a timeout
			// fallback so it never stays stuck hidden. Set up BEFORE Navigate so the
			// init script + binding apply to the loaded page.
			if !delayShow {
				// Overlay panels (fullscreen / cursor-follow) must be visible
				// immediately. The vendored webview creates the window hidden on
				// Windows, so show it now.
				_ = platformSetWindowVisible(earlyHandle, true)
			}
			if delayShow {
				// Re-assert hidden: applyPlatformFlags above may have re-shown the
				// window (its SetWindowPos uses SWP_SHOWWINDOW for always-on-top).
				_ = platformSetWindowVisible(earlyHandle, false)
				var panelShown atomic.Bool
				var revealStopped atomic.Bool
				showPanel := func() {
					if revealStopped.Load() {
						return // teardown won the race; the handle may be dead
					}
					select {
					case <-impl.uiClosed:
						// Shared loop: the window already closed under it.
						// uiClosed is closed ON THE LOOP'S THREAD (inside the
						// will-close notification on macOS, the destroy signal
						// on Linux), so a reveal closure queued behind it
						// reliably sees this and bails —
						// otherwise it would re-show and focus the closed
						// (frameless, registry-deleted) panel as an
						// unreachable zombie. revealStopped can't cover this:
						// the spawn goroutine sets it only after it wakes.
						return
					default:
					}
					if panelShown.CompareAndSwap(false, true) {
						if spec.Notch {
							// The notch never takes the keyboard by appearing.
							platformNotchReveal(earlyHandle)
							if panelTracksReveal {
								wv.Eval(panelRevealedScript)
							}
							return
						}
						_ = platformSetWindowVisible(earlyHandle, true)
						_ = platformFocusWindow(earlyHandle)
						if panelTracksReveal {
							// The 6s fallback can reveal a page still waiting on
							// `load`; tell it now rather than after `load` (#886).
							wv.Eval(panelRevealedScript)
						}
					}
				}
				// Injected at document start on each navigation: call the binding a
				// beat after `load` so the first paint is done before we reveal.
				// On Windows the script also keeps window.__jarvis_panel_revealed
				// false until the binding answers that the window is shown (#886).
				wv.Init(panelReadyInitScript(panelTracksReveal))
				_ = wv.Bind("__sidecar_panel_ready", func() bool {
					showPanel()
					return panelShown.Load()
				})
				if panelTracksReveal {
					// Asked at document start, so a page reloaded in a window
					// already shown is revealed at once rather than after `load`
					// (#1157). Only reads: it never reveals the window.
					_ = wv.Bind("__sidecar_panel_shown", func() bool {
						return panelShown.Load()
					})
				}
				// Timeout fallback, cancellable: stopReveal (joined by the defer
				// above before Destroy) keeps the Dispatch CALL off a freed
				// engine, and revealStopped keeps an already-queued closure off
				// a dead window handle (GTK idle sources survive gtk_main_quit).
				revealDone := make(chan struct{})
				revealFinished := make(chan struct{})
				go func() {
					defer close(revealFinished)
					select {
					case <-time.After(6 * time.Second):
						wv.Dispatch(func() { showPanel() })
					case <-revealDone:
					}
				}()
				var stopOnce sync.Once
				stopReveal = func() {
					stopOnce.Do(func() {
						revealStopped.Store(true)
						close(revealDone)
					})
					<-revealFinished
				}
			}

			// Log why a page failed to load, so a refused or unreachable load
			// leaves a reason in sidecar.log instead of only a blank window.
			// macOS only (panels_loadfail_darwin.go); a no-op elsewhere.
			installPanelLoadFailureLog(wv, spec.ID)

			// Send the dashboard's window.open / target=_blank OAuth "connect"
			// flows to the system browser instead of a nested embedded window
			// (Google/Clerk refuse OAuth inside an embedded webview). Installed
			// on the UI thread before the first navigation. No-op where
			// unsupported; failures leave the old behaviour, never break the panel.
			if installPanelExternalNav(wv) {
				// Tell the page, because it cannot tell on its own and the
				// difference matters to what it says next.
				//
				// The handler opens the URL in the system browser and returns
				// no view, which is what window.open evaluating to null means
				// here -- indistinguishable from a blocked popup. The dashboard
				// reads null as failure and prints "open this link yourself",
				// which is wrong the moment we DID open it, and is the more
				// confusing half of the bug: the browser comes up and the page
				// still tells you it didn't.
				//
				// Set before the first Navigate and re-injected on every
				// navigation (Init), so a page that reads it during module init
				// sees it.
				wv.Init("window.__jarvisOpensExternally = true;")
			}

			// The notch window stays on the brain's page: a navigation away
			// from its origin is refused (notch_nav.go). Before the first one.
			if spec.Notch {
				installNotchNavGuard(wv, spec.URL)
			}

			if spec.URL != "" {
				wv.Navigate(spec.URL)
				log.Printf("[panels] spawn(%s): navigated to %s", spec.ID, redactPanelURL(spec.URL))
			}

			// Shared-loop platforms (macOS, Linux): panels don't run their own
			// loop, so we can't rely on wv.Run() returning when the window
			// closes. Observe the window's close to signal teardown (clears the
			// registry so a reopen makes a fresh window instead of focusing the
			// destroyed one). Registered here, on the loop's thread, so a close
			// handled by the loop cannot slip in before the watch exists. No-op
			// on Windows.
			registerPanelCloseWatch(handle, impl)
		})

		if panelSharedLoop && earlyHandle == nil {
			// Setup found the window already gone and ended the panel. Skip the
			// hotkey grab and the follow/bounds/close watchers it would only tear
			// straight back down, and report the close like any other. The id is
			// freed before ready is signalled, so a same-id Spawn waiting on this
			// one creates a new window instead of hearing "panel already exists".
			s.reg.deleteIf(spec.ID, impl)
			close(impl.ready)
			s.mu.Lock()
			closedCb := s.closedCb
			s.mu.Unlock()
			if closedCb != nil {
				closedCb(spec.ID)
			}
			return
		}

		// Global summon hotkey: toggles cursor-follow and dispatches a JS
		// callback in the page so the user can summon/dismiss from any app.
		if spec.SummonHotkey != "" {
			panelID := spec.ID
			onFire := func() { s.fireSummon(panelID) }
			stop, err := startHotkeyListener(spec.SummonHotkey, onFire)
			if err != nil {
				log.Printf("[panels] spawn(%s): hotkey %q not registered: %v", spec.ID, spec.SummonHotkey, err)
			} else {
				impl.hotkeyStop = stop
				log.Printf("[panels] spawn(%s): summon hotkey %q registered", spec.ID, spec.SummonHotkey)
			}
		}

		// Cursor-follow goroutine.
		//
		// Two modes:
		//
		//   Fullscreen=true (Clicky pattern): the window is screen-sized and
		//   never moves. The page POLLS the cursor via __sidecar_get_cursor
		//   binding (registered above). This goroutine instead reasserts
		//   HWND_TOPMOST every second so the window stays above other apps
		//   that try to take topmost.
		//
		//   Fullscreen=false (legacy small-window pattern): goroutine eases
		//   window position toward (cursor + offset).
		if spec.FollowCursor {
			ox := spec.CursorOffsetX
			oy := spec.CursorOffsetY
			if ox == 0 && oy == 0 {
				ox, oy = 24, 28
			}
			panelHandle := handle
			panelID := spec.ID
			fullscreen := spec.Fullscreen
			go func() {
				const followFactor = 0.18
				ticker := time.NewTicker(16 * time.Millisecond)
				topmostTicker := time.NewTicker(1 * time.Second)
				defer ticker.Stop()
				defer topmostTicker.Stop()

				cx, cy, _ := platformGetCursorPos()
				curX := float64(cx + ox)
				curY := float64(cy + oy)

				for {
					select {
					case <-impl.followStop:
						return
					case <-impl.done:
						return
					case <-topmostTicker.C:
						// Reassert always-on-top in fullscreen mode so other
						// apps activating don't bury us. In non-fullscreen
						// mode platformMoveWindow already does this per frame.
						if fullscreen {
							_ = withFollowedWindow(wv, panelHandle, func(h unsafe.Pointer) error {
								return platformReassertTopmost(h)
							})
						}
					case <-ticker.C:
						if fullscreen {
							// Page polls cursor via Bind, nothing to do here
							// at 60fps. Just stay alive for the topmost
							// ticker and stop signals.
							continue
						}
						if !impl.following.Load() {
							continue
						}
						x, y, err := platformGetCursorPos()
						if err != nil {
							log.Printf("[panels] follow(%s): cursor poll: %v", panelID, err)
							continue
						}
						targetX := float64(x + ox)
						targetY := float64(y + oy)
						curX += (targetX - curX) * followFactor
						curY += (targetY - curY) * followFactor
						moveX, moveY := int(curX), int(curY)
						_ = withFollowedWindow(wv, panelHandle, func(h unsafe.Pointer) error {
							return platformMoveWindow(h, moveX, moveY)
						})
					}
				}
			}()
			mode := "window-move"
			if fullscreen {
				mode = "page-poll"
			}
			log.Printf("[panels] spawn(%s): cursor-follow started (mode=%s, offset %d,%d)", spec.ID, mode, ox, oy)
		}

		// W3-T1 — bounds poll. Fires the service-wide OnBoundsChanged
		// callback when the user drags or resizes the window. Skipped
		// for fullscreen panels (always virtual-screen-sized) and for
		// cursor-following panels (their position is sidecar-driven, not
		// user-driven). Polls at 1 Hz — fast enough to feel responsive
		// for save-on-close, slow enough that drag-in-progress doesn't
		// thrash. Stops when the panel goroutine exits.
		if !spec.Fullscreen && !spec.FollowCursor {
			panelID := spec.ID
			panelHandle := handle
			go func() {
				ticker := time.NewTicker(1 * time.Second)
				defer ticker.Stop()
				var lastX, lastY, lastW, lastH int
				initialized := false
				for {
					select {
					case <-impl.done:
						return
					case <-impl.followStop:
						return
					case <-ticker.C:
						x, y, w, h, err := platformGetWindowRect(panelHandle)
						if err != nil {
							// Unimplemented (mac/linux) or transient — skip.
							return
						}
						if w <= 0 || h <= 0 {
							continue // minimised or hidden
						}
						if !initialized {
							lastX, lastY, lastW, lastH = x, y, w, h
							initialized = true
							continue
						}
						if x == lastX && y == lastY && w == lastW && h == lastH {
							continue
						}
						lastX, lastY, lastW, lastH = x, y, w, h
						s.mu.Lock()
						cb := s.boundsChangedCb
						s.mu.Unlock()
						if cb != nil {
							cb(panelID, x, y, w, h)
						}
					}
				}
			}()
		}

		// Close watcher (Windows). webview_go only terminates a run loop when the
		// LAST webview window in the process closes (process-wide window count),
		// so closing one panel while another webview window is open leaves this
		// run loop stuck — its deferred reg.delete never fires and the (fixed-id)
		// panel can't be reopened. Watch the HWND; when it's destroyed, force the
		// loop to return so cleanup runs. No-op on platforms where
		// platformWindowAlive can't probe the handle.
		//
		// Joined (stopCloseWatch, in the Destroy defer) before the engine is
		// freed: teardown closes impl.done only AFTER Destroy (defer LIFO), so
		// the done check alone leaves a gap where a tick could see the window
		// dead, pass the check, and Dispatch into freed memory.
		watchStop := make(chan struct{})
		watchFinished := make(chan struct{})
		go func() {
			defer close(watchFinished)
			t := time.NewTicker(250 * time.Millisecond)
			defer t.Stop()
			for {
				select {
				case <-watchStop:
					return // teardown is joining us
				case <-impl.done:
					return
				case <-t.C:
					if platformWindowAlive(handle) {
						continue
					}
					select {
					case <-watchStop:
						return // teardown is joining us
					case <-impl.done:
						return // already tearing down (webview terminated it)
					default:
						if panelSharedLoop {
							// Shared loop: the window is gone, but the loop must
							// keep running for the tray/overlays + other panels.
							// Signal the spawn goroutine instead of terminating.
							impl.uiCloseOnce.Do(func() { close(impl.uiClosed) })
						} else if wv := impl.loadWV(); wv != nil {
							wv.Dispatch(func() {
								wv.Terminate()
							})
						}
						return
					}
				}
			}
		}()
		var watchOnce sync.Once
		stopCloseWatch = func() {
			watchOnce.Do(func() { close(watchStop) })
			<-watchFinished
		}

		close(impl.ready)
		if panelSharedLoop {
			// Shared loop: the macOS tray's [NSApp run], or the Linux GTK main
			// loop, services this window. Starting our own loop here would nest
			// [NSApp run] on a background goroutine (illegal) or run a second
			// gtk_main on another thread (a crash inside GTK). Just block until
			// the window closes — the close watch / Close() signals uiClosed.
			log.Printf("[panels] spawn(%s): attached to shared run loop", spec.ID)
			<-impl.uiClosed
			log.Printf("[panels] spawn(%s): window closed", spec.ID)
		} else {
			log.Printf("[panels] spawn(%s): entering event loop (Run)", spec.ID)
			wv.Run() // blocks until Terminate() or window closed
			log.Printf("[panels] spawn(%s): event loop exited", spec.ID)
		}
		s.mu.Lock()
		closedCb := s.closedCb
		s.mu.Unlock()
		if closedCb != nil {
			closedCb(spec.ID)
		}
	}()

	// Wait for the window to become ready so the caller knows it either started
	// or failed. RPC handlers run on their own goroutines, so this holds up only
	// the caller, never the connection.
	select {
	case <-impl.ready:
		if impl.createFailed {
			// Say so. Reporting the id of a window that will never exist told
			// the brain its first-run dashboard had opened, and it never tried
			// again.
			return spec.ID, formatPanelError("spawn", spec.ID, fmt.Errorf("could not create the window"))
		}
	case <-time.After(spawnReadyWait):
		// Still being created after spawnReadyWait: answer with the id. A
		// failure after this point is logged by the spawn goroutine but not
		// reported to this caller.
	}

	return spec.ID, nil
}

// fireSummon is a panel's summon-hotkey callback: toggle cursor-follow and tell
// the page. It tolerates every stage of teardown, because a callback claimed
// before the hotkey was stopped may run after it (#587): no registry entry, no
// webview (cleared before hotkeyStop), or a queued closure that only reaches
// the loop while the engine is being destroyed (impl.done is closed before
// Destroy, so it returns).
func (s *panelService) fireSummon(panelID PanelID) {
	e, ok := s.reg.get(panelID)
	if !ok {
		return
	}
	p, ok := e.handle.(*panelImpl)
	if !ok {
		return
	}
	// The read lock is held across Dispatch on purpose: Dispatch only queues
	// (PostMessage / g_idle_add / dispatch_async), so it is short, and holding
	// it is what orders this whole call before clearWV returns.
	p.wvMu.RLock()
	defer p.wvMu.RUnlock()
	wv := p.wv
	if wv == nil {
		return
	}
	wasFollowing := p.following.Load()
	p.following.Store(!wasFollowing)
	done := p.done
	wv.Dispatch(func() {
		select {
		case <-done:
			return
		default:
		}
		if wasFollowing {
			wv.Eval("if (window.__pebble_summon) window.__pebble_summon();")
		} else {
			wv.Eval("if (window.__pebble_dismiss) window.__pebble_dismiss();")
		}
	})
}

func (s *panelService) Close(id PanelID) error {
	e, ok := s.reg.get(id)
	if !ok {
		return formatPanelError("close", id, ErrPanelUnknown)
	}
	impl, ok := e.handle.(*panelImpl)
	if !ok {
		return formatPanelError("close", id, fmt.Errorf("handle type mismatch"))
	}
	if wv := impl.loadWV(); wv != nil {
		if panelSharedLoop {
			// Shared loop: close the window on the loop's thread (it owns the
			// NSWindow / GtkWindow) and signal the spawn goroutine. Never
			// Terminate() here — that stops the shared loop, killing the menu
			// bar or the pebble overlays + every other panel. The close
			// watcher's deferred cleanup runs once the spawn goroutine returns
			// from <-uiClosed.
			uiSync(wv, func() {
				// Nil when the window is already gone (the user closed it);
				// there is nothing left to destroy.
				h := wv.Window()
				if h == nil {
					return
				}
				if err := platformDestroyWindow(h); err != nil {
					log.Printf("[panels] platformDestroyWindow(%s): %v", id, err)
				}
			})
			impl.uiCloseOnce.Do(func() { close(impl.uiClosed) })
			return nil
		}
		// Windows: wv.Terminate() asks the webview's message loop to
		// return but doesn't actually destroy the OS HWND, so the user
		// still sees the window after Close() reports success. Force the
		// OS-level close by posting WM_CLOSE to the underlying HWND, then
		// fall through to wv.Terminate so the webview's deferred cleanup
		// (`reg.delete`, `wv.Destroy`) still runs.
		if err := platformDestroyWindow(wv.Window()); err != nil {
			log.Printf("[panels] platformDestroyWindow(%s): %v (falling back to wv.Terminate)", id, err)
		}
		// Terminate MUST run on the webview's own thread. terminate_impl() is
		// PostQuitMessage(0) (win32), which posts WM_QUIT to the CALLING
		// thread — and this runs on whatever goroutine served the close RPC.
		// So the bare call never reached the panel's loop, and left a WM_QUIT
		// sitting on a random runtime M that nothing would ever consume.
		//
		// That stray message is not inert. The next webview created on that M
		// (panel goroutines LockOSThread, so they inherit one) pumps the queue
		// while waiting for WebView2 to initialize, treats the queued WM_QUIT
		// as "give up" (embed() -> got_quit_msg -> return false), and leaves
		// m_webview NULL. webview_create validated only the WINDOW, so it handed
		// back that browserless engine happily and the first Bind dereferenced
		// NULL — an access violation, which is why the crash always followed a
		// panel.close + panel.spawn pair and never reproduced on a fresh start.
		//
		// Dispatch hands the call to the engine's own message window, so the
		// quit lands in the loop it is meant to stop.
		//
		// The impl.done check is not redundant. If the panel was ALREADY
		// tearing down when this ran (user closed the window, or the daemon
		// called Close in response to the closed event), the loop is gone and
		// the WM_APP sits unread until ~win32_edge_engine's
		// deplete_run_loop_event_queue drains it mid-destruction — running
		// this closure and posting the very WM_QUIT the dispatch exists to
		// avoid, onto an M about to be unlocked and reused. done is closed
		// before Destroy in the spawn goroutine's defer chain, so by then this
		// sees it and does nothing.
		wv.Dispatch(func() {
			select {
			case <-impl.done:
				return
			default:
			}
			wv.Terminate()
		})
	}
	return nil
}

func (s *panelService) SetFollow(id PanelID, follow bool) error {
	e, ok := s.reg.get(id)
	if !ok {
		return formatPanelError("set_follow", id, ErrPanelUnknown)
	}
	impl, ok := e.handle.(*panelImpl)
	if !ok {
		return formatPanelError("set_follow", id, fmt.Errorf("handle type mismatch"))
	}
	impl.following.Store(follow)
	return nil
}

func (s *panelService) SetInteractiveRegions(id PanelID, rects []PanelRect) error {
	e, ok := s.reg.get(id)
	if !ok {
		return formatPanelError("set_regions", id, ErrPanelUnknown)
	}
	impl, ok := e.handle.(*panelImpl)
	if !ok {
		return formatPanelError("set_regions", id, fmt.Errorf("window not ready"))
	}
	wv := impl.loadWV()
	if wv == nil {
		return formatPanelError("set_regions", id, fmt.Errorf("window not ready"))
	}
	if err := withPanelWindow(wv, func(h unsafe.Pointer) error {
		return platformSetInteractiveRegions(h, rects)
	}); err != nil {
		return formatPanelError("set_regions", id, err)
	}
	return nil
}

func (s *panelService) SetClickThrough(id PanelID, clickThrough bool) error {
	e, ok := s.reg.get(id)
	if !ok {
		return formatPanelError("set_clickthrough", id, ErrPanelUnknown)
	}
	impl, ok := e.handle.(*panelImpl)
	if !ok {
		return formatPanelError("set_clickthrough", id, fmt.Errorf("window not ready"))
	}
	wv := impl.loadWV()
	if wv == nil {
		return formatPanelError("set_clickthrough", id, fmt.Errorf("window not ready"))
	}
	if err := withPanelWindow(wv, func(h unsafe.Pointer) error {
		return platformSetClickThrough(h, clickThrough)
	}); err != nil {
		return formatPanelError("set_clickthrough", id, err)
	}
	return nil
}

// created reports whether the window exists: ready is closed once it does.
func (p *panelImpl) created() bool {
	select {
	case <-p.ready:
		return true
	default:
		return false
	}
}

// windowClosed reports whether the panel's window is already gone even though
// its registry entry is still there.
//
// The entry outlives the window by a scheduling beat: on macOS the window
// closes on the main thread, which closes uiClosed, and only then does the
// spawn goroutine wake and delete the entry. Focus and SetWindowState queue
// their AppKit work onto the main thread, so one that lands in that gap would
// re-show a closed window the registry no longer tracks, and the next "open
// dashboard" would put a second one beside it. Checking here narrows that gap
// to the queue hop itself (on Linux the GTK wrappers also re-check the window
// on the loop's thread). uiClosed is only ever closed on the shared-loop
// platforms (macOS, Linux), so on Windows this is always false.
func (p *panelImpl) windowClosed() bool {
	select {
	case <-p.uiClosed:
		return true
	default:
		return false
	}
}

func (s *panelService) Focus(id PanelID) error {
	e, ok := s.reg.get(id)
	if !ok {
		return formatPanelError("focus", id, ErrPanelUnknown)
	}
	impl, ok := e.handle.(*panelImpl)
	if !ok {
		return formatPanelError("focus", id, fmt.Errorf("window not ready"))
	}
	if impl.windowClosed() {
		return formatPanelError("focus", id, errPanelWindowClosed)
	}
	wv := impl.loadWV()
	if wv == nil {
		return formatPanelError("focus", id, fmt.Errorf("window not ready"))
	}
	if err := withPanelWindow(wv, platformFocusWindow); err != nil {
		return formatPanelError("focus", id, err)
	}
	return nil
}

func (s *panelService) List() []PanelInfo {
	out := []PanelInfo{}
	for _, e := range s.reg.inOrder() {
		// A window already gone is not reported, as Focus refuses it. Nor is
		// one still being created: its spawn's own answer tracks it, and one
		// whose creation then fails would never be untracked (#1157).
		if impl, ok := e.handle.(*panelImpl); ok && (impl.windowClosed() || !impl.created()) {
			continue
		}
		out = append(out, PanelInfo{ID: e.spec.ID, URL: e.spec.URL, Title: e.spec.Title})
	}
	return out
}

func (s *panelService) SetWindowState(id PanelID, state PanelWindowState) error {
	e, ok := s.reg.get(id)
	if !ok {
		return formatPanelError("set_window_state", id, ErrPanelUnknown)
	}
	impl, ok := e.handle.(*panelImpl)
	if !ok {
		return formatPanelError("set_window_state", id, fmt.Errorf("window not ready"))
	}
	if impl.windowClosed() {
		return formatPanelError("set_window_state", id, errPanelWindowClosed)
	}
	wv := impl.loadWV()
	if wv == nil {
		return formatPanelError("set_window_state", id, fmt.Errorf("window not ready"))
	}
	if err := withPanelWindow(wv, func(h unsafe.Pointer) error {
		return platformSetWindowState(h, state)
	}); err != nil {
		return formatPanelError("set_window_state", id, err)
	}
	return nil
}

func (s *panelService) Stop() {
	for _, id := range s.reg.ids() {
		_ = s.Close(id)
	}
}

func (s *panelService) OnBoundsChanged(cb func(id PanelID, x, y, w, h int)) {
	s.mu.Lock()
	s.boundsChangedCb = cb
	s.mu.Unlock()
}

func (s *panelService) OnClosed(cb func(id PanelID)) {
	s.mu.Lock()
	s.closedCb = cb
	s.mu.Unlock()
}
