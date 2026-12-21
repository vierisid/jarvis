//go:build !windows && !darwin

package main

import "os"

// notchFileElsewhere says whether a file's content is kept somewhere else and
// would be downloaded by reading it. Not known here: Windows and the Mac each
// have their own (notch_files_cloud_windows.go, notch_files_cloud_darwin.go).
func notchFileElsewhere(info os.FileInfo) bool { return false }
