package update

// Moving a Windows install from jarvis.exe to pillow.exe (the app is being
// renamed; for now only the exe file names change). Two paths reach a
// directory that still has jarvis.exe:
//
//   - An updater from before the rename (in every install in the field)
//     swaps the new release in as jarvis.exe, relaunches it, and leaves
//     jarvis.exe.old for the rollback. The new code then runs as jarvis.exe.
//   - The new installer runs over an old install.
//
// Both end the same way: pillow.exe in place, everything outside the install
// directory that names the exe (autostart, the uninstall entry's icon,
// shortcuts, the notification icon and the jarvis:// handler) naming
// pillow.exe, and jarvis.exe with its .old/.staging/.failed-* copies removed.
// The order keeps a runnable exe and a working autostart at every step: the
// copy comes first, the registrations move only once it is in place, and the
// old name goes only once nothing points at it and nothing runs from it. A
// step that fails leaves things as they were and is tried again on the next
// start.

import (
	"bytes"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// exeRegistrations is what outside the install directory names the installed
// executable by path.
type exeRegistrations interface {
	// RepointRun moves the autostart Run value from from to to. It is the one
	// registration whose loss costs the user something they did not ask for
	// (the app no longer starting at login), so its failure blocks.
	RepointRun(installDir, from, to string) error
	// RepointOthers moves every other registration that names from to to.
	// Registrations naming anything else are left alone, one that is absent
	// stays absent, and one that cannot be read is skipped. Only a failed
	// write of one that names from is an error, and it is retried on the
	// next start rather than blocking anything.
	RepointOthers(installDir, from, to string) error
	// StillNames reports whether the Run value or the uninstall entry's icon
	// still names from, by a looser match than the repoint
	// (namesLegacyLoosely). The legacy exe is never removed while one does
	// (review m3).
	StillNames(installDir, from string) bool
}

// PartialMigrationError is a migration whose copy and autostart are in place
// but some other registration (a shortcut, the uninstall icon, the
// notification identity) could not be written yet. The app is fully usable
// under the new name, an update may go ahead, and the rest is retried on the
// next start.
type PartialMigrationError struct{ Err error }

func (e *PartialMigrationError) Error() string {
	return "some registrations still name the old exe: " + e.Err.Error()
}

func (e *PartialMigrationError) Unwrap() error { return e.Err }

// MigrateLegacyExe moves the install in installDir from the legacy exe name to
// the installed one. running is the executable of the calling process, or ""
// when the caller does not run from installDir (the installer, which has
// stopped the app). runningVersion is the caller's own version, used only when
// running is the legacy exe. A platform without a legacy name has nothing to
// do. It returns nil when there was nothing to move.
func MigrateLegacyExe(installDir, running, runningVersion string) error {
	if legacyEntry == "" {
		return nil
	}
	return migrateLegacy(installDir, running, runningVersion, legacyEntry, installedEntry,
		platformRegistrations, BinaryVersion)
}

// hasLegacy reports whether anything is left under the legacy exe name (the
// exe, or a copy an update or a rollback kept).
func hasLegacy(legacyExe string) bool {
	for _, p := range []string{legacyExe, legacyExe + ".old", legacyExe + ".staging"} {
		if _, err := os.Lstat(p); err == nil {
			return true
		}
	}
	left, _ := filepath.Glob(legacyExe + ".failed-*")
	return len(left) > 0
}

func migrateLegacy(dir, running, runningVersion, legacy, installed string,
	reg exeRegistrations, binVersion func(string) (string, error)) error {
	if legacy == "" {
		return nil
	}
	legacyExe := filepath.Join(dir, legacy)
	liveExe := filepath.Join(dir, installed)

	if running != "" && samePathExe(running, legacyExe) {
		// This process is the legacy exe: it cannot remove itself, so it puts
		// a copy of itself in place under the new name and moves the
		// registrations to it. The next start runs pillow.exe, which removes
		// jarvis.exe (the branch below).
		if err := ensureInstalledCopy(running, liveExe, runningVersion, binVersion); err != nil {
			return fmt.Errorf("copying %s to %s: %w", legacy, installed, err)
		}
		if err := reg.RepointRun(dir, legacyExe, liveExe); err != nil {
			return fmt.Errorf("pointing autostart at %s: %w", installed, err)
		}
		if err := reg.RepointOthers(dir, legacyExe, liveExe); err != nil {
			return &PartialMigrationError{Err: err}
		}
		return nil
	}

	if !hasLegacy(legacyExe) {
		return nil
	}
	if _, err := os.Stat(liveExe); err != nil {
		// Nothing under the new name to move to: the legacy exe stays what
		// everything points at.
		return nil
	}
	if err := reg.RepointRun(dir, legacyExe, liveExe); err != nil {
		return fmt.Errorf("pointing autostart at %s: %w", installed, err)
	}
	if err := reg.RepointOthers(dir, legacyExe, liveExe); err != nil {
		// Something that names the legacy exe could not be moved: keep it.
		return &PartialMigrationError{Err: err}
	}
	if reg.StillNames(dir, legacyExe) {
		return fmt.Errorf("autostart or the uninstall entry still names %s, so it is kept", legacy)
	}
	return removeLegacy(legacyExe)
}

// ensureInstalledCopy puts a byte-for-byte copy of running at liveExe, unless
// liveExe already reports a version at least runningVersion (a later update
// installed it; it must not be downgraded).
func ensureInstalledCopy(running, liveExe, runningVersion string, binVersion func(string) (string, error)) error {
	if _, err := os.Stat(liveExe); err == nil {
		if v, err := binVersion(liveExe); err == nil && ValidVersion(v) && !VersionLess(v, runningVersion) {
			return nil
		}
	}
	// A name of its own, not Swap's .staging (review m2): the two must never
	// remove each other's half-made copy.
	staging := liveExe + ".migrate"
	os.Remove(staging)
	if err := CopyFilePreserve(running, staging); err != nil {
		os.Remove(staging)
		return err
	}
	if err := sameContent(running, staging); err != nil {
		os.Remove(staging)
		return err
	}
	if err := os.Rename(staging, liveExe); err != nil {
		os.Remove(staging)
		return err
	}
	return nil
}

func sameContent(a, b string) error {
	sum := func(p string) ([]byte, error) {
		f, err := os.Open(p)
		if err != nil {
			return nil, err
		}
		defer f.Close()
		h := sha256.New()
		if _, err := io.Copy(h, f); err != nil {
			return nil, err
		}
		return h.Sum(nil), nil
	}
	as, err := sum(a)
	if err != nil {
		return err
	}
	bs, err := sum(b)
	if err != nil {
		return err
	}
	if !bytes.Equal(as, bs) {
		return fmt.Errorf("the copy at %s does not match %s", b, a)
	}
	return nil
}

// removeLegacy removes the legacy exe and every copy kept under its name. A
// file that cannot go yet (on Windows, one still executing) is reported, and
// the next start tries again.
func removeLegacy(legacyExe string) error {
	paths := []string{legacyExe + ".staging", legacyExe + ".old"}
	if left, err := filepath.Glob(legacyExe + ".failed-*"); err == nil {
		paths = append(paths, left...)
	}
	paths = append(paths, legacyExe)
	var errs []error
	for _, p := range paths {
		if err := os.RemoveAll(p); err != nil && !os.IsNotExist(err) {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

// startMenuShortcutDepth is how many levels of subfolders under the Start
// Menu's Programs are searched for a shortcut to the app (review m4).
const startMenuShortcutDepth = 3

// shortcutRoot is a folder searched for shortcuts, with how many levels of
// subfolders below it are searched too (0: the folder alone).
type shortcutRoot struct {
	dir   string
	depth int
}

// findShortcuts lists the .lnk files under each root, down to its depth. A
// folder that cannot be read is skipped. Folder links are not followed, so a
// junction cannot lead the search out of the root or round in a loop.
func findShortcuts(roots []shortcutRoot) []string {
	var links []string
	var walk func(dir string, depth int)
	walk = func(dir string, depth int) {
		entries, err := os.ReadDir(dir)
		if err != nil {
			return
		}
		for _, e := range entries {
			p := filepath.Join(dir, e.Name())
			switch {
			case e.Type()&os.ModeSymlink != 0:
				if strings.EqualFold(filepath.Ext(e.Name()), ".lnk") {
					links = append(links, p)
				}
			case e.IsDir():
				if depth > 0 {
					walk(p, depth-1)
				}
			case strings.EqualFold(filepath.Ext(e.Name()), ".lnk"):
				links = append(links, p)
			}
		}
	}
	for _, r := range roots {
		walk(r.dir, r.depth)
	}
	return links
}

// samePathExe compares two executable paths the way Windows does (review m3):
// quotes and surrounding space dropped, separators and case folded, and each
// folder resolved first (symlinks and junctions, and on Windows 8.3 short
// names to long ones), the way the install directory itself was resolved.
// A registration holds the path as it was written (the installer's
// %LOCALAPPDATA%, the app's own os.Executable()), which may be another form
// of the same file.
func samePathExe(a, b string) bool {
	a, b = cleanExePath(a), cleanExePath(b)
	if a == "" || b == "" || !strings.EqualFold(filepath.Base(a), filepath.Base(b)) {
		return false
	}
	return strings.EqualFold(resolveDir(filepath.Dir(a)), resolveDir(filepath.Dir(b)))
}

func cleanExePath(p string) string {
	p = strings.Trim(strings.TrimSpace(p), `"`)
	if p == "" {
		return ""
	}
	return filepath.Clean(filepath.FromSlash(p))
}

// resolveDir is a folder in its canonical form, or as written when it cannot
// be resolved (it is gone, or not accessible).
func resolveDir(dir string) string {
	if r, err := filepath.EvalSymlinks(dir); err == nil {
		dir = r
	}
	return filepath.Clean(longPath(dir))
}

// namesLegacyLoosely is the check before the legacy exe is removed: p names a
// file of the legacy name in installDir, by samePathExe or, when in doubt, in
// a folder of the same name. It errs on keeping the exe, which costs a file;
// removing it while autostart still names it costs the user their autostart.
func namesLegacyLoosely(p, installDir, legacyExe string) bool {
	p = cleanExePath(p)
	if p == "" || !strings.EqualFold(filepath.Base(p), filepath.Base(legacyExe)) {
		return false
	}
	return samePathExe(p, legacyExe) ||
		strings.EqualFold(filepath.Base(filepath.Dir(p)), filepath.Base(filepath.Clean(installDir)))
}
