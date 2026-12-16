package main

// OS permission status over RPC, so the dashboard's onboarding wizard can show
// the REAL state of this machine instead of four buttons that do nothing.
//
// The wizard screen it feeds used to be static: every row called
// window.open("x-apple.systempreferences:...") and every one of those was
// dropped on the floor, because a panel routes window.open to the host and the
// host allowlists http(s) only (isExternallyOpenable, panels_extnav.go). The
// page could not read a status either, so a granted permission and a denied one
// looked identical. Opening the pane from HERE works for the same reason the
// native --setup wizard's buttons work: it is an `open` from the sidecar
// process, not a URL from a web page.
//
// The checks and requests themselves are NOT new - this is the same
// setup_permissions_{darwin,other}.go that the native `--setup` wizard drives,
// exposed a second way. One source of truth, so the two screens can never
// disagree about what is granted.

import (
	"fmt"
	"os/exec"
	"sync"
	"time"
)

// How a permission is obtained, which is the difference the UI has to render:
// a "prompt" row can be granted without leaving the app, a "pane" row can only
// be granted by the user flipping a toggle in System Settings.
const (
	grantPrompt = "prompt" // the OS shows a dialog; requesting is enough
	grantPane   = "pane"   // no dialog exists; the user must visit the pane
	grantNone   = "none"   // nothing to do on this platform
)

// permissionRow is one row of the report. Deliberately just facts: which
// permission, where it stands, and how it can be obtained. What it is CALLED,
// whether it is required, and how it is explained are the dashboard's business.
type permissionRow struct {
	Name   string `json:"name"`
	Status string `json:"status"` // granted | denied | undetermined | na
	Grant  string `json:"grant"`  // prompt | pane | none
	// Per app, for a permission that is given app by app (automation: one
	// answer per browser). Absent for the others. The brain reads the three
	// keys above and passes over this one.
	Apps []permissionApp `json:"apps,omitempty"`
}

// permissionApp is one app's answer for a permission given app by app.
type permissionApp struct {
	Name   string `json:"name"`
	Status string `json:"status"` // granted | denied | undetermined | not_running | unknown
}

// automationNoBrowser: the browsers are known and none is running, so none
// can be asked yet.
func automationNoBrowser(apps []permissionApp) bool {
	if len(apps) == 0 {
		return false
	}
	for _, app := range apps {
		if app.Status != "not_running" {
			return false
		}
	}
	return true
}

// automationNeedsPane: some browser was refused and none that is open is
// waiting to be asked, so the only thing left to offer is the switch in
// System Settings.
func automationNeedsPane(apps []permissionApp) bool {
	refused := false
	for _, app := range apps {
		switch app.Status {
		case "undetermined":
			return false
		case "denied":
			refused = true
		}
	}
	return refused
}

// automationToAsk is the browsers that are open, not answered, and not yet
// in asked: for asking by default, once each. The caller marks them asked
// only once a round of questions really started (setupAskAutomation).
func automationToAsk(apps []permissionApp, asked map[string]bool) []string {
	var fresh []string
	for _, app := range apps {
		if app.Status != "undetermined" || asked[app.Name] {
			continue
		}
		fresh = append(fresh, app.Name)
	}
	return fresh
}

// automationRowStatus is the automation row's one status, from the browsers'
// own: a browser that is not running cannot be asked and counts for nothing.
// One refusal is the row's answer (it is the one the person must act on);
// all running browsers allowing it is granted; anything else is undetermined.
func automationRowStatus(apps []permissionApp) string {
	running, granted := 0, 0
	for _, app := range apps {
		switch app.Status {
		case "not_running":
			continue
		case "denied":
			return "denied"
		case "granted":
			granted++
		}
		running++
	}
	if running > 0 && granted == running {
		return "granted"
	}
	return "undetermined"
}

// permissionsReport is the payload of system.permissions.
type permissionsReport struct {
	Platform string `json:"platform"`
	// Bundled is false when macOS TCC has no app identity to attach a grant to
	// (a bare binary rather than Jarvis.app). Grants then bind to whatever
	// launched us - the terminal - so the rows describe someone else's
	// permissions and the dashboard must say so rather than show them.
	// Always true off macOS, where there is no bundle to be missing.
	Bundled     bool            `json:"bundled"`
	Permissions []permissionRow `json:"permissions"`
}

// permissionNames is the full row set, in the order the report lists them.
// Every platform answers for all of them; the ones that mean nothing there
// come back "na" and the dashboard drops them. automation is macOS's
// permission to send Apple events to an app, asked of each supported browser
// so the notch can read which page it is on (notch_where_darwin.go); the
// dashboard does not show it yet, and passes over a name it does not know.
var permissionNames = []string{"notifications", "microphone", "screen", "accessibility", "automation"}

var permissionNameSet = func() map[string]struct{} {
	m := make(map[string]struct{}, len(permissionNames))
	for _, n := range permissionNames {
		m[n] = struct{}{}
	}
	return m
}()

// readPermissionStatuses is the status reader, indirected so tests can stand in
// a fake for it. The real one is a C call into TCC and answers only on a Mac,
// which would otherwise leave the coalescing and freshness rules below
// untestable on any dev box.
var readPermissionStatuses = setupPermissionStatuses

// readAutomationStatus is the automation row's reader, indirected for the
// same reason.
var readAutomationStatus = setupAutomationStatus

// The automation row is read through a cache with a deadline, outside the
// sample lock. It asks macOS once per supported browser that is running,
// and that question goes to the browser: a browser that hangs or is still
// starting could hold it. It changes only when the person answers macOS's
// window, so a few seconds old is fine, and a read that is late gives the
// last answer instead of holding up the report and every poller behind it.
const (
	automationReadTTL      = 5 * time.Second
	automationReadDeadline = time.Second
)

type automationReadCache struct {
	mu      sync.Mutex
	have    bool
	at      time.Time
	status  string
	apps    []permissionApp
	reading chan struct{} // closed when the read in flight ends; nil with none
}

var automationReads automationReadCache

// get is the automation row, read afresh when the last read is older than
// automationReadTTL, waiting at most automationReadDeadline for that read.
func (c *automationReadCache) get(now time.Time) (string, []permissionApp) {
	c.mu.Lock()
	if c.have && now.Sub(c.at) < automationReadTTL {
		status, apps := c.status, c.apps
		c.mu.Unlock()
		return status, apps
	}
	reading := c.reading
	if reading == nil {
		reading = make(chan struct{})
		c.reading = reading
		read := readAutomationStatus
		go func() {
			status, apps := read()
			c.mu.Lock()
			c.have, c.at, c.status, c.apps = true, time.Now(), status, apps
			c.reading = nil
			c.mu.Unlock()
			close(reading)
		}()
	}
	c.mu.Unlock()
	select {
	case <-reading:
	case <-time.After(automationReadDeadline):
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.have {
		// Nothing read yet, and the first read is late.
		return "undetermined", nil
	}
	return c.status, c.apps
}

// forget makes the next get read afresh: after asking, the answer may change.
func (c *automationReadCache) forget() {
	c.mu.Lock()
	c.have = false
	c.mu.Unlock()
}

// Sampling the four statuses is not free - the macOS notification-settings read
// waits on a callback (up to 2s) - and the dashboard polls this while the
// screen is open. Handlers run concurrently (one goroutine per RPC in
// client.go), so without this a slow read under a 1.5s poll would pile up
// overlapping samples of the same thing. Holding the lock ACROSS the read is
// the point: concurrent pollers queue behind one in-flight sample and then take
// its answer, so the depth is one no matter how many ask.
var (
	permSampleMu   sync.Mutex
	permSampleAt   time.Time
	permSampleRows []permissionRow
)

const permSampleTTL = 700 * time.Millisecond

// samplePermissionRows returns the four statuses, re-reading them only when the
// cached sample is older than freshSince.
//
// Freshness is a DEADLINE, not a boolean, because "force" answers the wrong
// question after a request. A caller that has just asked the OS for something
// needs a sample taken after the ask; any sample taken after that moment will
// do, including one another goroutine is already producing. With a boolean, a
// request arriving behind a stalled 2s poll would wait out that poll and then
// insist on its own second 2s read, hanging the button for four seconds to
// learn what the sample it just discarded already knew.
func samplePermissionRows(freshSince time.Time) []permissionRow {
	// Outside the lock, with its own cache and deadline (automationReads).
	automation, apps := automationReads.get(time.Now())

	permSampleMu.Lock()
	defer permSampleMu.Unlock()

	if permSampleRows != nil && permSampleAt.After(freshSince) {
		return append([]permissionRow(nil), permSampleRows...)
	}

	notif, mic, screen, ax := readPermissionStatuses()
	byName := map[string]string{
		"notifications": notif,
		"microphone":    mic,
		"screen":        screen,
		"accessibility": ax,
		"automation":    automation,
	}

	rows := make([]permissionRow, 0, len(permissionNames))
	for _, name := range permissionNames {
		row := permissionRow{
			Name:   name,
			Status: byName[name],
			Grant:  setupPermissionGrant(name),
		}
		if name == "automation" && len(apps) > 0 {
			row.Apps = append([]permissionApp(nil), apps...)
		}
		rows = append(rows, row)
	}

	permSampleAt = time.Now()
	permSampleRows = rows
	return append([]permissionRow(nil), rows...)
}

// pollFreshness is the deadline an ordinary status read asks for: anything
// sampled within the TTL.
func pollFreshness() time.Time { return time.Now().Add(-permSampleTTL) }

// buildPermissionsReport assembles the full report.
func buildPermissionsReport(freshSince time.Time) permissionsReport {
	return permissionsReport{
		Platform:    setupPlatform,
		Bundled:     setupProcessBundled(),
		Permissions: samplePermissionRows(freshSince),
	}
}

// knownPermission guards the request handler's name parameter. The name selects
// a TCC prompt and a System Settings deep link, so it is checked against the
// fixed set rather than passed through - a params map arrives from the brain,
// and nothing that reaches an `open` should be taken on trust.
func knownPermission(name string) bool {
	_, ok := permissionNameSet[name]
	return ok
}

// paneLauncherWait bounds how long we watch a System Settings launcher before
// assuming it is fronting a window rather than failing.
const paneLauncherWait = 1500 * time.Millisecond

// startPaneLauncher runs a launcher (`open`, `rundll32`) and reports whether it
// took the URL.
//
// Two things the bare .Start() this replaces could not do. It REAPS the child:
// the native wizard re-execs moments after opening a pane so a zombie there was
// invisible, but this handler lives in a process that runs for weeks and every
// click would leave one behind. And it OBSERVES the exit: a launcher that fails
// after fork - no `open` on a broken install, a scheme nothing handles - exits
// nonzero within milliseconds, and reporting that as a window the user should
// go and look at is the exact failure this whole change exists to remove.
//
// Same shape as openInDefaultBrowser: a launcher normally hands off and exits
// at once, so a process still alive at the deadline is a success, and the
// goroutine keeps waiting to reap it on every path.
func startPaneLauncher(cmd *exec.Cmd) error {
	if err := cmd.Start(); err != nil {
		return err
	}
	exited := make(chan error, 1)
	go func() { exited <- cmd.Wait() }()
	select {
	case err := <-exited:
		return err
	case <-time.After(paneLauncherWait):
		return nil // still running: assume it is fronting System Settings
	}
}

// handleSystemPermissions reports what this machine has granted.
func handleSystemPermissions(_ map[string]any) (*RPCResult, error) {
	return &RPCResult{Result: buildPermissionsReport(pollFreshness())}, nil
}

// handleSystemRequestPermission asks for one permission and reports where it
// landed.
//
// Both halves run for a "pane" permission, in this order: the request first
// (which is what makes Jarvis APPEAR in the pane's list - an app absent from
// that list cannot be toggled on, so opening the pane first shows the user an
// empty list and no way forward), then the pane itself. For a "prompt"
// permission the OS dialog is the whole interaction and no pane is opened.
//
// The status returned is sampled immediately afterwards and is usually
// UNCHANGED: every macOS request is asynchronous, and a pane grant needs the
// user to go and flip a toggle. It is the dashboard's poll that observes the
// grant, not this return value - which reports the request was made, and for a
// pane row whether the pane opened.
func handleSystemRequestPermission(params map[string]any) (*RPCResult, error) {
	name, _ := params["name"].(string)
	if name == "" {
		return nil, fmt.Errorf("missing required parameter: name")
	}
	if !knownPermission(name) {
		return nil, fmt.Errorf("unknown permission %q", name)
	}

	// Refuse to ask on behalf of an app we are not. Without a bundle identity
	// the grant lands on whatever launched the sidecar: requesting "screen"
	// from a bare binary run in a terminal registers TERMINAL in the Screen
	// Recording list and then invites the user to switch it on. Reporting that
	// as a permission granted to Jarvis would be wrong twice over, so the
	// report's `bundled: false` is a refusal here and a warning on screen,
	// not a row to click.
	if !setupProcessBundled() {
		return nil, fmt.Errorf("not running as an app bundle: a grant would attach to the launching app, not to Jarvis")
	}

	mode := setupPermissionGrant(name)
	// A browser that was refused is never asked again by macOS: the only
	// way left is its switch in System Settings, so that list is opened. But
	// only once no open browser is still waiting to be asked: those are
	// asked first.
	if name == "automation" && mode == grantPrompt {
		if _, apps := automationReads.get(time.Now()); automationNeedsPane(apps) {
			mode = grantPane
		}
	}
	if mode == grantNone {
		return nil, fmt.Errorf("permission %q cannot be requested on %s", name, setupPlatform)
	}

	// Stamped BEFORE the request so the sample below cannot be one taken
	// before the OS was asked. See samplePermissionRows on why this is a
	// deadline rather than a "force" flag.
	askedAt := time.Now()
	setupRequestPermission(name)
	if name == "automation" {
		automationReads.forget()
	}

	paneOpened := false
	var paneErr string
	if mode == grantPane {
		if err := setupOpenPane(name); err != nil {
			// Not fatal: the request above may still have registered Jarvis in
			// the pane, and the user can open System Settings themselves. Report
			// it so the dashboard can say that instead of silently pretending a
			// window appeared - the exact failure this whole change is about.
			paneErr = err.Error()
		} else {
			paneOpened = true
		}
	}

	result := map[string]any{
		"name":        name,
		"grant":       mode,
		"pane_opened": paneOpened,
		"permissions": samplePermissionRows(askedAt),
	}
	if paneErr != "" {
		result["pane_error"] = paneErr
	}
	return &RPCResult{Result: result}, nil
}
