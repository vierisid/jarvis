//go:build windows

package main

// Watching by itself, and doing a step again: the Windows part (notch_watch.go).
//
// The hooks are the recorder's (recorder_windows.go). What they see is told
// here as shapes. Doing a step again uses the system's own pointer for the
// press, because that is the only press every program takes; it is put back
// where the person had it in the same breath. Jarvis's own pointer, which is
// a picture, goes to the place first.

import (
	"fmt"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode/utf16"
	"unsafe"
)

var (
	procOpenClipboard     = user32.NewProc("OpenClipboard")
	procCloseClipboard    = user32.NewProc("CloseClipboard")
	procEmptyClipboard    = user32.NewProc("EmptyClipboard")
	procGetClipboardData  = user32.NewProc("GetClipboardData")
	procSetClipboardData  = user32.NewProc("SetClipboardData")
	procClipboardHasFmt   = user32.NewProc("IsClipboardFormatAvailable")
	procWatchGlobalAlloc  = kernel32.NewProc("GlobalAlloc")
	procWatchGlobalLock   = kernel32.NewProc("GlobalLock")
	procWatchGlobalUnlock = kernel32.NewProc("GlobalUnlock")
	procWatchGlobalFree   = kernel32.NewProc("GlobalFree")
	procWatchGlobalSize   = kernel32.NewProc("GlobalSize")
	procRegisterClipFmtW  = user32.NewProc("RegisterClipboardFormatW")
)

const (
	cfUnicodeText = 13
	gmemMoveable  = 0x0002
)

func init() {
	platformNotchAct = notchActWindows
}

// watchWin is a window as a step names it, and where it is on the screen now.
type watchWin struct {
	watchWindow
	left, top int
}

func watchWindowID(hwnd uintptr) string { return fmt.Sprintf("0x%x", hwnd) }

// watchWindowOf reads a top-level window: three cheap calls, nothing that
// asks the window itself.
func watchWindowOf(hwnd uintptr) (watchWin, bool) {
	if hwnd == 0 {
		return watchWin{}, false
	}
	var rc w32Rect
	if ok, _, _ := procGetWindowRect.Call(hwnd, uintptr(unsafe.Pointer(&rc))); ok == 0 {
		return watchWin{}, false
	}
	pid := win32GetWindowPid(hwnd)
	return watchWin{
		watchWindow: watchWindow{ID: watchWindowID(hwnd), Pid: pid, App: processBaseName(pid), W: int(rc.Right - rc.Left), H: int(rc.Bottom - rc.Top)},
		left:        int(rc.Left), top: int(rc.Top),
	}, true
}

// The two words told once (notch_watch.go). Touched only by the recorder's
// worker goroutine, which is the one caller of the three functions below.
var notchWatchFlow watchFlow

// watchLooksAt says whether this program looks at a window now. Where it does
// not, the brain hears "gap" once and nothing else.
func watchLooksAt(win watchWin, hwnd uintptr) bool {
	if why := notchLookAway(notchAppKey(whereAppOf(hwnd)), win32WindowTitle(hwnd)); why != "" {
		if notchWatchFlow.Away() {
			recorderEmit(notchWatchEvent, map[string]any{"kind": "gap", "ts": time.Now().UnixMilli()})
		}
		return false
	}
	notchWatchFlow.Looking()
	return true
}

func watchTellClick(site clickSite, mods string) {
	// A click on one of Jarvis's own windows (the notch, a panel) is not part of any job.
	if !site.Valid || site.HostHwnd == 0 || site.HostPid == ownPid {
		return
	}
	win, ok := watchWindowOf(site.HostHwnd)
	if !ok || !watchLooksAt(win, site.HostHwnd) {
		return
	}
	notchWatchFlow.Step()
	recorderEmit(notchWatchEvent, watchClickPayload(win.watchWindow, site.X-win.left, site.Y-win.top, mods, time.Now().UnixMilli()))
}

func watchTellKeys(front uintptr, keys string) {
	front = win32RootWindow(front)
	if front == 0 || ownWindow(front) {
		return
	}
	win, ok := watchWindowOf(front)
	if !ok || !watchLooksAt(win, front) {
		return
	}
	notchWatchFlow.Step()
	recorderEmit(notchWatchEvent, watchKeysPayload(win.watchWindow, keys, time.Now().UnixMilli()))
}

func watchTellTyped(front uintptr) {
	front = win32RootWindow(front)
	if front == 0 || ownWindow(front) {
		return
	}
	win, ok := watchWindowOf(front)
	if !ok || !watchLooksAt(win, front) {
		return
	}
	if notchWatchFlow.Typed() {
		recorderEmit(notchWatchEvent, map[string]any{"kind": "typed", "ts": time.Now().UnixMilli()})
	}
}

// ---------------------------------------------------------------------------
// The clipboard, read here and not through a shell: a job asks it once a round
// ---------------------------------------------------------------------------

// clipboardOpen opens the clipboard and keeps this goroutine on the thread
// that opened it, until clipboardClose. Windows ties an open clipboard to
// the thread that opened it: closed from another thread it stays open, and
// then no program on the machine can copy or paste until this one exits. A
// goroutine is moved between threads at any time unless it is held.
func clipboardOpen() bool {
	runtime.LockOSThread()
	for try := 0; try < 10; try++ {
		if ok, _, _ := procOpenClipboard.Call(0); ok != 0 {
			return true
		}
		// Another program has it open for a moment.
		time.Sleep(15 * time.Millisecond)
	}
	runtime.UnlockOSThread()
	return false
}

// clipboardClose closes the clipboard on the thread that opened it, and lets
// the goroutine go.
func clipboardClose() {
	procCloseClipboard.Call()
	runtime.UnlockOSThread()
}

func clipboardClear() bool {
	if !clipboardOpen() {
		return false
	}
	defer clipboardClose()
	ok, _, _ := procEmptyClipboard.Call()
	return ok != 0
}

// clipboardText reads the text on the clipboard. False when there is none.
func clipboardText() (string, bool) {
	if has, _, _ := procClipboardHasFmt.Call(cfUnicodeText); has == 0 {
		return "", false
	}
	if !clipboardOpen() {
		return "", false
	}
	defer clipboardClose()
	handle, _, _ := procGetClipboardData.Call(cfUnicodeText)
	if handle == 0 {
		return "", false
	}
	size, _, _ := procWatchGlobalSize.Call(handle)
	ptr, _, _ := procWatchGlobalLock.Call(handle)
	if ptr == 0 || size < 2 {
		return "", false
	}
	defer procWatchGlobalUnlock.Call(handle)
	units := unsafe.Slice((*uint16)(unsafe.Pointer(ptr)), int(size/2)) //nolint:govet // a block Windows locked for us
	end := 0
	for end < len(units) && units[end] != 0 {
		end++
	}
	return string(utf16.Decode(units[:end])), true
}

// clipboardBlock copies bytes into a block the clipboard can take.
func clipboardBlock(data []byte) uintptr {
	handle, _, _ := procWatchGlobalAlloc.Call(gmemMoveable, uintptr(len(data)))
	if handle == 0 {
		return 0
	}
	ptr, _, _ := procWatchGlobalLock.Call(handle)
	if ptr == 0 {
		procWatchGlobalFree.Call(handle)
		return 0
	}
	copy(unsafe.Slice((*byte)(unsafe.Pointer(ptr)), len(data)), data) //nolint:govet // a block we allocated and locked
	procWatchGlobalUnlock.Call(handle)
	return handle
}

func clipboardSetText(text string) bool { return clipboardSet(text, "") }

// clipboardSet puts words on the clipboard, and beside them the same thing
// as a table or a list when there is one (pasteHTML), the way a spreadsheet
// does: a program takes the one it understands.
func clipboardSet(plain, html string) bool {
	units := utf16.Encode([]rune(plain + "\x00"))
	wide := make([]byte, len(units)*2)
	for i, unit := range units {
		wide[i*2], wide[i*2+1] = byte(unit), byte(unit>>8)
	}
	text := clipboardBlock(wide)
	if text == 0 {
		return false
	}
	var rich, richFormat uintptr
	if html != "" {
		name, _ := syscall.UTF16PtrFromString("HTML Format")
		richFormat, _, _ = procRegisterClipFmtW.Call(uintptr(unsafe.Pointer(name)))
		if richFormat != 0 {
			rich = clipboardBlock(append(clipHTML(html), 0))
		}
	}
	if !clipboardOpen() {
		procWatchGlobalFree.Call(text)
		if rich != 0 {
			procWatchGlobalFree.Call(rich)
		}
		return false
	}
	defer clipboardClose()
	procEmptyClipboard.Call()
	if set, _, _ := procSetClipboardData.Call(cfUnicodeText, text); set == 0 {
		procWatchGlobalFree.Call(text)
		if rich != 0 {
			procWatchGlobalFree.Call(rich)
		}
		return false
	}
	// The clipboard owns the first block now. The table is worth having, and not worth failing for.
	if rich != 0 {
		if set, _, _ := procSetClipboardData.Call(richFormat, rich); set == 0 {
			procWatchGlobalFree.Call(rich)
		}
	}
	return true
}

// ---------------------------------------------------------------------------
// notch.act
// ---------------------------------------------------------------------------

// One thing at a time: two jobs do not share the pointer.
var notchActMu sync.Mutex

func notchActHwnd(id string) uintptr {
	var hwnd uint64
	if _, err := fmt.Sscanf(id, "0x%x", &hwnd); err != nil {
		return 0
	}
	return uintptr(hwnd)
}

// winActPlatform is what Windows gives the verbs of notch.act (notch_act.go).
type winActPlatform struct{}

func winActWin(hwnd uintptr, win watchWin) actWin {
	return actWin{watchWindow: win.watchWindow, Rect: lookRect{win.left, win.top, win.W, win.H}, ref: hwnd}
}

// WindowNow finds the window a step named, as it is now. It refuses a window
// that is gone, that another program now has the number of, that is put
// away, or that is one of Jarvis's own.
func (winActPlatform) WindowNow(act notchAct) (actWin, *notchActError) {
	hwnd := notchActHwnd(act.Win.ID)
	if alive, _, _ := procIsWindow.Call(hwnd); hwnd == 0 || alive == 0 || win32GetWindowPid(hwnd) != act.Win.Pid {
		return actWin{}, &notchActError{"gone", "the window is not there any more"}
	}
	if ownWindow(hwnd) {
		return actWin{}, &notchActError{"own", "that is one of Jarvis's own windows"}
	}
	if small, _, _ := procIsIconic.Call(hwnd); small != 0 {
		return actWin{}, &notchActError{"gone", "the window is put away"}
	}
	win, ok := watchWindowOf(hwnd)
	if !ok {
		return actWin{}, &notchActError{"gone", "the window could not be read"}
	}
	return winActWin(hwnd, win), nil
}

// Front: Jarvis's own window in front is no window in front.
func (winActPlatform) Front() (actWin, bool) {
	hwnd := win32RootWindow(win32GetForegroundWindow())
	win, ok := watchWindowOf(hwnd)
	if !ok || ownWindow(hwnd) {
		return actWin{}, false
	}
	return winActWin(hwnd, win), true
}

// Find goes through the windows from the top, past Jarvis's own and those put
// away. A program not named is not looked for.
func (winActPlatform) Find(app string, w, h int) (actWin, bool) {
	if app == "" {
		return actWin{}, false
	}
	for _, top := range enumTopWindows() {
		if ownWindow(top.Hwnd) {
			continue
		}
		if small, _, _ := procIsIconic.Call(top.Hwnd); small != 0 {
			continue
		}
		if win, ok := watchWindowOf(top.Hwnd); ok && strings.EqualFold(win.App, app) && absInt(win.W-w) <= 2 && absInt(win.H-h) <= 2 {
			return winActWin(top.Hwnd, win), true
		}
	}
	return actWin{}, false
}

// BringForward: Windows may refuse.
func (winActPlatform) BringForward(w actWin) (bool, bool) {
	hwnd := w.ref
	if win32GetForegroundWindow() == hwnd {
		return false, false
	}
	procSetForegroundWindow.Call(hwnd)
	for try := 0; try < 15 && win32RootWindow(win32GetForegroundWindow()) != hwnd; try++ {
		time.Sleep(20 * time.Millisecond)
	}
	return true, win32RootWindow(win32GetForegroundWindow()) == hwnd
}

func (winActPlatform) Title(w actWin) string { return win32WindowTitle(w.ref) }

func (winActPlatform) Pointer() lookPoint {
	var p w32Point
	procGetCursorPos.Call(uintptr(unsafe.Pointer(&p)))
	return lookPoint{int(p.X), int(p.Y)}
}

// Pixels are read through the look's copy of a display, so without the
// look's hands there are none.
func (winActPlatform) Pixels(strip lookRect) ([]uint32, int, int, bool) {
	hands := notchActHands()
	if hands == nil {
		return nil, 0, 0, false
	}
	shot, _ := hands.Snapshot(strip).(*lookShot)
	if strip.empty() || shot == nil || len(shot.pixels) < shot.w*shot.h*4 {
		return nil, 0, 0, false
	}
	pixels := make([]uint32, shot.w*shot.h)
	for i := range pixels {
		// The copy is blue, green, red, and a fourth byte that is not looked at.
		pixels[i] = uint32(shot.pixels[i*4+2])<<16 | uint32(shot.pixels[i*4+1])<<8 | uint32(shot.pixels[i*4])
	}
	return pixels, shot.w, shot.h, true
}

func (winActPlatform) PitchUnit() string { return "pixels" }

func (winActPlatform) WaitFront(w actWin) bool { return notchActFront(w.ref) }

// Reach: keys sent by this program do not reach a window run as
// administrator.
func (winActPlatform) Reach(w actWin) *notchActError {
	if windowKeyReach(w.ref) == keysBlocked {
		return &notchActError{"elevated", "that window runs as administrator"}
	}
	return nil
}

func (winActPlatform) Press(act notchAct, at lookPoint, w actWin) *notchActError {
	return notchActPress(act, at, w.ref)
}

func (winActPlatform) Keys(spec string) error { return pressKeysNative(spec) }
func (winActPlatform) Type(text string) error { return typeTextNative(text, false) }

func (winActPlatform) CopyKeys(asked string) string {
	if asked == "" {
		return "ctrl,c"
	}
	return asked
}

func (winActPlatform) PasteKeys() string            { return "ctrl,v" }
func (winActPlatform) PlainText(text string) string { return text }
func (winActPlatform) Clip() actClip                { return winClip{} }

// PasteFront: the window in front, which is read again after the paste.
func (winActPlatform) PasteFront() (actWin, *notchActError) {
	front := win32RootWindow(win32GetForegroundWindow())
	switch {
	case front == 0:
		return actWin{}, &notchActError{"gone", "no window is in front"}
	case ownWindow(front):
		return actWin{}, &notchActError{"own", "one of Jarvis's own windows is in front"}
	case windowKeyReach(front) == keysBlocked:
		return actWin{}, &notchActError{"elevated", "that window runs as administrator"}
	}
	// With its program: nothing is pasted in one the person never watches.
	win, _ := watchWindowOf(front)
	return winActWin(front, win), nil
}

func (winActPlatform) AppAt(at lookPoint) string {
	return whereAppOf(win32RootWindow(win32WindowFromPoint(at.X, at.Y)))
}

// AppOf names a Store app's frame by the program inside, as the where-observer does.
func (winActPlatform) AppOf(w actWin) string { return whereAppOf(w.ref) }

// WindowAt is only the window: it is read after the paste (Again).
func (winActPlatform) WindowAt(at lookPoint) (actWin, bool) {
	return actWin{ref: win32RootWindow(win32WindowFromPoint(at.X, at.Y))}, true
}

func (winActPlatform) Again(w actWin) actWin {
	win, _ := watchWindowOf(w.ref)
	return winActWin(w.ref, win)
}

// winClip is the Windows clipboard, which does not count its changes here.
type winClip struct{}

func (winClip) Text() (string, bool)        { return clipboardText() }
func (winClip) Set(plain, html string) bool { return clipboardSet(plain, html) }
func (winClip) SetText(text string) bool    { return clipboardSetText(text) }
func (winClip) Clear() bool                 { return clipboardClear() }
func (winClip) Seq() (int64, bool)          { return 0, false }

// notchActFront waits a moment for a window to be the one in front: a click
// that brings a window forward is answered a little before the window is
// there.
func notchActFront(hwnd uintptr) bool {
	for try := 0; try < 30; try++ {
		if win32RootWindow(win32GetForegroundWindow()) == hwnd {
			return true
		}
		time.Sleep(20 * time.Millisecond)
	}
	return false
}

// smSwapButtons asks Windows whether the person has swapped the two mouse
// buttons.
const smSwapButtons = 23

// notchActPress sends Jarvis's pointer to a place, then presses there with
// the system's pointer and puts that back where it was. hwnd is the window
// the press is meant for, or 0 for whatever is at the place.
func notchActPress(act notchAct, at lookPoint, hwnd uintptr) *notchActError {
	under := win32RootWindow(win32WindowFromPoint(at.X, at.Y))
	switch {
	case under == 0:
		return &notchActError{"outside", "there is no window at that place"}
	case ownWindow(under):
		return &notchActError{"own", "one of Jarvis's own windows is at that place"}
	case hwnd != 0 && under != hwnd:
		return &notchActError{"covered", "another window is over that place"}
	case windowKeyReach(under) == keysBlocked:
		return &notchActError{"elevated", "that window runs as administrator"}
	}
	if hands := notchActHands(); hands != nil {
		// The pointer is seen to land before anything happens there.
		if took := hands.HandTo(act.Hand, at, false); took > 0 {
			time.Sleep(took + 40*time.Millisecond)
		}
	}
	var was w32Point
	had, _, _ := procGetCursorPos.Call(uintptr(unsafe.Pointer(&was)))
	procSetCursorPos.Call(uintptr(at.X), uintptr(at.Y))
	procSleep.Call(30)
	// With the pointer there, the place is looked at once more: a sheet of
	// Jarvis's own can have come up under it meanwhile (pointerPress).
	if ownWindow(win32RootWindow(win32WindowFromPoint(at.X, at.Y))) {
		if had != 0 {
			procSetCursorPos.Call(uintptr(was.X), uintptr(was.Y))
		}
		return &notchActError{"own", "one of Jarvis's own windows came up at that place"}
	}
	var held []kbdInput
	var let []kbdInput
	for _, part := range splitKeys(act.Mods) {
		if vk, ok := modifierKeys[part]; ok {
			held = append(held, kbdInput{inputType: inputKeyboard, vk: vk})
			let = append([]kbdInput{{inputType: inputKeyboard, vk: vk, flags: keyeventfKeyUp}}, let...)
		}
	}
	// The pointer is there now. What is under it is asked once more, as it
	// was before the pointer flew: in that time a dialog can have come up at
	// the place, or the person can have gone to another window, and the
	// press would land in it.
	if hwnd != 0 {
		now := win32RootWindow(win32WindowFromPoint(at.X, at.Y))
		if now != hwnd || windowKeyReach(now) == keysBlocked {
			if had != 0 {
				procSetCursorPos.Call(uintptr(was.X), uintptr(was.Y))
			}
			return &notchActError{"covered", "another window came up over that place"}
		}
	}
	// And the pointer is asked where it is: the person's own hand on the
	// mouse moves it too, and the press goes wherever the pointer is. Moved
	// away, it is put back once; moved away again, nothing is pressed.
	for tried := 0; ; tried++ {
		var now w32Point
		if ok, _, _ := procGetCursorPos.Call(uintptr(unsafe.Pointer(&now))); ok == 0 || notchPressOnPlace(int(now.X), int(now.Y), int(at.X), int(at.Y)) {
			break
		}
		if tried == 1 {
			return &notchActError{"pointer", "the pointer was moved away from that place"}
		}
		procSetCursorPos.Call(uintptr(at.X), uintptr(at.Y))
		procSleep.Call(15)
	}
	// The button that presses: the left one, or the right one where the
	// person has swapped them. Windows swaps what the buttons mean, and
	// "left down" sent by a program was then a right click.
	down, up := uintptr(MOUSEEVENTF_LEFTDOWN), uintptr(MOUSEEVENTF_LEFTUP)
	if swapped, _, _ := procGetSystemMetrics.Call(smSwapButtons); swapped != 0 {
		down, up = MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP
	}
	_ = sendInputs(held)
	procMouseEvent.Call(down, 0, 0, 0, 0)
	procMouseEvent.Call(up, 0, 0, 0, 0)
	if act.Double {
		procSleep.Call(60)
		procMouseEvent.Call(down, 0, 0, 0, 0)
		procMouseEvent.Call(up, 0, 0, 0, 0)
	}
	_ = sendInputs(let)
	procSleep.Call(20)
	if had != 0 {
		procSetCursorPos.Call(uintptr(was.X), uintptr(was.Y))
	}
	return nil
}

func splitKeys(spec string) []string {
	var parts []string
	start := 0
	for i := 0; i <= len(spec); i++ {
		if i == len(spec) || spec[i] == ',' {
			if i > start {
				parts = append(parts, spec[start:i])
			}
			start = i + 1
		}
	}
	return parts
}

func notchActWindows(act notchAct) (*RPCResult, error) {
	notchActMu.Lock()
	defer notchActMu.Unlock()
	// Every verb is the same on every system (notch_act.go).
	if result, err, handled := (notchActor{p: winActPlatform{}, hands: notchActHands(), away: notchLookAway, acts: notchActAway}).run(act); handled {
		return result, err
	}
	return nil, fmt.Errorf("notch.act: do must be click, keys, type, copy, paste, hand, home, front, find, count or pitch")
}
