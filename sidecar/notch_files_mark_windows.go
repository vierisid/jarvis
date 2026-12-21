//go:build windows

package main

import "os"

// notchMarkFromElsewhere writes the file's Zone.Identifier stream, as a
// browser does for a download.
func notchMarkFromElsewhere(path string) error {
	return os.WriteFile(path+":Zone.Identifier", []byte(notchZoneIdentifier), 0o644)
}
