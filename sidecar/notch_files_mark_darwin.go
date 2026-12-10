//go:build darwin

package main

import (
	"time"

	"golang.org/x/sys/unix"
)

// notchMarkFromElsewhere sets the file's quarantine attribute, as a browser
// does for a download.
func notchMarkFromElsewhere(path string) error {
	return unix.Setxattr(path, notchQuarantineAttr, []byte(notchQuarantineValue(time.Now())), 0)
}
