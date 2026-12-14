package profiles

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestImport(t *testing.T) {
	for _, name := range []string{"legacy.json", "future.json", "current.json", "rust.json"} {
		t.Run(name, func(t *testing.T) {
			root := t.TempDir()
			original := fixture(t, name)
			put(t, root, filename, original)
			preview, err := Import(root, false)
			if err != nil {
				t.Fatal(err)
			}
			expectFile(t, root, filename, original)
			first, err := Import(root, true)
			if err != nil {
				t.Fatal(err)
			}
			if preview.Changed != first.Changed || first.Changed != (name != "rust.json") {
				t.Fatal(first)
			}
			if first.Changed {
				expectFile(t, root, first.Backup, original)
			}
			saved, err := os.ReadFile(filepath.Join(root, filename))
			if err != nil {
				t.Fatal(err)
			}
			second, err := Import(root, true)
			if err != nil || second.Changed || second.Backup != "" || first.Profiles != second.Profiles || first.Notes != second.Notes || first.Dots != second.Dots {
				t.Fatal(second, err)
			}
			expectFile(t, root, filename, saved)
			report, _ := json.Marshal(first)
			if bytes.Contains(report, []byte("пример")) || bytes.Contains(report, []byte("offline")) {
				t.Fatal("private data")
			}
			if name == "future.json" && !bytes.Contains(saved, []byte("nested")) {
				t.Fatal("unknown data")
			}
		})
	}
	root := interrupted(t)
	s, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Import(root, true); !errors.Is(err, ErrBusy) {
		t.Fatal(err)
	}
	s.Close()
	broken := fixture(t, "broken.txt")
	put(t, root, filename, broken)
	if _, err := Import(root, true); !errors.Is(err, ErrIndex) {
		t.Fatal(err)
	}
	expectFile(t, root, filename, broken)
}
