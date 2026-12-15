package update

// Install-directory operations shared by the installer (stop -> swap -> launch)
// and the self-updating sidecar (swap while running -> relaunch -> clean up once
// the new process is healthy). The live payload entry is renamed aside rather
// than overwritten, which every platform allows even while it is executing,
// and the previous copy is kept as <entry>.old until the caller is sure it no
// longer needs to roll back.

import (
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

const (
	// AppBundleName is the macOS payload: the whole app bundle.
	AppBundleName = "Jarvis.app"
	// WindowsPayloadExe is the file the win32 npm package ships under bin/.
	// It keeps the old name on purpose: the updaters already installed in the
	// field require bin/jarvis.exe in the package, verify its signature and
	// install it, so renaming it would strand every existing install.
	WindowsPayloadExe = "jarvis.exe"
	// WindowsExeName is the name the Windows app is installed under: the
	// payload (WindowsPayloadExe) lands in the install directory as this.
	WindowsExeName = "pillow.exe"
	// LegacyWindowsExeName is the name installs used before the rename. An
	// install that still has it is moved to WindowsExeName (MigrateLegacyExe).
	LegacyWindowsExeName = "jarvis.exe"
	// MinBundledSidecarVersion is the first sidecar release whose darwin npm
	// package ships the Jarvis.app bundle rather than a bare binary. Earlier
	// packages cannot be installed: macOS notifications are unavailable to a
	// bare binary, and TCC grants bind to a bundle identity, so installing one
	// would produce a sidecar that silently cannot notify or hold permissions.
	MinBundledSidecarVersion = "0.9.1"
)

func livePath(installDir string) string    { return filepath.Join(installDir, installedEntry) }
func oldPath(installDir string) string     { return livePath(installDir) + ".old" }
func stagingPath(installDir string) string { return livePath(installDir) + ".staging" }

// Swap, Rollback and CleanupOld act on this platform's installedEntry (Swap
// takes payloadEntry out of the staged package; the two differ on Windows
// only). The entry-parameterised forms below let the tests drive the bundle
// (directory) shape and the Windows names on any OS.

// Swap replaces the install directory's installed entry with the staged
// payload entry.
// The copy lands next to the destination first (same volume, so the final
// rename is atomic), the live entry is renamed to .old, and the staged one is
// renamed into place; a failure at the last step renames .old back. On
// success .old is KEPT: the installer drops it right away with CleanupOld, a
// running sidecar only once its replacement has proven healthy (Rollback
// otherwise).
func Swap(stagedBin, installDir string) error {
	return swapEntry(stagedBin, installDir, payloadEntry, installedEntry)
}

// swapEntry installs stagedBin/payload as installDir/entry.
func swapEntry(stagedBin, installDir, payload, entry string) error {
	src := filepath.Join(stagedBin, payload)
	fi, err := os.Stat(src)
	if err != nil {
		return fmt.Errorf("payload lacks %s: %w", payload, err)
	}
	dst := filepath.Join(installDir, entry)
	old, staged := dst+".old", dst+".staging"

	os.RemoveAll(staged)
	if fi.IsDir() {
		err = CopyTree(src, staged)
	} else {
		err = CopyFilePreserve(src, staged)
	}
	if err != nil {
		os.RemoveAll(staged)
		return err
	}

	// A leftover from an earlier update. Removing it can only fail when that
	// copy is still executing (Windows), and then the rename below fails too
	// and reports it.
	os.RemoveAll(old)
	hadOld := false
	if _, err := os.Stat(dst); err == nil {
		if err := os.Rename(dst, old); err != nil {
			os.RemoveAll(staged)
			return err
		}
		hadOld = true
	}
	if err := os.Rename(staged, dst); err != nil {
		if hadOld {
			_ = os.Rename(old, dst) // roll back
		}
		os.RemoveAll(staged)
		return err
	}
	return nil
}

// Rollback undoes a successful Swap: the new entry is removed and .old is
// renamed back into place. It refuses when there is no .old to restore, so a
// second call can never delete the only copy.
func Rollback(installDir string) error {
	return rollbackEntry(installDir, installedEntry)
}

func rollbackEntry(installDir, entry string) error {
	dst := filepath.Join(installDir, entry)
	old := dst + ".old"
	if _, err := os.Stat(old); err != nil {
		return fmt.Errorf("nothing to roll back to: %w", err)
	}
	// A unique name: an earlier .failed may still be executing on Windows,
	// and a rename can replace neither a running image nor a directory.
	failed := fmt.Sprintf("%s.failed-%d", dst, time.Now().UnixNano())
	// Rename rather than delete first: on Windows a just-crashed exe can stay
	// locked for a moment, and a rename is still allowed then.
	if _, err := os.Stat(dst); err == nil {
		if err := os.Rename(dst, failed); err != nil {
			return err
		}
	}
	if err := os.Rename(old, dst); err != nil {
		_ = os.Rename(failed, dst)
		return err
	}
	os.RemoveAll(failed)
	return nil
}

// CleanupOld removes the previous copy a Swap kept (and any .failed-* left by
// a Rollback whose removal was refused). Nothing to clean is not an error; on
// Windows a copy that is still executing cannot go yet, and that is reported.
func CleanupOld(installDir string) error {
	return cleanupOldEntry(installDir, installedEntry)
}

func cleanupOldEntry(installDir, entry string) error {
	live := filepath.Join(installDir, entry)
	if leftovers, err := filepath.Glob(live + ".failed-*"); err == nil {
		for _, f := range leftovers {
			os.RemoveAll(f)
		}
	}
	if err := os.RemoveAll(live + ".old"); err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}

// HasOld reports whether a Swap's previous copy is still present.
func HasOld(installDir string) bool {
	return hasOldEntry(installDir, installedEntry)
}

func hasOldEntry(installDir, entry string) bool {
	_, err := os.Stat(filepath.Join(installDir, entry) + ".old")
	return err == nil
}

// EntryOf is the install-directory entry a running executable occupies:
// installedEntry, except on Windows for a process still running from an
// install made before the rename, whose entry is LegacyWindowsExeName. The
// copy an update kept for that process, and the copy a rollback puts back and
// relaunches, are under that same name: the updater that installed it (an
// older release) swapped jarvis.exe, not pillow.exe.
func EntryOf(exe string) string { return entryOf(exe, installedEntry, legacyEntry) }

func entryOf(exe, installed, legacy string) string {
	if legacy != "" && strings.EqualFold(filepath.Base(exe), legacy) {
		return legacy
	}
	return installed
}

// HasOldEntry is HasOld for an entry from EntryOf.
func HasOldEntry(installDir, entry string) bool { return hasOldEntry(installDir, entry) }

// RollbackEntry is Rollback for an entry from EntryOf.
func RollbackEntry(installDir, entry string) error { return rollbackEntry(installDir, entry) }

// CleanupOldEntry is CleanupOld for an entry from EntryOf.
func CleanupOldEntry(installDir, entry string) error { return cleanupOldEntry(installDir, entry) }

// ExecutableForEntry is what to launch for an entry from EntryOf: ExecutableIn
// for the installed entry, the legacy executable for the legacy one.
func ExecutableForEntry(installDir, entry string) string {
	if entry == installedEntry {
		return ExecutableIn(installDir)
	}
	return filepath.Join(installDir, entry)
}

// InstalledBinaryVersion asks the installed binary directly. It works despite
// the Windows -H windowsgui subsystem: os/exec wires pipes explicitly, so
// main.go's fmt.Println(sidecarVersion) is capturable.
func InstalledBinaryVersion(installDir string) (string, error) {
	return BinaryVersion(ExecutableIn(installDir))
}

// BinaryVersion is InstalledBinaryVersion for an executable named directly.
func BinaryVersion(exe string) (string, error) {
	cmd := exec.Command(exe, "--version")
	hideSubprocessWindow(cmd)
	out, err := cmd.Output()
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(out)), nil
}

// CopyTree copies a directory preserving modes and symlinks (the .app payload
// has no symlinks post-extract, but Frameworks in future payloads might).
func CopyTree(src, dst string) error {
	return filepath.Walk(src, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, path)
		if err != nil {
			return err
		}
		target := filepath.Join(dst, rel)
		switch {
		case info.IsDir():
			return os.MkdirAll(target, info.Mode().Perm())
		case info.Mode()&os.ModeSymlink != 0:
			link, err := os.Readlink(path)
			if err != nil {
				return err
			}
			return os.Symlink(link, target)
		default:
			return CopyFilePreserve(path, target)
		}
	})
}

// CopyFilePreserve copies one file, keeping its permission bits.
func CopyFilePreserve(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	fi, err := in.Stat()
	if err != nil {
		return err
	}
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, fi.Mode().Perm())
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}
