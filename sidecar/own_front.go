package main

// ownFrontVerdict says whether the window in front is Jarvis's own, from the
// process ids of the window, its owner window and its root owner (0 when there
// is none), and this process's id. An owned window counts by its owner: a file
// picker or print dialog that WebView2 opens for a Jarvis panel belongs to
// msedgewebview2.exe, but the panel owns it (review 7 V6).
func ownFrontVerdict(front, owner, rootOwner, self uint32) bool {
	if self == 0 {
		return false
	}
	return front == self || owner == self || rootOwner == self
}
