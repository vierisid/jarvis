//go:build windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"

	"github.com/jarvis/sidecar/internal/autostart"
	"github.com/jarvis/sidecar/internal/update"
)

const (
	sidecarExeName = update.WindowsExeName
	// legacyExeName is the app's name in installs from before the rename. A
	// running one is stopped like pillow.exe, and the install is moved off it
	// after the swap (update.MigrateLegacyExe).
	legacyExeName    = update.LegacyWindowsExeName
	uninstallKeyPath = update.UninstallKeyPath

	trayWindowClass = "JarvisSidecarTray"
	trayWmCopyData  = 0x004A
	// quitCopyDataMagic mirrors the sidecar's tray_windows.go receiver: a
	// WM_COPYDATA tagged with 'JVQT' asks the running sidecar to shut down
	// cleanly (client.Stop → mic released, websocket closed).
	quitCopyDataMagic = 0x4A565154
)

// installDirDefault is %LOCALAPPDATA%\Programs\Jarvis — the per-user install
// convention (VS Code, Discord, Slack); no admin/UAC involved.
func installDirDefault() (string, error) {
	base := os.Getenv("LOCALAPPDATA")
	if base == "" {
		return "", fmt.Errorf("LOCALAPPDATA is not set")
	}
	dir := filepath.Join(base, "Programs", "Jarvis")
	if err := os.MkdirAll(dir, 0755); err != nil {
		return "", err
	}
	return dir, nil
}

// detectInstalled reads DisplayVersion from our uninstall key, falling back to
// asking an exe found at the default location.
func detectInstalled() (installedSidecar, error) {
	var inst installedSidecar
	if k, err := registry.OpenKey(registry.CURRENT_USER, uninstallKeyPath, registry.QUERY_VALUE); err == nil {
		ver, _, verr := k.GetStringValue("DisplayVersion")
		loc, _, lerr := k.GetStringValue("InstallLocation")
		k.Close()
		if verr == nil && lerr == nil && ver != "" && loc != "" {
			inst.Version, inst.InstallDir = ver, loc
			return inst, nil
		}
	}
	if base := os.Getenv("LOCALAPPDATA"); base != "" {
		dir := filepath.Join(base, "Programs", "Jarvis")
		for _, exe := range []string{sidecarExeName, legacyExeName} {
			if v, err := update.BinaryVersion(filepath.Join(dir, exe)); err == nil {
				inst.Version, inst.InstallDir = v, dir
				return inst, nil
			}
		}
	}
	inst.PackageManager = sidecarPackageManager()
	return inst, nil
}

type copyDataStruct struct {
	dwData uintptr
	cbData uint32
	lpData uintptr
}

var (
	user32                  = windows.NewLazySystemDLL("user32.dll")
	procFindWindowW         = user32.NewProc("FindWindowW")
	procSendMessageTimeoutW = user32.NewProc("SendMessageTimeoutW")
)

const (
	smtoNormal      = 0x0000
	smtoAbortIfHung = 0x0002
	// quitSendTimeoutMS bounds the delivery attempt. A plain SendMessage to a
	// window whose thread is not pumping blocks FOREVER, which would strand
	// the installer before the timeout loop and taskkill fallback below ever
	// run — the exact case they exist for.
	quitSendTimeoutMS = 5000
)

// stopRunningSidecar asks the tray window to quit via the tagged WM_COPYDATA
// hook (sidecars ≥ the quit-hook release), polls for exit, then falls back to
// taskkill — consented implicitly in silent mode by the frozen contract, and
// pre-hook sidecars simply have no graceful path (WM_CLOSE would only strip
// the tray icon and leave a headless process holding the mic).
func stopRunningSidecar(inst installedSidecar, silent bool) error {
	hwnd := findTrayWindow()
	if hwnd == 0 {
		return nil // not running
	}
	logf("stopping running sidecar...")
	payload := []byte("quit\x00")
	cds := copyDataStruct{
		dwData: quitCopyDataMagic,
		cbData: uint32(len(payload)),
		lpData: uintptr(unsafe.Pointer(&payload[0])),
	}
	var result uintptr
	procSendMessageTimeoutW.Call(hwnd, trayWmCopyData, 0, uintptr(unsafe.Pointer(&cds)),
		smtoNormal|smtoAbortIfHung, quitSendTimeoutMS, uintptr(unsafe.Pointer(&result)))
	runtime.KeepAlive(payload) // lpData is a bare uintptr — keep the buffer live across the syscall
	runtime.KeepAlive(cds)

	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		if findTrayWindow() == 0 {
			// Window gone; give the process a moment to finish teardown and
			// release the exe file lock.
			time.Sleep(700 * time.Millisecond)
			return nil
		}
		time.Sleep(300 * time.Millisecond)
	}

	// Pre-quit-hook sidecars have no graceful path (WM_CLOSE would only strip
	// the tray icon and leave a headless process holding the mic), and a
	// wedged message pump won't answer the quit request either. taskkill has
	// no path filter, so this necessarily targets the image name — and NOT
	// `STATUS eq RUNNING`, which would exclude the "not responding" process
	// this fallback exists to kill.
	// Both names: an install from before the rename runs as jarvis.exe. One
	// of the two finds no process, which taskkill reports as an error, so
	// the verdict is whether the tray window is gone.
	logf("sidecar did not stop gracefully — terminating it")
	var failures []string
	for _, name := range []string{sidecarExeName, legacyExeName} {
		kill := exec.Command("taskkill", "/IM", name, "/F")
		hideSubprocessWindow(kill)
		if out, err := kill.CombinedOutput(); err != nil {
			failures = append(failures, fmt.Sprintf("%s: %v — %s", name, err, strings.TrimSpace(string(out))))
		}
	}
	time.Sleep(700 * time.Millisecond)
	if findTrayWindow() != 0 {
		if len(failures) > 0 {
			return fmt.Errorf("sidecar still running after taskkill (%s)", strings.Join(failures, "; "))
		}
		return fmt.Errorf("sidecar still running after taskkill")
	}
	return nil
}

func findTrayWindow() uintptr {
	cls, err := windows.UTF16PtrFromString(trayWindowClass)
	if err != nil {
		return 0
	}
	hwnd, _, _ := procFindWindowW.Call(uintptr(unsafe.Pointer(cls)), 0)
	return hwnd
}

// launchInstalled starts the installed sidecar. No --setup handoff on
// Windows: the sidecar's onboarding wizard would only re-ask the autostart
// question the installer already settled (there's no TCC equivalent here).
func launchInstalled(installDir, _ string, _ bool) error {
	return exec.Command(launchTarget(installDir)).Start()
}

// launchTarget is pillow.exe, or jarvis.exe when an install from before the
// rename is already current and so was not touched (it moves itself to
// pillow.exe once it runs).
func launchTarget(installDir string) string {
	exe := filepath.Join(installDir, sidecarExeName)
	if _, err := os.Stat(exe); err != nil {
		if legacy := filepath.Join(installDir, legacyExeName); fileExists(legacy) {
			return legacy
		}
	}
	return exe
}

func fileExists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

// applyAutostart registers/removes the installed exe as a login item — the
// same HKCU Run value the sidecar manages for itself.
func applyAutostart(installDir string, enabled bool) error {
	exe := ""
	if enabled {
		exe = filepath.Join(installDir, sidecarExeName)
	}
	return autostart.Set(exe, enabled)
}
