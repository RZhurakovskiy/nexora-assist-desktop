package codex

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/app"
	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/profiles"
)

func TestDocumentCards(t *testing.T) {
	chat, desk := t.TempDir(), t.TempDir()
	write := func(dir, name, data string) string {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	write(desk, "old.md", "existing")
	w := watchDocuments(chat, desk)
	w.observe(Item{Type: "fileChange", Status: "declined", Changes: []struct{ Path, Diff string }{{filepath.Join(desk, "old.md"), ""}}})
	name := "Rust Junior.md"
	path := write(desk, name, "# Урок\n- [x] Cargo")
	write(desk, "other.md", "unrelated")
	write(desk, "program.exe", "unsafe")
	if err := os.Mkdir(filepath.Join(chat, "notes"), 0700); err != nil {
		t.Fatal(err)
	}
	txt := write(chat, "notes/notes.txt", "hello")
	w.observe(Item{Type: "commandExecution", Command: "echo ... > 'Rust Junior.md'; cat old.md; echo bad > program.exe"})
	w.observe(Item{Type: "fileChange", Changes: []struct{ Path, Diff string }{{"notes/notes.txt", ""}, {filepath.Join(t.TempDir(), "outside.md"), ""}}})
	b := &Bridge{}
	api := &Accounts{sessions: map[string]*Bridge{"p": b, "q": {}}}
	docs := map[string]Document{}
	w.publish(b, func(u Update) {
		var doc Document
		if u.Kind != "document" || json.Unmarshal([]byte(u.Text), &doc) != nil {
			t.Fatal(u)
		}
		docs[doc.Path] = doc
	})
	if len(docs) != 2 || docs[path].Name != name || docs[txt].Name != "notes.txt" {
		t.Fatal(docs)
	}
	id := docs[path].ID
	if text, err := api.ReadDocument("p", id); err != nil || text != "# Урок\n- [x] Cargo" {
		t.Fatal(text, err)
	}
	if _, err := api.ReadDocument("q", id); err == nil {
		t.Fatal("cross profile access")
	}
	if _, err := api.ReadDocument("p", path); err == nil {
		t.Fatal("raw path access")
	}
	if err := os.Rename(path, path+".old"); err != nil {
		t.Fatal(err)
	}
	write(desk, name, "replacement")
	if _, err := api.ReadDocument("p", id); err == nil {
		t.Fatal("file replaced")
	}
}
func TestPickDocument(t *testing.T) {
	dir := t.TempDir()
	path := ""
	api := &Accounts{sessions: map[string]*Bridge{"p": {}}, pick: func(action string) (string, error) {
		if action != "document" {
			t.Fatal(action)
		}
		return path, nil
	}}
	if doc, err := api.PickDocument("p"); doc != nil || err != nil {
		t.Fatal(doc, err)
	}
	path = filepath.Join(dir, "bad.html")
	if _, err := api.PickDocument("p"); err == nil {
		t.Fatal("html accepted")
	}
	path = filepath.Join(dir, "readme.MD")
	for text, want := range map[string]error{"\uFEFF# Тест": nil, "a\x00b": errDocumentType, "\xff": errDocumentType, strings.Repeat("x", maxDocumentBytes+1): errDocumentSize} {
		if err := os.WriteFile(path, []byte(text), 0600); err != nil {
			t.Fatal(err)
		}
		doc, err := api.PickDocument("p")
		if err != nil {
			t.Fatal(err)
		}
		got, err := api.ReadDocument("p", doc.ID)
		if err != want || err == nil && got != "# Тест" {
			t.Fatal("document", err)
		}
	}
	if link := filepath.Join(dir, "link.md"); os.Symlink(path, link) == nil {
		path = link
		if _, err := api.PickDocument("p"); err == nil {
			t.Fatal("symlink accepted")
		}
	}
}

func TestOfflineChatDocument(t *testing.T) {
	f := offlineWithTool(t, nil, func(*http.Request) params {
		return params{"type": "function_call", "name": "exec_command", "id": "fc_test", "call_id": "call_test", "arguments": `{"cmd":"echo '# Rust' > lesson.md","login":false}`}
	})
	c, err := Dial(t.Context(), f.Config)
	if err != nil {
		t.Fatal(err)
	}
	var events []app.Event
	b, stop := NewBridge(nil, nil, func(e app.Event) { events = append(events, e) })
	defer stop()
	b.cfg, b.client, b.model = f.Config, c, "test"
	b.profile = profiles.ChatProfile{ID: "p"}
	b.authorize = func(context.Context, *Client, Identity) (Identity, error) { return Identity{Owner: "p"}, nil }
	b.persist = func(profiles.ChatProfile) error { return nil }
	desk := t.TempDir()
	b.desktop = func() string { return desk }
	if err = b.Start(app.Request{TaskID: "doc", ThreadID: 1, Text: "write Markdown"}); err != nil {
		t.Fatal(err)
	}
	b.wg.Wait()
	var doc Document
	for _, e := range events {
		if e.Kind == "document" {
			if err = json.Unmarshal([]byte(e.Text), &doc); err != nil {
				t.Fatal(err)
			}
		}
	}
	if doc.Name != "lesson.md" || events[len(events)-1].Kind != "completed" {
		t.Fatal(events)
	}
	api := &Accounts{sessions: map[string]*Bridge{"p": b}}
	if text, err := api.ReadDocument("p", doc.ID); err != nil || !strings.Contains(text, "# Rust") {
		t.Fatal(text, err)
	}
}
