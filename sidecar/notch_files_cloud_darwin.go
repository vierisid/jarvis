//go:build darwin

package main

import (
	"os"
	"syscall"
)

// notchFileElsewhere says whether a file's content is kept somewhere else and
// would be downloaded by reading it: a file that iCloud Drive or a File
// Provider program (Dropbox, OneDrive, Google Drive) keeps online only. Since
// macOS 14 such a file keeps its own name and size, and reading it makes the
// system fetch the whole of it over the network. Such a file is never opened:
// the person did not ask for a download, and it may be large or on a paid
// connection.
func notchFileElsewhere(info os.FileInfo) bool {
	st, ok := info.Sys().(*syscall.Stat_t)
	if !ok || st == nil {
		return false
	}
	return notchFileFlagsElsewhere(st.Flags)
}
