package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jarvis/sidecar/internal/update"
)

// The Windows names (jarvis.exe before the rename, pillow.exe after) are
// driven through the entryOf seam, so these run on every OS.

func renameEntryOf(exe string) string {
	if strings.EqualFold(filepath.Base(exe), "jarvis.exe") {
		return "jarvis.exe"
	}
	return "pillow.exe"
}

type migrateCalls struct {
	mu    sync.Mutex
	calls [][3]string
	err   error
	// installedBefore is how many installs had happened at the first call.
	installedBefore int
}

func (m *migrateCalls) seam(f *fakeUpdater) func(dir, running, version string) error {
	return func(dir, running, version string) error {
		f.mu.Lock()
		n := len(f.installed)
		f.mu.Unlock()
		m.mu.Lock()
		defer m.mu.Unlock()
		if len(m.calls) == 0 {
			m.installedBefore = n
		}
		m.calls = append(m.calls, [3]string{dir, running, version})
		return m.err
	}
}

func (m *migrateCalls) get() [][3]string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([][3]string(nil), m.calls...)
}

// legacyUpdater is a native install still running as jarvis.exe whose
// proven-start cleanup has already run (so OnAck does not migrate on its own).
func legacyUpdater(t *testing.T, exeName string) (*fakeUpdater, *migrateCalls) {
	t.Helper()
	mode := nativeMode(t)
	f := newFakeUpdater(t, "0.14.0", mode)
	f.exe = filepath.Join(mode.InstallDir, exeName)
	f.entryOf = renameEntryOf
	m := &migrateCalls{}
	f.migrate = m.seam(f)
	f.Updater.mu.Lock()
	f.cleaned = true
	f.Updater.mu.Unlock()
	f.published["0.15.0"] = true
	f.OnAck("0.15.0")
	f.waitSettled(t)
	return f, m
}

// An update applied while still running as jarvis.exe first puts this
// version in place as pillow.exe (with autostart and the rest moved to it),
// so the swap keeps it as pillow.exe.old and a failed update rolls back to a
// copy under the name everything points at.
func TestUpdaterMovesToPillowBeforeAnUpdateFromJarvisExe(t *testing.T) {
	f, m := legacyUpdater(t, "jarvis.exe")
	if err := f.Start(""); err != nil {
		t.Fatal(err)
	}
	f.waitSettled(t)

	calls := m.get()
	if len(calls) != 1 || calls[0] != [3]string{f.mode.InstallDir, f.exe, "0.14.0"} {
		t.Fatalf("migrate calls = %v", calls)
	}
	if m.installedBefore != 0 {
		t.Error("the migration ran after the install")
	}
	waitHandedOff(t, f)
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.installed) != 1 {
		t.Errorf("installed = %v", f.installed)
	}
	if want := update.ExecutableIn(f.mode.InstallDir); len(f.handedOff) != 1 || f.handedOff[0] != want {
		t.Errorf("handed off to %v, want %s", f.handedOff, want)
	}
}

// When that move fails, nothing is installed: the app keeps running as
// jarvis.exe and the update can be tried again.
func TestUpdaterDoesNotUpdateWhenTheMoveToPillowFails(t *testing.T) {
	f, m := legacyUpdater(t, "JARVIS.EXE")
	m.err = errors.New("access denied")
	if err := f.Start(""); err != nil {
		t.Fatal(err)
	}
	f.waitSettled(t)

	o := f.Offer()
	if o.State.Phase != updatePhaseFailed || !strings.Contains(o.State.Error, "pillow.exe") {
		t.Fatalf("state = %+v, want failed naming pillow.exe", o.State)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.installed) != 0 || len(f.handedOff) != 0 {
		t.Errorf("installed %v, handed off %v after a failed move", f.installed, f.handedOff)
	}
}

// Review M1: when the copy and autostart are in place but some other
// registration (an unrelated shortcut, the uninstall icon) could not be moved,
// the update goes ahead; the rest is retried on the next start.
func TestUpdaterUpdatesAfterAPartialMoveToPillow(t *testing.T) {
	f, m := legacyUpdater(t, "jarvis.exe")
	m.err = &update.PartialMigrationError{Err: errors.New("shortcut save refused")}
	if err := f.Start(""); err != nil {
		t.Fatal(err)
	}
	f.waitSettled(t)
	waitHandedOff(t, f)

	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.installed) != 1 || len(f.handedOff) != 1 {
		t.Errorf("installed %v, handed off %v: a partial move blocked the update", f.installed, f.handedOff)
	}
}

// Review m2: the proven-start migration (cleanupPrevious, on a goroutine of
// its own) waits while an update is installing, so it can never see the
// moment in the swap when pillow.exe is renamed aside.
func TestUpdaterProvenStartMigrationWaitsForTheInstall(t *testing.T) {
	f, m := legacyUpdater(t, "pillow.exe")
	entered, release := make(chan struct{}), make(chan struct{})
	f.install = func(_ context.Context, rel *update.Release, _ string, _ func(string)) error {
		close(entered)
		<-release
		f.mu.Lock()
		f.installed = append(f.installed, rel.Version)
		f.mu.Unlock()
		return nil
	}
	if err := f.Start(""); err != nil {
		t.Fatal(err)
	}
	<-entered
	f.Updater.mu.Lock()
	f.cleaned = false
	f.Updater.mu.Unlock()
	done := make(chan struct{})
	go func() { f.cleanupPrevious(); close(done) }()
	time.Sleep(50 * time.Millisecond)
	if calls := m.get(); len(calls) != 0 {
		t.Errorf("the migration ran while the install was in progress: %v", calls)
	}
	close(release)
	<-done
	f.waitSettled(t)
	if calls := m.get(); len(calls) != 1 {
		t.Errorf("migrate calls after the install = %v, want one", calls)
	}
}

// Running as pillow.exe, an update does not migrate first.
func TestUpdaterUpdatesPillowWithoutMigrating(t *testing.T) {
	f, m := legacyUpdater(t, "pillow.exe")
	if err := f.Start(""); err != nil {
		t.Fatal(err)
	}
	f.waitSettled(t)
	if calls := m.get(); len(calls) != 0 {
		t.Errorf("migrate called: %v", calls)
	}
}

// An updater from before the rename installed this version as jarvis.exe and
// kept jarvis.exe.old. Once proven, the cleanup removes that copy (not a
// pillow.exe.old that is not there) and then moves the install to pillow.exe.
func TestUpdaterCleanupAfterAnOldUpdaterInstalledJarvisExe(t *testing.T) {
	mode := nativeMode(t)
	f := newFakeUpdater(t, "0.14.0", mode)
	f.exe = filepath.Join(mode.InstallDir, "jarvis.exe")
	f.entryOf = renameEntryOf
	m := &migrateCalls{}
	f.migrate = m.seam(f)
	old := filepath.Join(mode.InstallDir, "jarvis.exe.old")
	for _, p := range []string{f.exe, old} {
		if err := os.WriteFile(p, []byte("x"), 0755); err != nil {
			t.Fatal(err)
		}
	}

	f.cleanupPrevious()
	if _, err := os.Stat(old); !os.IsNotExist(err) {
		t.Errorf("jarvis.exe.old left after a proven start: %v", err)
	}
	if _, err := os.Stat(f.exe); err != nil {
		t.Errorf("the running jarvis.exe was touched: %v", err)
	}
	if calls := m.get(); len(calls) != 1 || calls[0] != [3]string{mode.InstallDir, f.exe, "0.14.0"} {
		t.Errorf("migrate calls = %v", calls)
	}
}

// No migration for a dev build or a package-manager install (whose bin/
// keeps jarvis.exe on purpose).
func TestUpdaterCleanupMigratesOnlyNativeReleaseBuilds(t *testing.T) {
	for _, tc := range []struct {
		name    string
		running string
		mode    update.Mode
	}{
		{"dev build", "dev", update.Mode{Kind: update.ModeNative, InstallDir: t.TempDir()}},
		{"package manager", "0.14.0", update.Mode{Kind: update.ModePackageManager, PackageManager: "bun"}},
		{"manual", "0.14.0", update.Mode{Kind: update.ModeManual}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFakeUpdater(t, tc.running, tc.mode)
			f.exe = filepath.Join(t.TempDir(), "jarvis.exe")
			f.entryOf = renameEntryOf
			m := &migrateCalls{}
			f.migrate = m.seam(f)
			f.cleanupPrevious()
			if calls := m.get(); len(calls) != 0 {
				t.Errorf("migrate called: %v", calls)
			}
		})
	}
}
