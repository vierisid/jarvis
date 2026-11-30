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
	var hr uintptr
	var kind, qualifier int32
	asked := false
	whereIconSeen = func() {
		asked = true
		hr, _, _ = procTestCoGetApartmentType.Call(uintptr(unsafe.Pointer(&kind)), uintptr(unsafe.Pointer(&qualifier)))
	}
	defer func() { whereIconSeen = nil }()
	_ = exeIconPNG(self)
	whereIconSeen = nil
	if !asked {
		t.Fatal("the shell was never asked")
	}
	if hr != 0 {
		t.Fatalf("the shell was asked on a thread with no COM (CoGetApartmentType: 0x%08x)", uint32(hr))
	}
	if kind != aptSTA && kind != aptMainSTA {
		t.Fatalf("the shell was asked in apartment kind %d (qualifier %d), not a single-threaded one", kind, qualifier)
	}
}

// A shell call that hangs does not hold the where worker: the ask gives up
// after its wait, the next ask does not queue behind it for longer than its
// own wait, and once the slow one ends the thread answers again.
func TestWhereIconThreadDoesNotHoldTheWorker(t *testing.T) {
	release := make(chan struct{})
	start := time.Now()
	if whereOnIconThread(func() { <-release }, 50*time.Millisecond) {
		t.Fatal("a call that has not ended was reported as done")
	}
	if whereOnIconThread(func() {}, 50*time.Millisecond) {
		t.Fatal("a call behind a hung one was reported as done")
	}
	if took := time.Since(start); took > time.Second {
		t.Fatalf("two asks with a 50 ms wait took %v", took)
	}
	close(release)
	ran := false
	if !whereOnIconThread(func() { ran = true }, 2*time.Second) || !ran {
		t.Fatal("the thread did not answer again after the slow call ended")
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
