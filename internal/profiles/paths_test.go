package profiles

import (
	"path/filepath"
	"testing"
)

func TestRoots(t *testing.T) {
	base := t.TempDir()
	env := map[string]string{"LOCALAPPDATA": base, "HOME": base, "XDG_DATA_HOME": "relative"}
	get := func(key string) string { return env[key] }
	check := func(platform string, release bool, want string) {
		t.Helper()
		got, err := resolveRoot(platform, get, release)
		if err != nil || got != filepath.Join(base, want) {
			t.Fatal(got, err)
		}
	}
	check("windows", true, "nexora-code")
	check("linux", true, ".local/share/nexora-assist")
	env["XDG_DATA_HOME"] = base
	check("linux", true, "nexora-assist")
	check("linux", false, "nexora-assist-desktop-test")
	check("windows", false, "nexora-assist-desktop-test")
	p := paths(base, "p", "")
	if p.Dot(Personal) != filepath.Join(base, "conversations", "p", "dots", Personal) || p.Home != filepath.Join(base, "profiles", "p") || p.Project != filepath.Join(base, "projects", "p") || p.Browser == p.DotsBrowser {
		t.Fatal(p)
	}
	if paths(base, "p", "offline").Project != "offline" {
		t.Fatal("project")
	}
}
