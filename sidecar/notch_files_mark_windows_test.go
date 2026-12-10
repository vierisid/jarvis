//go:build windows

package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestNotchMarkFromElsewhereWritesTheZoneStream(t *testing.T) {
	file := filepath.Join(t.TempDir(), "invoice.exe")
	if err := os.WriteFile(file, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := notchMarkFromElsewhere(file); err != nil {
		t.Fatal(err)
	}
	if got, err := os.ReadFile(file + ":Zone.Identifier"); err != nil || string(got) != notchZoneIdentifier {
		t.Errorf("zone stream: %q %v", got, err)
	}
}
