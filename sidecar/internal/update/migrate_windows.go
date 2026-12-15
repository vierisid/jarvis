//go:build windows

package update

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/go-ole/go-ole"
	"github.com/go-ole/go-ole/oleutil"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"

	"github.com/jarvis/sidecar/internal/autostart"
)

// platformRegistrations is every per-user place that stores the exe path:
//
//   - the autostart Run value (internal/autostart), set by the installer on a
//     first install and by the app's own setting;
//   - the uninstall entry's DisplayIcon (the installer's registerInstall;
//     UninstallString names uninstall.exe, not the app);
//   - the notification identity's IconUri and the jarvis:// handler, which
//     the app registers for itself at every start (notify_windows.go);
//   - shortcuts: the installer's Start Menu Jarvis.lnk, and any the user made
//     on the desktop, the taskbar or Quick Launch.
var platformRegistrations exeRegistrations = windowsRegistrations{
	runKey:         `Software\Microsoft\Windows\CurrentVersion\Run`,
	runValue:       autostart.ValueName,
	uninstallKey:   UninstallKeyPath,
	aumidKey:       `Software\Classes\AppUserModelId\Jarvis.Sidecar`,
	protocolCmdKey: `Software\Classes\jarvis\shell\open\command`,
	shortcutDirs:   userShortcutDirs,
}

type windowsRegistrations struct {
	runKey, runValue string
	uninstallKey     string
	aumidKey         string
	protocolCmdKey   string
	shortcutDirs     func() []shortcutRoot
}

// userShortcutDirs are the folders a shortcut to the app is found in: this
// user's Start Menu Programs with its subfolders down to
// startMenuShortcutDepth (owner, 15 Dec 2026: a shortcut the user moved into
// a folder of their own there is followed too), and the top level of the
// desktop, the taskbar's pins and Quick Launch. The all-users Start Menu is
// not ours to write, and scheduled tasks and other launchers are not
// repointed.
func userShortcutDirs() []shortcutRoot {
	var dirs []shortcutRoot
	if appdata := os.Getenv("APPDATA"); appdata != "" {
		dirs = append(dirs,
			shortcutRoot{filepath.Join(appdata, "Microsoft", "Windows", "Start Menu", "Programs"), startMenuShortcutDepth},
			shortcutRoot{filepath.Join(appdata, "Microsoft", "Internet Explorer", "Quick Launch"), 0},
			shortcutRoot{filepath.Join(appdata, "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "TaskBar"), 0},
		)
	}
	if desktop, err := windows.KnownFolderPath(windows.FOLDERID_Desktop, 0); err == nil && desktop != "" {
		dirs = append(dirs, shortcutRoot{desktop, 0})
	}
	return dirs
}

// RepointRun moves the autostart Run value (see repointRun).
func (r windowsRegistrations) RepointRun(_, from, to string) error {
	return r.repointRun(from, to)
}

// RepointOthers moves each other registration that names from to to. Every
// one is tried; the error joins those that failed, and the caller then keeps
// from in place.
func (r windowsRegistrations) RepointOthers(installDir, from, to string) error {
	var errs []error
	if err := r.repointUninstallIcon(installDir, from, to); err != nil {
		errs = append(errs, fmt.Errorf("uninstall entry: %w", err))
	}
	if err := repointValue(r.aumidKey, "IconUri", func(v string) (string, bool) {
		return to, samePathExe(v, from)
	}); err != nil {
		errs = append(errs, fmt.Errorf("notification icon: %w", err))
	}
	if err := repointValue(r.protocolCmdKey, "", func(v string) (string, bool) {
		return `"` + to + `" "%1"`, strings.HasSuffix(v, ` "%1"`) && samePathExe(strings.TrimSuffix(v, ` "%1"`), from)
	}); err != nil {
		errs = append(errs, fmt.Errorf("jarvis:// handler: %w", err))
	}
	if r.shortcutDirs != nil {
		if err := retargetShortcuts(r.shortcutDirs(), from, to); err != nil {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

// repointRun rewrites the Run value only when it is there and names from: a
// user who turned autostart off keeps it off.
func (r windowsRegistrations) repointRun(from, to string) error {
	return repointValue(r.runKey, r.runValue, func(v string) (string, bool) {
		return `"` + to + `"`, samePathExe(strings.Trim(strings.TrimSpace(v), `"`), from)
	})
}

// StillNames re-reads the Run value and the uninstall entry's DisplayIcon
// (review m3). Either one still naming the legacy exe, by the loose match,
// keeps it in place.
func (r windowsRegistrations) StillNames(installDir, from string) bool {
	read := func(path, name string) string {
		k, err := registry.OpenKey(registry.CURRENT_USER, path, registry.QUERY_VALUE)
		if err != nil {
			return ""
		}
		defer k.Close()
		v, _, _ := k.GetStringValue(name)
		return v
	}
	if namesLegacyLoosely(firstCommandPath(read(r.runKey, r.runValue)), installDir, from) {
		return true
	}
	icon := read(r.uninstallKey, "DisplayIcon")
	if i := strings.LastIndex(icon, ","); i > 0 {
		icon = icon[:i]
	}
	return namesLegacyLoosely(icon, installDir, from)
}

// firstCommandPath is the program of a command line: the first quoted part,
// or the whole value when it is not quoted.
func firstCommandPath(v string) string {
	v = strings.TrimSpace(v)
	if strings.HasPrefix(v, `"`) {
		if end := strings.Index(v[1:], `"`); end >= 0 {
			return v[1 : end+1]
		}
	}
	return v
}

// longPath turns 8.3 short names into long ones (C:\Users\JOHNSM~1 is
// C:\Users\John Smith), or returns p as it is when it cannot.
func longPath(p string) string {
	in, err := windows.UTF16PtrFromString(p)
	if err != nil {
		return p
	}
	buf := make([]uint16, windows.MAX_LONG_PATH)
	n, err := windows.GetLongPathName(in, &buf[0], uint32(len(buf)))
	if err != nil || n == 0 || int(n) > len(buf) {
		return p
	}
	return windows.UTF16ToString(buf[:n])
}

// repointUninstallIcon rewrites DisplayIcon of the uninstall entry that
// belongs to installDir ("<exe>,0").
func (r windowsRegistrations) repointUninstallIcon(installDir, from, to string) error {
	k, err := registry.OpenKey(registry.CURRENT_USER, r.uninstallKey, registry.QUERY_VALUE|registry.SET_VALUE)
	if err != nil {
		return nil // no uninstall entry: not installed by the installer
	}
	defer k.Close()
	if loc, _, err := k.GetStringValue("InstallLocation"); err != nil || !samePath(loc, installDir) {
		return nil
	}
	icon, _, err := k.GetStringValue("DisplayIcon")
	if err != nil {
		return nil
	}
	path, suffix := icon, ""
	if i := strings.LastIndex(icon, ","); i > 0 {
		path, suffix = icon[:i], icon[i:]
	}
	if !samePathExe(strings.Trim(path, `"`), from) {
		return nil
	}
	return k.SetStringValue("DisplayIcon", to+suffix)
}

// repointValue rewrites one HKCU string value when rewrite says it names the
// old exe. An absent key or value is left absent.
func repointValue(path, name string, rewrite func(string) (string, bool)) error {
	k, err := registry.OpenKey(registry.CURRENT_USER, path, registry.QUERY_VALUE|registry.SET_VALUE)
	if err != nil {
		if errors.Is(err, registry.ErrNotExist) {
			return nil
		}
		return err
	}
	defer k.Close()
	v, _, err := k.GetStringValue(name)
	if err != nil {
		if errors.Is(err, registry.ErrNotExist) {
			return nil
		}
		return err
	}
	nv, ok := rewrite(v)
	if !ok || nv == v {
		return nil
	}
	return k.SetStringValue(name, nv)
}

// retargetShortcuts points every .lnk in dirs whose target is from at to,
// and its icon too when that was from. Shortcuts to anything else are not
// written.
func retargetShortcuts(dirs []shortcutRoot, from, to string) error {
	links := findShortcuts(dirs)
	if len(links) == 0 {
		return nil
	}
	// COM apartments are per OS thread (see installer/shortcut_windows.go).
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err := ole.CoInitialize(0); err != nil {
		if oleErr, ok := err.(*ole.OleError); !ok || (oleErr.Code() != 0 && oleErr.Code() != 1) {
			return fmt.Errorf("shortcuts: %w", err)
		}
	}
	defer ole.CoUninitialize()
	unk, err := oleutil.CreateObject("WScript.Shell")
	if err != nil {
		return fmt.Errorf("shortcuts: %w", err)
	}
	defer unk.Release()
	ws, err := unk.QueryInterface(ole.IID_IDispatch)
	if err != nil {
		return fmt.Errorf("shortcuts: %w", err)
	}
	defer ws.Release()

	var errs []error
	for _, lnk := range links {
		if err := retargetShortcut(ws, lnk, from, to); err != nil {
			errs = append(errs, fmt.Errorf("shortcut %s: %w", lnk, err))
		}
	}
	return errors.Join(errs...)
}

// retargetShortcut rewrites one shortcut that targets from. A shortcut that
// cannot be loaded or read (corrupt, locked, a cloud placeholder offline) is
// someone else's problem: it is skipped, never an error, since most such
// files have nothing to do with the app. Only a failed write of one that does
// target from is reported.
func retargetShortcut(ws *ole.IDispatch, lnk, from, to string) error {
	res, err := oleutil.CallMethod(ws, "CreateShortcut", lnk)
	if err != nil {
		Logf("skipping shortcut %s, which cannot be loaded: %v", lnk, err)
		return nil
	}
	sc := res.ToIDispatch()
	defer sc.Release()
	target, err := oleutil.GetProperty(sc, "TargetPath")
	if err != nil {
		Logf("skipping shortcut %s, whose target cannot be read: %v", lnk, err)
		return nil
	}
	if !samePathExe(target.ToString(), from) {
		return nil
	}
	if _, err := oleutil.PutProperty(sc, "TargetPath", to); err != nil {
		return err
	}
	if icon, err := oleutil.GetProperty(sc, "IconLocation"); err == nil {
		loc, suffix := icon.ToString(), ""
		if i := strings.LastIndex(loc, ","); i > 0 {
			loc, suffix = loc[:i], loc[i:]
		}
		if samePathExe(loc, from) {
			if _, err := oleutil.PutProperty(sc, "IconLocation", to+suffix); err != nil {
				return err
			}
		}
	}
	_, err = oleutil.CallMethod(sc, "Save")
	return err
}
