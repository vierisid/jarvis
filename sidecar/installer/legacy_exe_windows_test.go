//go:build windows

package main

import (
	"os"
	"path/filepath"
	"testing"
)

// An install from before the rename has jarvis.exe, not pillow.exe: the
// uninstaller still recognises it as ours, and the installer launches it when
// it was already current (so nothing was installed over it).
func TestLegacyInstallIsStillRecognisedAndLaunched(t *testing.T) {
	legacy := t.TempDir()
	if err := os.WriteFile(filepath.Join(legacy, legacyExeName), []byte("MZ"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := validateRemovableInstallDir(legacy); err != nil {
		t.Errorf("an install with only jarvis.exe was rejected: %v", err)
	}
	if got, want := launchTarget(legacy), filepath.Join(legacy, legacyExeName); got != want {
		t.Errorf("launchTarget = %s, want %s", got, want)
	}

	if err := os.WriteFile(filepath.Join(legacy, sidecarExeName), []byte("MZ"), 0644); err != nil {
		t.Fatal(err)
	}
	if got, want := launchTarget(legacy), filepath.Join(legacy, sidecarExeName); got != want {
		t.Errorf("with pillow.exe in place launchTarget = %s, want %s", got, want)
	}
	if got := launchTarget(t.TempDir()); filepath.Base(got) != sidecarExeName {
		t.Errorf("empty dir launchTarget = %s, want %s", got, sidecarExeName)
	}
}
