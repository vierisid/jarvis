//go:build windows

package main

import "sync"

// The notch's own threads that live while it is on, by their Windows thread
// id: the where hook, the around poll, the look's watch and its ink. Each
// one notes itself here when it starts and takes itself off when it ends,
// so that a test can see that switching the notch off leaves none of them
// (and that the thread itself is gone, not only the note).
var (
	notchThreadsMu sync.Mutex
	notchThreads   = map[uint32]string{}
)

// notchThreadUp notes the calling thread, which must be locked to its
// goroutine, and gives back what takes the note away.
func notchThreadUp(what string) (down func()) {
	tid, _, _ := procWhereThreadID.Call()
	notchThreadsMu.Lock()
	notchThreads[uint32(tid)] = what
	notchThreadsMu.Unlock()
	return func() {
		notchThreadsMu.Lock()
		delete(notchThreads, uint32(tid))
		notchThreadsMu.Unlock()
	}
}

// notchThreadsNow is a copy of the notes.
func notchThreadsNow() map[uint32]string {
	notchThreadsMu.Lock()
	defer notchThreadsMu.Unlock()
	out := make(map[uint32]string, len(notchThreads))
	for tid, what := range notchThreads {
		out[tid] = what
	}
	return out
}
