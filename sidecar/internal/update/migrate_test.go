package update

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// The Windows names are driven explicitly here so the rename runs on every OS
// (CI runs these tests on Linux only).

// fakeRegs records one call per migration (the Run repoint, which always
// comes first). err fails the Run repoint, othersErr the other registrations.
type fakeRegs struct {
	calls     [][3]string
	err       error
	othersErr error
	others    int
	// stillNames is what the re-read before the removal finds.
	stillNames bool
}

func (f *fakeRegs) RepointRun(dir, from, to string) error {
	f.calls = append(f.calls, [3]string{dir, from, to})
	return f.err
}

func (f *fakeRegs) RepointOthers(string, string, string) error {
	f.others++
	return f.othersErr
}

func (f *fakeRegs) StillNames(string, string) bool { return f.stillNames }

func noVersion(string) (string, error) { return "", errors.New("not runnable here") }

func versionIs(v string) func(string) (string, error) {
	return func(string) (string, error) { return v, nil }
}

// Running as jarvis.exe: a copy of itself goes in as pillow.exe, the
// registrations move to it, and jarvis.exe stays (it is running).
func TestMigrateFromTheRunningLegacyExe(t *testing.T) {
	dir := t.TempDir()
	writeNamed(t, dir, LegacyWindowsExeName, "the app")
	legacy, live := filepath.Join(dir, LegacyWindowsExeName), filepath.Join(dir, WindowsExeName)
	regs := &fakeRegs{}

	if err := migrateLegacy(dir, legacy, "0.14.0", LegacyWindowsExeName, WindowsExeName, regs, noVersion); err != nil {
		t.Fatal(err)
	}
	if got := readEntry(t, live); got != "the app" {
		t.Errorf("pillow.exe = %q, want a copy of the running exe", got)
	}
	if fi, err := os.Stat(live); err != nil || (runtime.GOOS != "windows" && fi.Mode().Perm()&0100 == 0) {
		t.Errorf("pillow.exe lost the exec bit: %v %v", fi, err)
	}
	if !exists(legacy) {
		t.Error("the running jarvis.exe was removed")
	}
	if exists(live + ".migrate") {
		t.Error("staging copy left behind")
	}
	if len(regs.calls) != 1 || regs.calls[0] != [3]string{dir, legacy, live} {
		t.Errorf("repoint calls = %v", regs.calls)
	}
}

// A registration that cannot move keeps the legacy exe as the one everything
// names: it is still there, and the error is returned so the next start
// tries again.
func TestMigrateKeepsTheLegacyExeWhenRepointFails(t *testing.T) {
	dir := t.TempDir()
	writeNamed(t, dir, LegacyWindowsExeName, "the app")
	legacy := filepath.Join(dir, LegacyWindowsExeName)
	regs := &fakeRegs{err: errors.New("access denied")}

	if err := migrateLegacy(dir, legacy, "0.14.0", LegacyWindowsExeName, WindowsExeName, regs, noVersion); err == nil {
		t.Fatal("no error for a failed repoint")
	}
	if !exists(legacy) {
		t.Fatal("jarvis.exe removed")
	}

	// The same from pillow.exe: jarvis.exe is not removed while anything may
	// still name it.
	writeNamed(t, dir, WindowsExeName, "the app")
	if err := migrateLegacy(dir, filepath.Join(dir, WindowsExeName), "0.14.0", LegacyWindowsExeName, WindowsExeName, regs, noVersion); err == nil {
		t.Fatal("no error for a failed repoint from pillow.exe")
	}
	if !exists(legacy) {
		t.Error("jarvis.exe removed although the registrations still name it")
	}
}

// Review M1: a registration other than autostart (a shortcut, the uninstall
// icon) that cannot be written does not make the migration a failure: the
// copy and autostart are in place, so it is a PartialMigrationError an update
// may go ahead after. Run from pillow.exe it keeps jarvis.exe, which such a
// registration may still name, for the next start to retry.
func TestMigrateOtherRegistrationsFailingIsOnlyPartial(t *testing.T) {
	dir := t.TempDir()
	writeNamed(t, dir, LegacyWindowsExeName, "the app")
	legacy := filepath.Join(dir, LegacyWindowsExeName)
	regs := &fakeRegs{othersErr: errors.New("shortcut save refused")}

	err := migrateLegacy(dir, legacy, "0.14.0", LegacyWindowsExeName, WindowsExeName, regs, noVersion)
	var partial *PartialMigrationError
	if !errors.As(err, &partial) {
		t.Fatalf("err = %v, want a PartialMigrationError", err)
	}
	if !exists(filepath.Join(dir, WindowsExeName)) || len(regs.calls) != 1 || regs.others != 1 {
		t.Errorf("copy or autostart not done (calls %v, others %d)", regs.calls, regs.others)
	}

	err = migrateLegacy(dir, filepath.Join(dir, WindowsExeName), "0.14.0", LegacyWindowsExeName, WindowsExeName, regs, noVersion)
	if !errors.As(err, &partial) {
		t.Fatalf("from pillow.exe err = %v, want a PartialMigrationError", err)
	}
	if !exists(legacy) {
		t.Error("jarvis.exe removed although a registration naming it could not be moved")
	}

	// A failed autostart repoint is a real failure.
	regs = &fakeRegs{err: errors.New("access denied")}
	err = migrateLegacy(dir, legacy, "0.14.0", LegacyWindowsExeName, WindowsExeName, regs, noVersion)
	if err == nil || errors.As(err, &partial) {
		t.Errorf("failed autostart repoint: err = %v, want a blocking error", err)
	}
}

// Review m3: jarvis.exe is never removed while autostart or the uninstall
// icon still names it, whatever the repoint said.
func TestMigrateKeepsTheLegacyExeWhileAutostartStillNamesIt(t *testing.T) {
	dir := t.TempDir()
	writeNamed(t, dir, WindowsExeName, "the app")
	writeNamed(t, dir, LegacyWindowsExeName, "legacy")
	regs := &fakeRegs{stillNames: true}
	if err := migrateLegacy(dir, "", "", LegacyWindowsExeName, WindowsExeName, regs, noVersion); err == nil {
		t.Error("no error while autostart still names jarvis.exe")
	}
	if !exists(filepath.Join(dir, LegacyWindowsExeName)) {
		t.Error("jarvis.exe removed while autostart still names it")
	}
}

// Review m3: an exe path is compared the way Windows does, with each folder
// resolved first, not as text.
func TestSamePathExeComparesResolvedFolders(t *testing.T) {
	real := filepath.Join(t.TempDir(), "Jarvis")
	if err := os.MkdirAll(real, 0755); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(t.TempDir(), "link")
	if err := os.Symlink(real, link); err != nil {
		t.Skipf("no symlinks here: %v", err)
	}
	exe := filepath.Join(real, "jarvis.exe")
	for _, same := range []string{
		filepath.Join(link, "jarvis.exe"),
		filepath.Join(real, "JARVIS.EXE"),
		`"` + exe + `"`,
		" " + exe + " ",
		filepath.Join(real, ".", "jarvis.exe"),
	} {
		if !samePathExe(same, exe) {
			t.Errorf("samePathExe(%q, %q) = false", same, exe)
		}
	}
	for _, other := range []string{
		filepath.Join(real, "pillow.exe"),
		filepath.Join(t.TempDir(), "jarvis.exe"),
		"",
	} {
		if samePathExe(other, exe) {
			t.Errorf("samePathExe(%q, %q) = true", other, exe)
		}
	}
	// The loose match before a removal also takes a folder of the same name
	// it cannot resolve (another form of the path that does not resolve here).
	if !namesLegacyLoosely(filepath.Join("/nowhere", "jarvis", "JARVIS.exe"), real, exe) {
		t.Error("namesLegacyLoosely missed a same-named folder")
	}
	if namesLegacyLoosely(filepath.Join(real, "pillow.exe"), real, exe) {
		t.Error("namesLegacyLoosely took pillow.exe for the legacy exe")
	}
}

// Review m4 (owner, 15 Dec 2026): Start Menu subfolders are searched down to
// three levels; the other folders at their top level only.
func TestFindShortcutsSearchesStartMenuSubfolders(t *testing.T) {
	start, desk := t.TempDir(), t.TempDir()
	for _, p := range []string{
		filepath.Join(start, "Jarvis.lnk"),
		filepath.Join(start, "Tools", "Jarvis.LNK"),
		filepath.Join(start, "a", "b", "c", "deep.lnk"),
		filepath.Join(start, "a", "b", "c", "d", "too-deep.lnk"),
		filepath.Join(start, "Tools", "readme.txt"),
		filepath.Join(desk, "Jarvis.lnk"),
		filepath.Join(desk, "sub", "not-searched.lnk"),
	} {
		writeNamed(t, filepath.Dir(p), filepath.Base(p), "x")
	}
	got := map[string]bool{}
	for _, l := range findShortcuts([]shortcutRoot{{start, startMenuShortcutDepth}, {desk, 0}, {filepath.Join(desk, "missing"), 3}}) {
		rel, _ := filepath.Rel(filepath.Dir(start), l)
		if strings.HasPrefix(l, desk) {
			rel, _ = filepath.Rel(filepath.Dir(desk), l)
			rel = "desk:" + filepath.ToSlash(rel[strings.Index(rel, string(filepath.Separator))+1:])
		} else {
			rel = "start:" + filepath.ToSlash(rel[strings.Index(rel, string(filepath.Separator))+1:])
		}
		got[rel] = true
	}
	want := map[string]bool{"start:Jarvis.lnk": true, "start:Tools/Jarvis.LNK": true, "start:a/b/c/deep.lnk": true, "desk:Jarvis.lnk": true}
	if len(got) != len(want) {
		t.Errorf("found %v, want %v", got, want)
	}
	for k := range want {
		if !got[k] {
			t.Errorf("missing %s (found %v)", k, got)
		}
	}
}

// Review m2: the migration never touches Swap's pillow.exe.staging, which an
// update in progress may be about to rename into place.
func TestMigrateLeavesSwapStagingAlone(t *testing.T) {
	dir := t.TempDir()
	writeNamed(t, dir, LegacyWindowsExeName, "the app")
	writeNamed(t, dir, WindowsExeName+".staging", "the update")
	legacy := filepath.Join(dir, LegacyWindowsExeName)

	if err := migrateLegacy(dir, legacy, "0.14.0", LegacyWindowsExeName, WindowsExeName, &fakeRegs{}, noVersion); err != nil {
		t.Fatal(err)
	}
	if got := readEntry(t, filepath.Join(dir, WindowsExeName+".staging")); got != "the update" {
		t.Errorf("pillow.exe.staging = %q, want the update left alone", got)
	}
}

// pillow.exe put there by a later update is not replaced by an older copy.
func TestMigrateDoesNotDowngradeANewerPillow(t *testing.T) {
	dir := t.TempDir()
	writeNamed(t, dir, LegacyWindowsExeName, "0.14.0 build")
	writeNamed(t, dir, WindowsExeName, "0.15.0 build")
	legacy := filepath.Join(dir, LegacyWindowsExeName)

	if err := migrateLegacy(dir, legacy, "0.14.0", LegacyWindowsExeName, WindowsExeName, &fakeRegs{}, versionIs("0.15.0")); err != nil {
		t.Fatal(err)
	}
	if got := readEntry(t, filepath.Join(dir, WindowsExeName)); got != "0.15.0 build" {
		t.Errorf("pillow.exe = %q, want the newer one kept", got)
	}

	// An older or unrunnable one is replaced.
	for _, ver := range []func(string) (string, error){versionIs("0.13.0"), noVersion} {
		writeNamed(t, dir, WindowsExeName, "stale")
		if err := migrateLegacy(dir, legacy, "0.14.0", LegacyWindowsExeName, WindowsExeName, &fakeRegs{}, ver); err != nil {
			t.Fatal(err)
		}
		if got := readEntry(t, filepath.Join(dir, WindowsExeName)); got != "0.14.0 build" {
			t.Errorf("pillow.exe = %q, want the running copy", got)
		}
	}
}

// Running as pillow.exe (the next start), and the installer (running ""):
// the registrations move, then jarvis.exe and every copy under its name go.
func TestMigrateRemovesTheLegacyExeOnceNothingNamesIt(t *testing.T) {
	for _, tc := range []struct {
		name    string
		running func(dir string) string
	}{
		{"from pillow.exe", func(dir string) string { return filepath.Join(dir, WindowsExeName) }},
		{"from the installer", func(string) string { return "" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			writeNamed(t, dir, WindowsExeName, "the app")
			for _, n := range []string{"", ".old", ".staging", ".failed-12"} {
				writeNamed(t, dir, LegacyWindowsExeName+n, "legacy")
			}
			regs := &fakeRegs{}
			if err := migrateLegacy(dir, tc.running(dir), "0.14.0", LegacyWindowsExeName, WindowsExeName, regs, noVersion); err != nil {
				t.Fatal(err)
			}
			legacy := filepath.Join(dir, LegacyWindowsExeName)
			if len(regs.calls) != 1 || regs.calls[0] != [3]string{dir, legacy, filepath.Join(dir, WindowsExeName)} {
				t.Errorf("repoint calls = %v", regs.calls)
			}
			if hasLegacy(legacy) {
				left, _ := filepath.Glob(legacy + "*")
				t.Errorf("legacy files left: %v", left)
			}
			if got := readEntry(t, filepath.Join(dir, WindowsExeName)); got != "the app" {
				t.Errorf("pillow.exe = %q", got)
			}
		})
	}
}

// Nothing to do: no legacy files (repoint is not even asked), or no pillow.exe
// to move to (the legacy exe stays what everything names).
func TestMigrateLeavesOtherInstallsAlone(t *testing.T) {
	dir := t.TempDir()
	writeNamed(t, dir, WindowsExeName, "the app")
	regs := &fakeRegs{}
	if err := migrateLegacy(dir, filepath.Join(dir, WindowsExeName), "0.14.0", LegacyWindowsExeName, WindowsExeName, regs, noVersion); err != nil {
		t.Fatal(err)
	}
	if len(regs.calls) != 0 {
		t.Errorf("repoint asked with no legacy exe: %v", regs.calls)
	}

	dir = t.TempDir()
	writeNamed(t, dir, LegacyWindowsExeName, "legacy")
	if err := migrateLegacy(dir, "", "0.14.0", LegacyWindowsExeName, WindowsExeName, regs, noVersion); err != nil {
		t.Fatal(err)
	}
	if !exists(filepath.Join(dir, LegacyWindowsExeName)) || len(regs.calls) != 0 {
		t.Errorf("with no pillow.exe the legacy exe was touched (calls %v)", regs.calls)
	}

	// No legacy name on this platform: nothing at all.
	if err := migrateLegacy(dir, "", "0.14.0", "", "jarvis", regs, noVersion); err != nil || len(regs.calls) != 0 {
		t.Errorf("no legacy name: %v, calls %v", err, regs.calls)
	}
}
