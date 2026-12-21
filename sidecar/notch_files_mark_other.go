//go:build !windows && !darwin

package main

// notchMarkFromElsewhere has nothing to mark here: this system reads no
// mark of where a file came from.
func notchMarkFromElsewhere(path string) error {
	return nil
}
