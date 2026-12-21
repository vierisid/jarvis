package update

import (
	"os"
	"path/filepath"
	"testing"
)

// The Windows names are driven explicitly here so the rename runs on every OS
// (CI runs these tests on Linux only).

func exists(p string) bool { _, err := os.Lstat(p); return err == nil }

// The package keeps jarvis.exe; the install gets pillow.exe. An install with
// only jarvis.exe keeps it untouched (it is what runs and what autostart
// names until the migration), and the rollback restores pillow.exe.
func TestSwapInstallsWindowsPayloadUnderTheNewName(t *testing.T) {
	install, staged := t.TempDir(), t.TempDir()
	writeNamed(t, staged, WindowsPayloadExe, "new")
	writeNamed(t, install, WindowsExeName, "old")
	writeNamed(t, install, LegacyWindowsExeName, "legacy")

	if err := swapEntry(staged, install, WindowsPayloadExe, WindowsExeName); err != nil {
		t.Fatal(err)
	}
	if got := readEntry(t, filepath.Join(install, WindowsExeName)); got != "new" {
		t.Errorf("pillow.exe = %q, want new", got)
	}
	if got := readEntry(t, filepath.Join(install, WindowsExeName+".old")); got != "old" {
		t.Errorf("pillow.exe.old = %q, want old", got)
	}
	if got := readEntry(t, filepath.Join(install, LegacyWindowsExeName)); got != "legacy" {
		t.Errorf("jarvis.exe = %q, want it untouched", got)
	}
	if exists(filepath.Join(install, LegacyWindowsExeName+".old")) {
		t.Error("the swap made a jarvis.exe.old")
	}
	if err := rollbackEntry(install, WindowsExeName); err != nil {
		t.Fatal(err)
	}
	if got := readEntry(t, filepath.Join(install, WindowsExeName)); got != "old" {
		t.Errorf("after rollback pillow.exe = %q, want old", got)
	}
}

// An updater from before the rename swaps jarvis.exe and keeps jarvis.exe.old.
// The new code it relaunches runs as jarvis.exe, so the entry it rolls back,
// relaunches and cleans up is jarvis.exe, not pillow.exe.
func TestEntryOfTheLegacyExeRollsBackTheLegacyCopy(t *testing.T) {
	install := t.TempDir()
	writeNamed(t, install, LegacyWindowsExeName, "new code")
	writeNamed(t, install, LegacyWindowsExeName+".old", "previous")
	running := filepath.Join(install, "JARVIS.EXE")

	entry := entryOf(running, WindowsExeName, LegacyWindowsExeName)
	if entry != LegacyWindowsExeName {
		t.Fatalf("entryOf(%s) = %q, want %q", running, entry, LegacyWindowsExeName)
	}
	if got := entryOf(filepath.Join(install, WindowsExeName), WindowsExeName, LegacyWindowsExeName); got != WindowsExeName {
		t.Errorf("entryOf(pillow.exe) = %q", got)
	}
	if got := entryOf(running, "jarvis", ""); got != "jarvis" {
		t.Errorf("without a legacy name entryOf = %q, want the installed entry", got)
	}
	if !hasOldEntry(install, entry) {
		t.Fatal("the legacy .old is not seen")
	}
	if err := rollbackEntry(install, entry); err != nil {
		t.Fatal(err)
	}
	if got := readEntry(t, filepath.Join(install, LegacyWindowsExeName)); got != "previous" {
		t.Errorf("after rollback jarvis.exe = %q, want previous", got)
	}

	// And once proven, the cleanup removes the legacy .old.
	writeNamed(t, install, LegacyWindowsExeName+".old", "previous")
	if err := cleanupOldEntry(install, entry); err != nil {
		t.Fatal(err)
	}
	if exists(filepath.Join(install, LegacyWindowsExeName+".old")) {
		t.Error("jarvis.exe.old left after the cleanup")
	}
}

func TestWindowsInstallDirTakesBothNames(t *testing.T) {
	dir := filepath.Join("C:", "Users", "u", "AppData", "Local", "Programs", "Jarvis")
	for _, name := range []string{"pillow.exe", "Pillow.EXE", "jarvis.exe", "JARVIS.EXE"} {
		if got, err := windowsInstallDir(filepath.Join(dir, name)); err != nil || got != dir {
			t.Errorf("windowsInstallDir(%s) = %q, %v", name, got, err)
		}
	}
	if _, err := windowsInstallDir(filepath.Join(dir, "sidecar-dev.exe")); err == nil {
		t.Error("an unexpected executable name was accepted")
	}
}
