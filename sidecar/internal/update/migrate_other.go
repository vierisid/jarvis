//go:build !windows

package update

// Only Windows has a legacy exe name (legacyEntry is "" elsewhere), so there
// is nothing outside the install directory to repoint.
var platformRegistrations exeRegistrations = noRegistrations{}

type noRegistrations struct{}

func (noRegistrations) RepointRun(string, string, string) error    { return nil }
func (noRegistrations) RepointOthers(string, string, string) error { return nil }
