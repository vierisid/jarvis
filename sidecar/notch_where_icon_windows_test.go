//go:build windows

package main

import (
	"bytes"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"
	"unsafe"
)

var procTestCoGetApartmentType = syscall.NewLazyDLL("ole32.dll").NewProc("CoGetApartmentType")

// The shell is asked for a program's icon only on a thread that has COM
// started in a single-threaded apartment, as SHGetFileInfo requires. Asked
// from the where worker's own goroutine, it ran on whatever thread that
// goroutine was on, with no COM at all.
func TestWhereIconAskedInASingleThreadedApartment(t *testing.T) {
	self, err := os.Executable()
	if err != nil {
		t.Skip(err)
	}
	const aptSTA, aptMainSTA = 0, 3
	type seen struct {
		hr              uintptr
		kind, qualifier int32
	}
	// The hook runs on the icon thread: what it saw comes back over a
	// channel, so nothing here races it, even if the ask gives up.
	saw := make(chan seen, 1)
	hook := func() {
		var s seen
		s.hr, _, _ = procTestCoGetApartmentType.Call(uintptr(unsafe.Pointer(&s.kind)), uintptr(unsafe.Pointer(&s.qualifier)))
		select {
		case saw <- s:
		default:
		}
	}
	whereIconSeen.Store(&hook)
	t.Cleanup(func() { whereIconSeen.Store(nil) })
	_ = exeIconPNG(self)
	var s seen
	select {
	case s = <-saw:
	case <-time.After(10 * time.Second):
		t.Fatal("the shell was never asked")
	}
	if s.hr != 0 {
		t.Fatalf("the shell was asked on a thread with no COM (CoGetApartmentType: 0x%08x)", uint32(s.hr))
	}
	if s.kind != aptSTA && s.kind != aptMainSTA {
		t.Fatalf("the shell was asked in apartment kind %d (qualifier %d), not a single-threaded one", s.kind, s.qualifier)
	}
}

// A shell call that hangs does not hold the where worker. The ask gives up
// after its wait; while that call still runs, every other ask gives up at
// once, with no wait at all, and a program due to be asked again is not;
// once the slow one ends the thread answers again.
func TestWhereIconThreadDoesNotHoldTheWorker(t *testing.T) {
	self, err := os.Executable()
	if err != nil {
		t.Skip(err)
	}
	release := make(chan struct{})
	var releaseOnce sync.Once
	free := func() { releaseOnce.Do(func() { close(release) }) }
	// On every way out, so a failure here cannot leave the shared thread
	// stuck for the tests after it.
	t.Cleanup(free)

	if whereOnIconThread(func() { <-release }, 50*time.Millisecond) {
		t.Fatal("a call that has not ended was reported as done")
	}
	start := time.Now()
	if _, answered := whereIconAsk(self); answered {
		t.Fatal("an icon ask behind a hung call was answered")
	}
	if whereOnIconThread(func() {}, 2*time.Second) {
		t.Fatal("a call behind a hung one was reported as done")
	}
	if took := time.Since(start); took > 200*time.Millisecond {
		t.Fatalf("two asks behind a hung call took %v; they must give up at once", took)
	}
	if whereIconIdle() {
		t.Fatal("the thread says it is idle while a call hangs")
	}
	due := whereApp{iconRetry: time.Now().Add(-time.Second)}
	if whereIconDue(due, time.Now()) {
		t.Fatal("a program is asked again while a call hangs")
	}

	free()
	deadline := time.Now().Add(5 * time.Second)
	for {
		var ran atomic.Bool
		if whereOnIconThread(func() { ran.Store(true) }, 2*time.Second) && ran.Load() {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the thread did not answer again after the slow call ended")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if !whereIconIdle() {
		t.Fatal("the thread does not say it is idle after the slow call ended")
	}
	if !whereIconDue(due, time.Now()) {
		t.Fatal("a program whose time has come is not asked again on an idle thread")
	}
	if whereIconDue(whereApp{iconRetry: time.Now().Add(time.Minute)}, time.Now()) || whereIconDue(whereApp{}, time.Now()) {
		t.Fatal("a program is asked again before its time, or one that had its icon")
	}
	if icon, answered := whereIconAsk(self); !answered || !bytes.Equal(icon, exeIconPNG(self)) {
		t.Fatalf("after the slow call the icon ask was answered %v", answered)
	}
}

// The icon thread is a single-threaded apartment: what COM and the shell
// send it arrives as window messages, so it must answer them while it waits
// for work. Whether COM gives it a hidden window of its own is not asked:
// COM makes that window only on the first such thread in the process, and in
// the product that is usually the UI Automation thread (started by the where
// asking about a password field), not this one. So a window is made on the
// icon thread here, and a message sent to it from another thread must be
// answered by the thread's own wait, after the call that made it has ended.
func TestWhereIconThreadAnswersItsWindow(t *testing.T) {
	class, _ := syscall.UTF16PtrFromString("STATIC")
	const hwndMessage = ^uintptr(2) // HWND_MESSAGE is -3
	var hwnd uintptr
	if !whereOnIconThread(func() {
		hwnd, _, _ = procCreateWindowExW.Call(0, uintptr(unsafe.Pointer(class)), 0, 0, 0, 0, 0, 0, hwndMessage, 0, 0, 0)
	}, 2*time.Second) {
		t.Fatal("the icon thread did not run a call")
	}
	if hwnd == 0 {
		t.Fatal("no window could be made on the icon thread")
	}
	defer whereOnIconThread(func() { procDestroyWindow.Call(hwnd) }, 2*time.Second)
	if tid, _, _ := procGetWindowThreadProcId.Call(hwnd, 0); uint32(tid) != whereIconTid {
		t.Fatalf("the window is on thread %d, the icon thread is %d", tid, whereIconTid)
	}
	const wmNull, smtoAbortIfHung = 0, 0x2
	for i := 0; i < 3; i++ {
		var result uintptr
		start := time.Now()
		ok, _, _ := procSendMessageTimeoutW.Call(hwnd, wmNull, 0, 0, smtoAbortIfHung, 1000, uintptr(unsafe.Pointer(&result)))
		if ok == 0 {
			t.Fatalf("the icon thread did not answer its window within %v while it waited for work", time.Since(start))
		}
	}
}

// Many goroutines asking for the icons of several programs at once, with
// the collector running all the time, get the same bytes every time, and the
// process lives. This is the shape of the crash seen once on a desktop.
func TestWhereIconsHoldUnderManyAskers(t *testing.T) {
	windows := os.Getenv("SystemRoot")
	if windows == "" {
		windows = `C:\Windows`
	}
	var programs []string
	for _, p := range []string{
		filepath.Join(windows, "explorer.exe"),
		filepath.Join(windows, "System32", "notepad.exe"),
		filepath.Join(windows, "System32", "cmd.exe"),
	} {
		if _, err := os.Stat(p); err == nil {
			programs = append(programs, p)
		}
	}
	if self, err := os.Executable(); err == nil {
		programs = append(programs, self)
	}
	if len(programs) == 0 {
		t.Skip("no program to ask about")
	}
	first := map[string][]byte{}
	for _, p := range programs {
		first[p] = exeIconPNG(p)
		t.Logf("%s: %d bytes", filepath.Base(p), len(first[p]))
	}

	start := time.Now()
	stop := make(chan struct{})
	collected := make(chan struct{})
	go func() {
		defer close(collected)
		for {
			select {
			case <-stop:
				return
			default:
				runtime.GC()
			}
		}
	}()
	const askers, each = 8, 20
	var wrong atomic.Int32
	var wg sync.WaitGroup
	for a := 0; a < askers; a++ {
		wg.Add(1)
		go func(a int) {
			defer wg.Done()
			for i := 0; i < each; i++ {
				p := programs[(a+i)%len(programs)]
				if got := exeIconPNG(p); !bytes.Equal(got, first[p]) {
					wrong.Add(1)
				}
			}
		}(a)
	}
	wg.Wait()
	close(stop)
	<-collected
	t.Logf("%d asks in %v", askers*each, time.Since(start))
	if n := wrong.Load(); n > 0 {
		t.Errorf("%d of %d asks gave other bytes than the first ask for the same program", n, askers*each)
	}
}
