//go:build windows

package update

import (
	"fmt"
	"os"
	"path/filepath"
)

// payloadEntry is the only file the win32 package ships under bin/. It is
// installed as installedEntry; an install from before the rename has
// legacyEntry instead (MigrateLegacyExe moves it).
const (
	payloadEntry   = WindowsPayloadExe
	installedEntry = WindowsExeName
	legacyEntry    = LegacyWindowsExeName
)

// ExecutableIn is the sidecar binary inside an install directory.
func ExecutableIn(installDir string) string {
	return filepath.Join(installDir, installedEntry)
}

// PayloadIn is the sidecar binary inside a staged package's bin/.
func PayloadIn(stagedBin string) string {
	return filepath.Join(stagedBin, payloadEntry)
}

// CheckPayloadLayout rejects a package missing the executable we install, so
// a malformed publish does not surface as a signature failure.
func CheckPayloadLayout(stagedBin, version string) error {
	if _, err := os.Stat(filepath.Join(stagedBin, payloadEntry)); err != nil {
		return fmt.Errorf("sidecar %s should contain %s but does not — the published package looks malformed",
			version, payloadEntry)
	}
	return nil
}

// installDirOf maps a running executable to its install directory: the
// directory pillow.exe sits in, or jarvis.exe for an install from before the
// rename (and the npm package, whose bin/ keeps jarvis.exe).
func installDirOf(exe string) (string, error) { return windowsInstallDir(exe) }
