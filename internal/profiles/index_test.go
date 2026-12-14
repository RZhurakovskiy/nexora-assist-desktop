package profiles

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestReadOnly(t *testing.T) {
	root := interrupted(t)
	index, err := Read(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(index.Profiles) != 2 || index.Active != index.Profiles[1].ID || index.Dots != 1 || index.Notes != 1 || index.Profiles[1].Paths.Project != "/offline/project" {
		t.Fatal("projection")
	}
	for name, fixtureName := range map[string]string{"profiles.json": "current.json", "profiles.new": "broken.txt"} {
		data, err := os.ReadFile(filepath.Join(root, name))
		if err != nil || !bytes.Equal(data, fixture(t, fixtureName)) {
			t.Fatal(name)
		}
	}
	if _, err := Read(filepath.Join(root, "profiles.new")); err == nil {
		t.Fatal("unavailable")
	}
	for _, bad := range [][]byte{fixture(t, "missing.json"), fixture(t, "broken.txt"), []byte(`{"profiles":[],"profiles":[]}`), []byte(`{"profiles":[],"notes":null}`)} {
		if _, err := parse(root, bad); err == nil {
			t.Fatal("invalid index")
		}
	}
	for _, name := range []string{"legacy.json", "future.json"} {
		i, err := parse(root, fixture(t, name))
		if err != nil {
			t.Fatal(err)
		}
		raw, err := json.Marshal(i)
		if err != nil {
			t.Fatal(err)
		}
		again, err := parse(root, raw)
		if err != nil || !reflect.DeepEqual(i, again) {
			t.Fatal(name)
		}
		if name == "future.json" && (!bytes.Contains(raw, []byte("nested")) || !bytes.Contains(raw, []byte("extra"))) {
			t.Fatal("lost unknown field")
		}
	}
}
func TestRustRoundTrip(t *testing.T) {
	// Rust переключил второй профиль на первый и записал значения по умолчанию.
	a, err := parse("", fixture(t, "current.json"))
	if err != nil {
		t.Fatal(err)
	}
	b, err := parse("", fixture(t, "rust.json"))
	if err != nil {
		t.Fatal(err)
	}
	if b.Active != a.Profiles[0].ID {
		t.Fatal("active")
	}
	a.data["active"] = b.Active
	if !reflect.DeepEqual(a.data, b.data) {
		t.Fatal("different settings")
	}
}
