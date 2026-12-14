package profiles

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func fixture(t *testing.T, name string) []byte {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("testdata", name))
	if err != nil {
		t.Fatal(err)
	}
	return data
}
func put(t *testing.T, root, name string, data []byte) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(root, name), data, 0600); err != nil {
		t.Fatal(err)
	}
}
func interrupted(t *testing.T) string {
	root := t.TempDir()
	put(t, root, "profiles.json", fixture(t, "current.json"))
	put(t, root, "profiles.new", fixture(t, "broken.txt"))
	return root
}
func TestFixtures(t *testing.T) {
	for _, name := range []string{"legacy.json", "current.json", "future.json", "missing.json", "broken.txt"} {
		if json.Valid(fixture(t, name)) == (name == "broken.txt") {
			t.Fatal(name)
		}
	}
	root := interrupted(t)
	// Файл вместо папки воспроизводит недоступный путь даже под root.
	if _, err := os.ReadDir(filepath.Join(root, "profiles.new")); err == nil {
		t.Fatal("expected unavailable directory")
	}
}
