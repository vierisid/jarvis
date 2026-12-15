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
	// Repoint makes every registration that names the executable from name
	// to instead. Registrations naming anything else are left alone, and a
	// registration that is absent (autostart turned off) stays absent.
	Repoint(installDir, from, to string) error
}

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

// HasLegacyExe reports whether installDir still holds anything under the
// legacy exe name (the exe, or a copy an update or a rollback left).
func HasLegacyExe(installDir string) bool {
	return legacyEntry != "" && hasLegacy(filepath.Join(installDir, legacyEntry))
}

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

	if running != "" && samePathFold(running, legacyExe) {
		// This process is the legacy exe: it cannot remove itself, so it puts
		// a copy of itself in place under the new name and moves the
		// registrations to it. The next start runs pillow.exe, which removes
		// jarvis.exe (the branch below).
		if err := ensureInstalledCopy(running, liveExe, runningVersion, binVersion); err != nil {
			return fmt.Errorf("copying %s to %s: %w", legacy, installed, err)
		}
		if err := reg.Repoint(dir, legacyExe, liveExe); err != nil {
			return fmt.Errorf("pointing at %s: %w", installed, err)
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
	if err := reg.Repoint(dir, legacyExe, liveExe); err != nil {
		return fmt.Errorf("pointing at %s: %w", installed, err)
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
	staging := liveExe + ".staging"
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

// samePathFold compares two file paths the way Windows does: cleaned and
// case-insensitively.
func samePathFold(a, b string) bool {
	return strings.EqualFold(filepath.Clean(a), filepath.Clean(b))
}
