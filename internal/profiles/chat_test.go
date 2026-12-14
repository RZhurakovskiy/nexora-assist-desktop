package profiles

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func TestChatProfile(t *testing.T) {
	for _, existing := range []bool{false, true} {
		root := t.TempDir()
		if existing {
			put(t, root, filename, fixture(t, "future.json"))
		}
		s, err := Open(root)
		if err != nil {
			t.Fatal(err)
		}
		p, err := chatProfile(s)
		if err != nil {
			t.Fatal(err)
		}
		p.Owner = "test"
		if err = p.Save(); err != nil {
			t.Fatal(err)
		}
		p.Last = "chat-1"
		if err = p.Save(); err != nil {
			t.Fatal(err)
		}
		s.Close()
		s, err = Open(root)
		if err != nil {
			t.Fatal(err)
		}
		again, err := chatProfile(s)
		if err != nil || again.Last != p.Last || again.Owner != p.Owner || again.ID != p.ID {
			t.Fatal("lost profile")
		}
		s.Close()
		data, _ := os.ReadFile(filepath.Join(root, filename))
		if existing && !bytes.Contains(data, []byte("nested")) {
			t.Fatal("unknown fields")
		}
	}
}
