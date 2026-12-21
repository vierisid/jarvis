//go:build windows

package update

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/go-ole/go-ole"
	"github.com/go-ole/go-ole/oleutil"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// The real registrations against keys and a shortcut folder of the test's
// own (under HKCU\Software, removed afterwards), so a run never touches the
// app's real autostart, uninstall entry or shortcuts.
func TestWindowsRegistrationsRepointOnlyWhatNamesTheLegacyExe(t *testing.T) {
	root := fmt.Sprintf(`Software\JarvisSidecarMigrateTest-%d`, time.Now().UnixNano())
	t.Cleanup(func() { deleteTestTree(root) })
	dir := t.TempDir()
	from, to := filepath.Join(dir, LegacyWindowsExeName), filepath.Join(dir, WindowsExeName)
	other := `C:\Program Files\Other\other.exe`
	writeNamed(t, dir, LegacyWindowsExeName, "legacy")
	writeNamed(t, dir, WindowsExeName, "app")

	set := func(path, name, val string) {
		t.Helper()
		k, _, err := registry.CreateKey(registry.CURRENT_USER, path, registry.ALL_ACCESS)
		if err != nil {
			t.Fatal(err)
		}
		defer k.Close()
		if err := k.SetStringValue(name, val); err != nil {
			t.Fatal(err)
		}
	}
	get := func(path, name string) string {
		t.Helper()
		k, err := registry.OpenKey(registry.CURRENT_USER, path, registry.QUERY_VALUE)
		if err != nil {
			t.Fatalf("open %s: %v", path, err)
		}
		defer k.Close()
		v, _, err := k.GetStringValue(name)
		if err != nil {
			t.Fatalf("read %s\\%s: %v", path, name, err)
		}
		return v
	}
	r := windowsRegistrations{
		runKey:         root + `\Run`,
		runValue:       "JarvisSidecar",
		uninstallKey:   root + `\Uninstall\Jarvis`,
		aumidKey:       root + `\AppUserModelId\Jarvis.Sidecar`,
		protocolCmdKey: root + `\jarvis\shell\open\command`,
	}
	set(r.runKey, r.runValue, `"`+from+`"`)
	set(r.runKey, "SomethingElse", `"`+other+`"`)
	set(r.uninstallKey, "InstallLocation", dir)
	set(r.uninstallKey, "DisplayIcon", from+",0")
	set(r.aumidKey, "IconUri", from)
	set(r.protocolCmdKey, "", `"`+from+`" "%1"`)

	links := t.TempDir()
	makeShortcut(t, filepath.Join(links, "Jarvis.lnk"), from)
	makeShortcut(t, filepath.Join(links, "Other.lnk"), other)
	// Review M1: a .lnk that cannot be loaded (here not a shortcut at all)
	// is skipped, not an error that would block an update.
	if err := os.WriteFile(filepath.Join(links, "Broken.lnk"), []byte("not a shortcut"), 0644); err != nil {
		t.Fatal(err)
	}
	r.shortcutDirs = func() []shortcutRoot { return []shortcutRoot{{links, 0}, {filepath.Join(links, "missing"), 3}} }

	if err := errors.Join(r.RepointRun(dir, from, to), r.RepointOthers(dir, from, to)); err != nil {
		t.Fatal(err)
	}
	if got := get(r.runKey, r.runValue); got != `"`+to+`"` {
		t.Errorf("Run value = %s", got)
	}
	if got := get(r.runKey, "SomethingElse"); got != `"`+other+`"` {
		t.Errorf("another Run value was changed: %s", got)
	}
	if got := get(r.uninstallKey, "DisplayIcon"); got != to+",0" {
		t.Errorf("DisplayIcon = %s", got)
	}
	if got := get(r.aumidKey, "IconUri"); got != to {
		t.Errorf("IconUri = %s", got)
	}
	if got := get(r.protocolCmdKey, ""); got != `"`+to+`" "%1"` {
		t.Errorf("jarvis:// command = %s", got)
	}
	if got := shortcutTarget(t, filepath.Join(links, "Jarvis.lnk")); !samePathExe(got, to) {
		t.Errorf("Jarvis.lnk targets %s", got)
	}
	if got := shortcutTarget(t, filepath.Join(links, "Other.lnk")); !samePathExe(got, other) {
		t.Errorf("Other.lnk was retargeted to %s", got)
	}

	// Autostart turned off stays off.
	k, err := registry.OpenKey(registry.CURRENT_USER, r.runKey, registry.SET_VALUE)
	if err != nil {
		t.Fatal(err)
	}
	_ = k.DeleteValue(r.runValue)
	k.Close()
	if err := errors.Join(r.RepointRun(dir, from, to), r.RepointOthers(dir, from, to)); err != nil {
		t.Fatal(err)
	}
	k, err = registry.OpenKey(registry.CURRENT_USER, r.runKey, registry.QUERY_VALUE)
	if err != nil {
		t.Fatal(err)
	}
	defer k.Close()
	if _, _, err := k.GetStringValue(r.runValue); err != registry.ErrNotExist {
		t.Errorf("a removed Run value came back: %v", err)
	}
}

// Review m3: a Run value that names jarvis.exe in another form (other case,
// the folder's 8.3 short name, forward slashes) is still recognised: it is
// repointed, and until it is, the legacy exe counts as named.
func TestWindowsRunValueInAnotherFormIsRepointed(t *testing.T) {
	root := fmt.Sprintf(`Software\JarvisSidecarMigrateTest-%d`, time.Now().UnixNano())
	t.Cleanup(func() { deleteTestTree(root) })
	// A folder name long enough to have an 8.3 form where those are made.
	dir := filepath.Join(t.TempDir(), "Jarvis Programs Folder")
	writeNamed(t, dir, LegacyWindowsExeName, "legacy")
	writeNamed(t, dir, WindowsExeName, "app")
	from, to := filepath.Join(dir, LegacyWindowsExeName), filepath.Join(dir, WindowsExeName)

	written := strings.ToUpper(dir)
	if in, err := windows.UTF16PtrFromString(dir); err == nil {
		buf := make([]uint16, windows.MAX_LONG_PATH)
		if n, err := windows.GetShortPathName(in, &buf[0], uint32(len(buf))); err == nil && n > 0 && int(n) <= len(buf) {
			written = strings.ToUpper(windows.UTF16ToString(buf[:n]))
		}
	}
	if written == strings.ToUpper(dir) {
		t.Log("no 8.3 name on this volume; checking the other case and slashes only")
	}
	written = strings.ReplaceAll(written, `\`, "/") + "/Jarvis.EXE"

	r := windowsRegistrations{runKey: root + `\Run`, runValue: "JarvisSidecar", uninstallKey: root + `\Uninstall\Jarvis`}
	k, _, err := registry.CreateKey(registry.CURRENT_USER, r.runKey, registry.ALL_ACCESS)
	if err != nil {
		t.Fatal(err)
	}
	if err := k.SetStringValue(r.runValue, `"`+written+`"`); err != nil {
		t.Fatal(err)
	}
	k.Close()

	if !r.StillNames(dir, from) {
		t.Errorf("Run value %s not seen as naming %s", written, from)
	}
	if err := r.RepointRun(dir, from, to); err != nil {
		t.Fatal(err)
	}
	k, err = registry.OpenKey(registry.CURRENT_USER, r.runKey, registry.QUERY_VALUE)
	if err != nil {
		t.Fatal(err)
	}
	defer k.Close()
	if v, _, _ := k.GetStringValue(r.runValue); v != `"`+to+`"` {
		t.Errorf("Run value = %s, want %s", v, to)
	}
	if r.StillNames(dir, from) {
		t.Error("still named after the repoint")
	}
}

func deleteTestTree(path string) {
	k, err := registry.OpenKey(registry.CURRENT_USER, path, registry.ENUMERATE_SUB_KEYS)
	if err == nil {
		subs, _ := k.ReadSubKeyNames(-1)
		k.Close()
		for _, s := range subs {
			deleteTestTree(path + `\` + s)
		}
	}
	_ = registry.DeleteKey(registry.CURRENT_USER, path)
}

func withShell(t *testing.T, f func(ws *ole.IDispatch)) {
	t.Helper()
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err := ole.CoInitialize(0); err != nil {
		if oleErr, ok := err.(*ole.OleError); !ok || (oleErr.Code() != 0 && oleErr.Code() != 1) {
			t.Fatal(err)
		}
	}
	defer ole.CoUninitialize()
	unk, err := oleutil.CreateObject("WScript.Shell")
	if err != nil {
		t.Fatal(err)
	}
	defer unk.Release()
	ws, err := unk.QueryInterface(ole.IID_IDispatch)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Release()
	f(ws)
}

func makeShortcut(t *testing.T, lnk, target string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(lnk), 0755); err != nil {
		t.Fatal(err)
	}
	withShell(t, func(ws *ole.IDispatch) {
		res, err := oleutil.CallMethod(ws, "CreateShortcut", lnk)
		if err != nil {
			t.Fatal(err)
		}
		sc := res.ToIDispatch()
		defer sc.Release()
		if _, err := oleutil.PutProperty(sc, "TargetPath", target); err != nil {
			t.Fatal(err)
		}
		if _, err := oleutil.CallMethod(sc, "Save"); err != nil {
			t.Fatal(err)
		}
	})
}

func shortcutTarget(t *testing.T, lnk string) string {
	t.Helper()
	var target string
	withShell(t, func(ws *ole.IDispatch) {
		res, err := oleutil.CallMethod(ws, "CreateShortcut", lnk)
		if err != nil {
			t.Fatal(err)
		}
		sc := res.ToIDispatch()
		defer sc.Release()
		v, err := oleutil.GetProperty(sc, "TargetPath")
		if err != nil {
			t.Fatal(err)
		}
		target = v.ToString()
	})
	return target
}
