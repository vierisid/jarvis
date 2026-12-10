//go:build windows

package main

// Where the person is, on Windows: heard from the system, not asked for.
//
// A window event hook says the moment another window comes to the front or
// the keyboard moves to another control. From that this file reads which
// program it is, its name, its window's title and its own icon, and whether
// the control that has the keyboard is a password field. The decisions made
// from it are in notch_where.go.
//
// The hook has a thread of its own. The notch's key watch has one too, but
// Windows takes a keyboard hook away from a thread that answers slowly, so
// nothing else is put on that one.

import (
	"bytes"
	"fmt"
	"image"
	"image/png"
	"log"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"

	"github.com/go-ole/go-ole"
)

var (
	whereUser32  = syscall.NewLazyDLL("user32.dll")
	whereShell32 = syscall.NewLazyDLL("shell32.dll")
	whereGdi32   = syscall.NewLazyDLL("gdi32.dll")
	whereVersion = syscall.NewLazyDLL("version.dll")

	procWhereSetWinEventHook = whereUser32.NewProc("SetWinEventHook")
	procWhereUnhookWinEvent  = whereUser32.NewProc("UnhookWinEvent")
	procWhereGetMessage      = whereUser32.NewProc("GetMessageW")
	procWherePostThreadMsg   = whereUser32.NewProc("PostThreadMessageW")
	procWhereEnumChild       = whereUser32.NewProc("EnumChildWindows")
	procWhereGetClassName    = whereUser32.NewProc("GetClassNameW")
	procWhereGetWindowLong   = whereUser32.NewProc("GetWindowLongW")
	procWhereGetIconInfo     = whereUser32.NewProc("GetIconInfo")
	procWhereDestroyIcon     = whereUser32.NewProc("DestroyIcon")
	procWhereGetDC           = whereUser32.NewProc("GetDC")
	procWhereReleaseDC       = whereUser32.NewProc("ReleaseDC")
	procWhereSHGetFileInfo   = whereShell32.NewProc("SHGetFileInfoW")
	procWhereGetDIBits       = whereGdi32.NewProc("GetDIBits")
	procWhereGetObject       = whereGdi32.NewProc("GetObjectW")
	procWhereDeleteObject    = whereGdi32.NewProc("DeleteObject")
	procWhereVerSize         = whereVersion.NewProc("GetFileVersionInfoSizeW")
	procWhereVerInfo         = whereVersion.NewProc("GetFileVersionInfoW")
	procWhereVerQuery        = whereVersion.NewProc("VerQueryValueW")
	procWhereThreadID        = kernel32.NewProc("GetCurrentThreadId")
)

const (
	whereEventForeground = 0x0003 // EVENT_SYSTEM_FOREGROUND
	whereEventFocus      = 0x8005 // EVENT_OBJECT_FOCUS
	whereOutOfContext    = 0x0000 // WINEVENT_OUTOFCONTEXT
	whereSkipOwnProcess  = 0x0002 // WINEVENT_SKIPOWNPROCESS
	whereWmQuit          = 0x0012
)

// Where the hook's callback puts what it heard. The callback does nothing
// else: it runs on the hook's thread, between two messages.
var (
	whereSignals  atomic.Pointer[chan byte]
	whereHookOnce sync.Once
	whereHookProc uintptr
)

// notchWhereHook is the callback of both hooks. 'f': another window is in
// front. 'k': the keyboard went to another control.
func notchWhereHook(hook, event, hwnd, idObject, idChild, thread, when uintptr) uintptr {
	ch := whereSignals.Load()
	if ch == nil {
		return 0
	}
	kind := byte('k')
	if event == whereEventForeground {
		kind = 'f'
	}
	select {
	case *ch <- kind:
	default: // One is waiting already: it will read the same state.
	}
	return 0
}

// whereApp is what is known about a program, read once per program file.
type whereApp struct {
	key, name string
	icon      []byte
	// Set when the shell did not give the icon in time: when to ask again.
	iconRetry time.Time
}

// platformNotchWhereStart starts hearing where the person is and telling w.
// The function it returns stops it.
func platformNotchWhereStart(w *NotchWhere) (stop func()) {
	signals := make(chan byte, 4)
	whereSignals.Store(&signals)
	quit := make(chan struct{})
	ready := make(chan uint32, 1)
	hookDone := make(chan struct{})

	go func() {
		defer close(hookDone)
		// Never handed back: the thread ends with this goroutine, so once
		// stopped it is gone.
		runtime.LockOSThread()
		defer notchThreadUp("where")()
		tid, _, _ := procWhereThreadID.Call()
		whereHookOnce.Do(func() { whereHookProc = syscall.NewCallback(notchWhereHook) })
		front, _, _ := procWhereSetWinEventHook.Call(whereEventForeground, whereEventForeground, 0, whereHookProc, 0, 0, whereOutOfContext|whereSkipOwnProcess)
		focus, _, _ := procWhereSetWinEventHook.Call(whereEventFocus, whereEventFocus, 0, whereHookProc, 0, 0, whereOutOfContext|whereSkipOwnProcess)
		if front == 0 {
			// Without it the worker's own look once a second still finds the app.
			log.Printf("[notch] could not hear window changes from Windows; the front app is looked up once a second instead")
		}
		ready <- uint32(tid)
		var msg [64]byte // room for a MSG
		for {
			r, _, _ := procWhereGetMessage.Call(uintptr(unsafe.Pointer(&msg[0])), 0, 0, 0)
			if int32(r) <= 0 {
				break
			}
		}
		if front != 0 {
			procWhereUnhookWinEvent.Call(front)
		}
		if focus != 0 {
			procWhereUnhookWinEvent.Call(focus)
		}
	}()
	tid := <-ready

	workerDone := make(chan struct{})
	go func() {
		defer close(workerDone)
		apps := map[string]whereApp{}
		sites := newWhereSites(func() {
			select {
			case signals <- 's':
			default:
			}
		})
		password := false
		// How many more of the once-a-second looks ask again where the
		// keyboard is.
		askAgain := 0
		look := time.NewTicker(time.Second)
		defer look.Stop()
		hands := time.NewTicker(500 * time.Millisecond)
		defer hands.Stop()
		read := func(ask bool) {
			if ask {
				password = notchPasswordFocused(password, signals)
			}
			notchWhereRead(w, apps, sites, password)
		}
		read(true)
		for {
			select {
			case <-quit:
				return
			case <-signals:
				// A window change comes as several events at once. Let them land.
				time.Sleep(30 * time.Millisecond)
				for drained := false; !drained; {
					select {
					case <-signals:
					default:
						drained = true
					}
				}
				read(true)
				// The keyboard can land in the new window after the event that
				// says the window changed, and some programs (everything built
				// on Chromium, until something has asked it) send no event for
				// it at all. So it is asked again on the next two looks.
				askAgain = 2
			case <-look.C:
				// A title changes without any of the events above: another tab,
				// another page. Reading it is one call.
				//
				// "A password field has the keyboard" is asked again for as long
				// as it is believed: the field can lose the keyboard with no
				// event reaching here, and then the notch went on looking away,
				// in every window, until the person changed window again. Seen
				// on the owner's machine on 15 November 2026.
				read(password || askAgain > 0)
				if askAgain > 0 {
					askAgain--
				}
			case <-hands.C:
				w.SetStill(notchIdleMs() >= notchStillMs)
			}
		}
	}()

	var once sync.Once
	return func() {
		once.Do(func() {
			close(quit)
			procWherePostThreadMsg.Call(uintptr(tid), whereWmQuit, 0, 0)
			<-hookDone
			<-workerDone
			whereSignals.Store(nil)
		})
	}
}

// notchWhereRead reads the window in front and tells w.
func notchWhereRead(w *NotchWhere, apps map[string]whereApp, sites *whereSites, password bool) {
	front := win32GetForegroundWindow()
	// The notch itself coming to the front (its text field) is not somewhere
	// the person went: they are still where they were.
	if front == 0 || ownWindow(front) {
		return
	}
	pid := win32GetWindowPid(front)
	path := processImagePath(pid)
	// Calculator, Settings and the Store all live inside one host program.
	// The program that is really the app owns a window inside its frame.
	if strings.EqualFold(filepath.Base(strings.ReplaceAll(path, `\`, "/")), "ApplicationFrameHost.exe") {
		if hosted := whereHostedPid(front, pid); hosted != 0 {
			if hostedPath := processImagePath(hosted); hostedPath != "" {
				path = hostedPath
			}
		}
	}
	title := win32WindowTitle(front)
	if path == "" {
		// A program that cannot be asked about (it runs as administrator):
		// named by what Windows will say of it.
		name := processBaseName(pid)
		w.SetFront(notchFront{App: name, Name: whereTitleCase(name), Title: title, Password: password}, nil)
		return
	}
	app, known := apps[path]
	if !known {
		base := strings.TrimSuffix(filepath.Base(strings.ReplaceAll(path, `\`, "/")), filepath.Ext(path))
		icon, answered := whereIconAsk(path)
		app = whereApp{key: notchAppKey(base), name: exeDisplayName(path), icon: icon}
		if app.name == "" {
			app.name = whereTitleCase(base)
		}
		if !answered {
			// Said once for each program while it is remembered; the asks
			// again a minute later are not said.
			log.Printf("[notch] where: the shell gave no icon for a program within %v; it is shown without one and asked again later", whereIconWait)
			app.iconRetry = time.Now().Add(whereIconRetry)
		}
		if len(apps) > 200 {
			for old := range apps {
				delete(apps, old)
			}
		}
		apps[path] = app
	} else if now := time.Now(); whereIconDue(app, now) {
		if icon, answered := whereIconAsk(path); answered {
			app.icon, app.iconRetry = icon, time.Time{}
		} else {
			app.iconRetry = now.Add(whereIconRetry)
		}
		apps[path] = app
	}
	where := notchFront{App: app.key, Name: app.name, Title: title, Password: password}
	icon := app.icon
	// In a browser the site says where the person is (notch_site.go). Its own
	// icon is shown, from this machine if it was fetched before; otherwise the
	// browser's, while the site is asked for its own. Nothing is asked of a
	// site this program is looking away from.
	// And nothing is read of a browser the person said never to watch: not its
	// address bar either.
	if notchIsBrowser(app.key) && !notchNeverHasApp(w.Never(), app.key) {
		where.Site, where.SiteOld = sites.siteOf(front, title)
		if where.Site != "" && notchLookFor(where, w.Never()) == notchLooking {
			if siteIcon := sites.icons.Have(where.Site); siteIcon != nil {
				icon = siteIcon
			} else {
				sites.icons.Ask(where.Site, sites.again)
			}
		}
	}
	w.SetFront(where, icon)
}

func whereTitleCase(name string) string {
	if name == "" {
		return name
	}
	return strings.ToUpper(name[:1]) + name[1:]
}

// processImagePath is the full path of a process's program, or "" when
// Windows will not say.
func processImagePath(pid uint32) string {
	const processQueryLimitedInformation = 0x1000
	if pid == 0 {
		return ""
	}
	h, _, _ := procOpenProcess.Call(processQueryLimitedInformation, 0, uintptr(pid))
	if h == 0 {
		return ""
	}
	defer procNativeCloseHandle.Call(h)
	var buf [1024]uint16
	size := uint32(len(buf))
	if ok, _, _ := procQueryFullImageName.Call(h, 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&size))); ok == 0 {
		return ""
	}
	return syscall.UTF16ToString(buf[:size])
}

// whereAppOf is the program a top-level window belongs to, by its file's
// name. Calculator, Settings and the Store all live inside one host program,
// and the list of what is never looked at holds the app's own name: asked by
// the host's name, a Store app on that list was looked at whenever it was not
// the window in front.
func whereAppOf(hwnd uintptr) string {
	pid := win32GetWindowPid(hwnd)
	name := processBaseName(pid)
	if strings.EqualFold(strings.TrimSuffix(name, filepath.Ext(name)), "ApplicationFrameHost") {
		if hosted := whereHostedPid(hwnd, pid); hosted != 0 {
			if inner := processBaseName(hosted); inner != "" {
				return inner
			}
		}
	}
	return name
}

// The child windows of a frame are walked through a callback that cannot
// carry state, so the state is here, behind a lock.
var (
	whereChildMu   sync.Mutex
	whereChildOnce sync.Once
	whereChildProc uintptr
	whereChildSkip uint32
	whereChildPid  uint32
)

func whereChildCallback(hwnd, _ uintptr) uintptr {
	if pid := win32GetWindowPid(hwnd); pid != 0 && pid != whereChildSkip {
		whereChildPid = pid
		return 0 // found: stop
	}
	return 1
}

// whereHostedPid is the process of the app shown inside a host's frame
// window, or 0.
func whereHostedPid(frame uintptr, hostPid uint32) uint32 {
	whereChildOnce.Do(func() { whereChildProc = syscall.NewCallback(whereChildCallback) })
	whereChildMu.Lock()
	defer whereChildMu.Unlock()
	whereChildSkip, whereChildPid = hostPid, 0
	procWhereEnumChild.Call(frame, whereChildProc, 0)
	return whereChildPid
}

// exeDisplayName is what a program calls itself: the description in its
// version information ("Notepad", "Google Chrome"). "" when it has none.
func exeDisplayName(path string) string {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return ""
	}
	var handle uint32
	size, _, _ := procWhereVerSize.Call(uintptr(unsafe.Pointer(p)), uintptr(unsafe.Pointer(&handle)))
	if size == 0 || size > 4<<20 {
		return ""
	}
	buf := make([]byte, size)
	if ok, _, _ := procWhereVerInfo.Call(uintptr(unsafe.Pointer(p)), 0, size, uintptr(unsafe.Pointer(&buf[0]))); ok == 0 {
		return ""
	}
	defer runtime.KeepAlive(buf)
	query := func(sub string) []uint16 {
		s, err := syscall.UTF16PtrFromString(sub)
		if err != nil {
			return nil
		}
		var block unsafe.Pointer
		var n uint32
		ok, _, _ := procWhereVerQuery.Call(uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(s)), uintptr(unsafe.Pointer(&block)), uintptr(unsafe.Pointer(&n)))
		if ok == 0 || block == nil || n == 0 || n > 512 {
			return nil
		}
		return unsafe.Slice((*uint16)(block), n)
	}
	// Which language the strings are in. English (United States), Unicode, when it does not say.
	lang, page := uint16(0x0409), uint16(0x04b0)
	if t := query(`\VarFileInfo\Translation`); len(t) >= 2 {
		lang, page = t[0], t[1]
	}
	for _, field := range []string{"FileDescription", "ProductName"} {
		if value := query(fmt.Sprintf(`\StringFileInfo\%04x%04x\%s`, lang, page, field)); value != nil {
			if name := strings.TrimSpace(syscall.UTF16ToString(value)); name != "" {
				return truncateRunes(name, 60)
			}
		}
	}
	return ""
}

// The program icons are asked of the shell on one thread of their own.
//
// SHGetFileInfo wants COM started on the thread that calls it (Microsoft's
// page for it says so), and the shell's icon code is built for a
// single-threaded apartment. The where worker is an ordinary goroutine: it
// moves between threads, none of them with COM started for it. Once in five
// full runs of the test program on a Windows 11 desktop the process died
// inside SHGetFileInfo (an access violation reading address 0x8), called
// like that. So the call is made here instead: on a thread locked to one
// goroutine for the life of the process, in a single-threaded apartment of
// its own, one call at a time. The thread is never handed back to the
// scheduler, so no other goroutine runs in its apartment.
//
// A single-threaded apartment must answer window messages: COM gives it a
// hidden window and talks to it through that. So between calls the thread
// waits in GetMessage, and a call is handed to it by a thread message.
var (
	whereIconOnce sync.Once
	whereIconTid  uint32
	// The one call that has the turn, waiting for the thread to take it.
	whereIconJob chan func()
	// Held from when a call is handed over until it has run to its end, even
	// when its asker stopped waiting.
	whereIconTurn chan struct{}
	whereIconMu   sync.Mutex
	// A call whose asker stopped waiting is still running: every ask says
	// "no answer" at once until it ends.
	whereIconHung bool
)

const whereIconWake = 0x8000 + 'I' // WM_APP + 'I': take the call that is waiting

// whereIconWait is how long the worker waits for an icon. The shell can hang
// on a program on a network drive, or on an icon handler that does not
// answer: then the program is shown with no icon, as one that has none, and
// the worker goes on.
const whereIconWait = 2 * time.Second

// whereIconRetry is when a program whose icon did not come in time is asked
// again (see whereIconDue).
const whereIconRetry = time.Minute

func whereIconStart() {
	whereIconOnce.Do(func() {
		whereIconJob = make(chan func(), 1)
		whereIconTurn = make(chan struct{}, 1)
		ready := make(chan uint32)
		go whereIconRun(ready)
		whereIconTid = <-ready
	})
}

func whereIconRun(ready chan<- uint32) {
	// Never unlocked (see above).
	runtime.LockOSThread()
	if err := ole.CoInitializeEx(0, ole.COINIT_APARTMENTTHREADED); err != nil {
		// 1 is S_FALSE: started already, in this mode, which is as good.
		// Anything else is said; the shell is asked anyway, as it always was.
		if oe, ok := err.(*ole.OleError); !ok || oe.Code() != 1 {
			log.Printf("[notch] where: the thread that asks for program icons could not start COM: %v", err)
		}
	}
	var msg [64]byte // room for a MSG: hwnd at 0, message at 8
	// Makes the thread's message queue, so a call handed over at once is not lost.
	procPeekMessageW.Call(uintptr(unsafe.Pointer(&msg[0])), 0, 0, 0, 0)
	tid, _, _ := procWhereThreadID.Call()
	ready <- uint32(tid)
	for {
		r, _, _ := procWhereGetMessage.Call(uintptr(unsafe.Pointer(&msg[0])), 0, 0, 0)
		if int32(r) <= 0 {
			// Nobody asks this thread to quit: it serves for the life of the process.
			continue
		}
		hwnd := *(*uintptr)(unsafe.Pointer(&msg[0]))
		if hwnd == 0 && *(*uint32)(unsafe.Pointer(&msg[8])) == whereIconWake {
			select {
			case job := <-whereIconJob:
				job()
			default:
			}
			continue
		}
		procTranslateMessage.Call(uintptr(unsafe.Pointer(&msg[0])))
		procDispatchMessageW.Call(uintptr(unsafe.Pointer(&msg[0])))
	}
}

// whereIconIdle says whether no call is running past its asker's wait.
func whereIconIdle() bool {
	whereIconMu.Lock()
	defer whereIconMu.Unlock()
	return !whereIconHung
}

// whereOnIconThread runs fn on the icon thread and says true when it has
// finished. It says false when fn has not finished, or could not start
// because the one before has not, within wait; fn then still runs to its end
// on that thread. While a call that ran past its wait is still running, it
// says false at once, without waiting at all.
func whereOnIconThread(fn func(), wait time.Duration) bool {
	whereIconStart()
	if !whereIconIdle() {
		return false
	}
	timer := time.NewTimer(wait)
	defer timer.Stop()
	select {
	case whereIconTurn <- struct{}{}:
	case <-timer.C:
		return false
	}
	done := make(chan struct{})
	finished := false
	whereIconJob <- func() {
		fn()
		whereIconMu.Lock()
		finished, whereIconHung = true, false
		whereIconMu.Unlock()
		close(done)
		<-whereIconTurn
	}
	if ok, _, _ := procWherePostThreadMsg.Call(uintptr(whereIconTid), whereIconWake, 0, 0); ok == 0 {
		// The thread's queue is full: the call is taken back, never run.
		<-whereIconJob
		<-whereIconTurn
		return false
	}
	select {
	case <-done:
		return true
	case <-timer.C:
		whereIconMu.Lock()
		if !finished {
			whereIconHung = true
		}
		whereIconMu.Unlock()
		return false
	}
}

// whereIconAsk is a program's own icon as a PNG, or nil, and whether the
// shell answered in time at all.
func whereIconAsk(path string) ([]byte, bool) {
	// Written on the icon thread; read only when it has finished in time.
	var icon []byte
	if !whereOnIconThread(func() { icon = exeIconPNGHere(path) }, whereIconWait) {
		return nil, false
	}
	return icon, true
}

// exeIconPNG is a program's own icon as a PNG, or nil.
func exeIconPNG(path string) []byte {
	icon, _ := whereIconAsk(path)
	return icon
}

// whereIconDue says whether a program known to the worker is to be asked for
// its icon again: only one whose icon did not come in time, a minute after,
// and only when no call is still hanging on the icon thread.
func whereIconDue(app whereApp, now time.Time) bool {
	return !app.iconRetry.IsZero() && !now.Before(app.iconRetry) && whereIconIdle()
}

// whereIconSeen, when set (by a test), is called on the thread that is about
// to ask the shell for an icon, just before it asks.
var whereIconSeen atomic.Pointer[func()]

// exeIconPNGHere asks the shell for a program's icon on the calling thread,
// which must have COM started: only the icon thread calls it.
func exeIconPNGHere(path string) []byte {
	type shFileInfo struct {
		hIcon       uintptr
		iIcon       int32
		attributes  uint32
		displayName [260]uint16
		typeName    [80]uint16
	}
	const shgfiIcon, shgfiLargeIcon = 0x100, 0x0
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return nil
	}
	var info shFileInfo
	if seen := whereIconSeen.Load(); seen != nil {
		(*seen)()
	}
	r, _, _ := procWhereSHGetFileInfo.Call(uintptr(unsafe.Pointer(p)), 0, uintptr(unsafe.Pointer(&info)), unsafe.Sizeof(info), shgfiIcon|shgfiLargeIcon)
	if r == 0 || info.hIcon == 0 {
		return nil
	}
	defer procWhereDestroyIcon.Call(info.hIcon)
	return iconPNG(info.hIcon)
}

// iconPNG draws an icon into a PNG. An icon is two bitmaps, a colour one and
// a mask; the colour one of every icon made in the last twenty years carries
// its own transparency, and that is the one read.
func iconPNG(hIcon uintptr) []byte {
	type iconInfo struct {
		fIcon              int32
		xHotspot, yHotspot uint32
		mask, colour       uintptr
	}
	type bitmap struct {
		bmType, width, height, widthBytes int32
		planes, bitsPixel                 uint16
		bits                              uintptr
	}
	type bitmapInfo struct {
		size                          uint32
		width, height                 int32
		planes, bitCount              uint16
		compression, sizeImage        uint32
		xPelsPerMeter, yPelsPerMeter  int32
		coloursUsed, coloursImportant uint32
		masks                         [3]uint32
	}
	var info iconInfo
	if ok, _, _ := procWhereGetIconInfo.Call(hIcon, uintptr(unsafe.Pointer(&info))); ok == 0 {
		return nil
	}
	if info.mask != 0 {
		defer procWhereDeleteObject.Call(info.mask)
	}
	if info.colour == 0 {
		return nil
	}
	defer procWhereDeleteObject.Call(info.colour)
	var bm bitmap
	if n, _, _ := procWhereGetObject.Call(info.colour, unsafe.Sizeof(bm), uintptr(unsafe.Pointer(&bm))); n == 0 {
		return nil
	}
	width, height := int(bm.width), int(bm.height)
	if width <= 0 || height <= 0 || width > 256 || height > 256 {
		return nil
	}
	// Top row first (a negative height), four bytes a pixel: blue, green, red, alpha.
	bmi := bitmapInfo{size: 40, width: int32(width), height: -int32(height), planes: 1, bitCount: 32}
	pixels := make([]byte, width*height*4)
	dc, _, _ := procWhereGetDC.Call(0)
	if dc == 0 {
		return nil
	}
	lines, _, _ := procWhereGetDIBits.Call(dc, info.colour, 0, uintptr(height), uintptr(unsafe.Pointer(&pixels[0])), uintptr(unsafe.Pointer(&bmi)), 0)
	procWhereReleaseDC.Call(0, dc)
	if lines == 0 {
		return nil
	}
	img := image.NewNRGBA(image.Rect(0, 0, width, height))
	seeThrough := true
	for i := 0; i < width*height; i++ {
		img.Pix[i*4], img.Pix[i*4+1], img.Pix[i*4+2], img.Pix[i*4+3] = pixels[i*4+2], pixels[i*4+1], pixels[i*4], pixels[i*4+3]
		if pixels[i*4+3] != 0 {
			seeThrough = false
		}
	}
	if seeThrough {
		// An old icon with no transparency of its own: drawn solid.
		for i := 3; i < len(img.Pix); i += 4 {
			img.Pix[i] = 255
		}
	}
	var out bytes.Buffer
	if err := png.Encode(&out, img); err != nil {
		return nil
	}
	return out.Bytes()
}

var wherePasswordAsking atomic.Bool

// notchPasswordFocused says whether the control that has the keyboard is a
// password field. A plain Windows edit box says so by its style. Everything
// else (a browser, a modern app) is asked through UI Automation, which can be
// slow in a program that is busy: it is given 700 ms, and if it has not
// answered the last known answer stands and its answer, when it comes, makes
// the worker look again.
func notchPasswordFocused(last bool, again chan byte) bool {
	const gwlStyle, esPassword = 0xFFFFFFF0, 0x0020 // GWL_STYLE is -16
	if gui, ok := win32ForegroundGUIInfo(); ok && gui.HwndFocus != 0 {
		var class [64]uint16
		procWhereGetClassName.Call(gui.HwndFocus, uintptr(unsafe.Pointer(&class[0])), uintptr(len(class)))
		if strings.EqualFold(syscall.UTF16ToString(class[:]), "Edit") {
			style, _, _ := procWhereGetWindowLong.Call(gui.HwndFocus, gwlStyle)
			is := style&esPassword != 0
			if is && !last {
				log.Printf("[notch] where: a password field has the keyboard (a Windows edit box that says so by its style)")
			}
			return is
		}
	}
	// One question at a time: in a program that does not answer, more of them
	// would only wait in a row behind the first.
	if !wherePasswordAsking.CompareAndSwap(false, true) {
		return last
	}
	answer := make(chan bool, 1)
	go func() {
		defer wherePasswordAsking.Store(false)
		val, err := comThread.call(func(state *uiaState) (any, error) {
			elem, err := uiaGetFocusedElement(state.automation)
			if err != nil || elem == nil {
				return false, nil
			}
			defer elem.Release()
			is := uiaElementGetPropertyBool(elem, UIA_IsPasswordPropertyId)
			if is && !last {
				// What kind of control said so, as its number: never its name
				// or what is in it. If the eyes turn away where no password
				// is, this line says what was believed to be one.
				log.Printf("[notch] where: a password field has the keyboard (asked through UI Automation: a control of kind %d)",
					uiaElementGetPropertyInt(elem, UIA_ControlTypePropertyId))
			}
			return is, nil
		})
		is, _ := val.(bool)
		answer <- err == nil && is
	}()
	select {
	case is := <-answer:
		return is
	case <-time.After(700 * time.Millisecond):
		go func() {
			if is := <-answer; is != last {
				select {
				case again <- 'k':
				default:
				}
			}
		}()
		return last
	}
}

// whereSites knows which site each browser window is on, and the sites' icons.
type whereSites struct {
	icons *notchSiteIcons
	// Called when something asked for has arrived: the worker looks again.
	again func()
	// The site last read for a window, and the title it had then. A window
	// whose title has not changed is on the page it was on. Guarded by mu: a
	// reading that answers late is kept from its own goroutine.
	mu    sync.Mutex
	known map[uintptr]whereSiteSeen
	// One reading at a time (see notchPasswordFocused).
	asking atomic.Bool
}

type whereSiteSeen struct{ title, site string }

func newWhereSites(again func()) *whereSites {
	return &whereSites{
		icons: newNotchSiteIcons(filepath.Join(homeDir(), ".jarvis", "site-icons")),
		again: again,
		known: map[uintptr]whereSiteSeen{},
	}
}

// siteOf is the site a browser window is on, or "" when its address bar could
// not be read or names no site. The bar is asked through UI Automation, which
// can be slow in a browser that is busy: it is given 600 ms, and if it has
// not answered, what was known stands, as old (the page may be another site
// now), and its answer is kept for that title and makes the worker look again.
func (s *whereSites) siteOf(hwnd uintptr, title string) (site string, old bool) {
	s.mu.Lock()
	seen, ok := s.known[hwnd]
	s.mu.Unlock()
	if ok && seen.title == title {
		return seen.site, false
	}
	last := seen.site
	if !s.asking.CompareAndSwap(false, true) {
		return last, last != ""
	}
	answer := make(chan string, 1)
	go func() {
		defer s.asking.Store(false)
		val, err := comThread.call(func(state *uiaState) (any, error) {
			return uiaBrowserSite(state, hwnd), nil
		})
		site, _ := val.(string)
		if err != nil {
			site = ""
		}
		answer <- site
	}()
	select {
	case site := <-answer:
		s.keep(hwnd, title, site)
		return site, false
	case <-time.After(600 * time.Millisecond):
		go func() {
			s.keep(hwnd, title, <-answer)
			s.again()
		}()
		return last, last != ""
	}
}

// keep remembers the site read for a window with the title it had then.
func (s *whereSites) keep(hwnd uintptr, title, site string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.known) > 64 {
		s.known = map[uintptr]whereSiteSeen{}
	}
	s.known[hwnd] = whereSiteSeen{title: title, site: site}
}

const (
	uiaEditControlType     = 50004
	uiaDocumentControlType = 50030
)

// uiaBrowserSite reads the site out of a browser window's address bar.
//
// It walks the browser's own controls, level by level, and never steps into
// the page: a page is one control of the kind "document", and that one is
// passed by. So the page is not read, and the browser is not made to describe
// it. The address bar is the text field among those controls whose text is an
// address. Only the site is taken from it (notchSiteOf); the address itself
// does not leave this function.
func uiaBrowserSite(state *uiaState, hwnd uintptr) string {
	window, err := uiaElementFromHandle(state.automation, hwnd)
	if err != nil || window == nil {
		return ""
	}
	defer window.Release()
	all, err := uiaCreateTrueCondition(state.automation)
	if err != nil || all == nil {
		return ""
	}
	defer all.Release()

	level := []*ole.IDispatch{window}
	release := func(elems []*ole.IDispatch) {
		for _, e := range elems {
			if e != window {
				e.Release()
			}
		}
	}
	looked := 0
	for depth := 0; depth < 14 && len(level) > 0 && looked < 500; depth++ {
		var next []*ole.IDispatch
		for _, parent := range level {
			children, err := uiaElementFindAll(parent, TreeScope_Children, all)
			if err != nil || children == nil {
				continue
			}
			count := uiaArrayLength(children)
			for i := 0; i < count && looked < 500; i++ {
				child := uiaArrayGetElement(children, i)
				if child == nil {
					continue
				}
				looked++
				switch uiaElementGetPropertyInt(child, UIA_ControlTypePropertyId) {
				case uiaDocumentControlType:
					// The page. Not entered.
					child.Release()
				case uiaEditControlType:
					value, verr := patternGetValue(child)
					child.Release()
					if verr == nil {
						if site := notchSiteOf(value); site != "" {
							children.Release()
							release(next)
							release(level)
							return site
						}
					}
				default:
					next = append(next, child)
				}
			}
			children.Release()
		}
		release(level)
		level = next
	}
	release(level)
	return ""
}
