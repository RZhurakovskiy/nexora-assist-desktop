package profiles

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestSkipEmptyAccountAtStartup(t *testing.T) {
	root := t.TempDir()
	t.Setenv("LOCALAPPDATA", root)
	t.Setenv("XDG_DATA_HOME", root)
	dir, err := DefaultRoot()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	var entries []object
	for n := 1; n <= 5; n++ {
		entry := object{"id": fmt.Sprintf("11111111-1111-4111-8111-%012d", n),
			"email": "", "label": "", "workspace": "", "plan": "", "owner": ""}
		if n != 4 {
			entry["owner"] = fmt.Sprint(n)
		}
		entries = append(entries, entry)
	}
	for _, tc := range []struct{ count, active, want int }{{5, 5, 5}, {5, 4, 1}, {4, 4, 1}, {1, 4, 0}} {
		list := entries[:tc.count]
		if tc.want == 0 {
			list = entries[3:4]
		}
		data, err := json.Marshal(object{"profiles": list, "active": entries[tc.active-1]["id"]})
		if err != nil {
			t.Fatal(err)
		}
		put(t, dir, filename, data)
		start := NewStartup()
		closeSession, err := Start(start)
		if err != nil {
			t.Fatal(err)
		}
		items, err := Chats(start)
		closeSession()
		if err != nil || len(items) != max(1, tc.count-1) {
			t.Fatal(tc, items, err)
		}
		if tc.want == 0 {
			if start.Active() != "" {
				t.Fatal("пустая запись не должна запускать подключение")
			}
		} else if start.Active() != entries[tc.want-1]["id"] {
			t.Fatal(tc, start.Active())
		}
		for _, item := range items {
			if item.ID == entries[3]["id"] {
				t.Fatal("пустая запись попала в список")
			}
		}
		if tc.count == 5 && items[3].ID != entries[4]["id"] {
			t.Fatal("четвёртый аккаунт потерял идентификатор")
		}
		after, err := os.ReadFile(filepath.Join(dir, filename))
		if err != nil || !bytes.Equal(after, data) {
			t.Fatal("изменился исходный индекс", err)
		}
	}
}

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
