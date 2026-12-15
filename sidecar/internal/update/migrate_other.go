//go:build !windows

package update

// Only Windows has a legacy exe name (legacyEntry is "" elsewhere), so there
// is nothing outside the install directory to repoint.
var platformRegistrations exeRegistrations = noRegistrations{}

type noRegistrations struct{}

func (noRegistrations) RepointRun(string, string, string) error    { return nil }
func (noRegistrations) RepointOthers(string, string, string) error { return nil }
func (noRegistrations) StillNames(string, string) bool             { return false }

// longPath is Windows-only (8.3 short names); elsewhere a path is as written.
func longPath(p string) string { return p }
