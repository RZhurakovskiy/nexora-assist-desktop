package codex

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/profiles"
)

func TestDiscoverSiteFromCommand(t *testing.T) {
	base, desk := t.TempDir(), t.TempDir()
	write := func(dir, path string) {
		p := filepath.Join(dir, path)
		if err := os.MkdirAll(filepath.Dir(p), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte("<h1>Сайт</h1>\n"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write(desk, "Existing/index.html")
	w := watchProjects("task", base, desk)
	write(desk, "Unrelated/index.html")
	write(desk, "Mini Site/.env")
	site := filepath.Join(desk, "Mini Site")
	w.observe(Item{Type: "commandExecution", Command: "mkdir 'Mini Site'; ls Existing"})
	if len(w.scan(t.Context())) != 0 {
		t.Fatal("empty or unrelated folder detected")
	}
	write(desk, "Mini Site/index.html")
	write(desk, "Mini Site/node_modules/other/index.js")
	write(desk, "Mini Site/style.css")
	b := &Bridge{life: t.Context(), profile: profiles.ChatProfile{ProjectMode: true, Project: base, DefaultProject: base, Last: "conversation"}, client: &Client{}, reviewDir: base, task: "task", cancel: func() {}}
	b.persist = func(p profiles.ChatProfile) error {
		if p.Last != "conversation" {
			t.Fatal("lost thread")
		}
		return nil
	}
	api := &Accounts{sessions: map[string]*Bridge{"owner": b}}
	var selection ProjectSelection
	w.refresh(t.Context(), b, func(u Update) {
		if err := json.Unmarshal([]byte(u.Text), &selection); err != nil {
			t.Fatal(err)
		}
	})
	if selection.Folder != site || !selection.Pending || b.workdir() != base {
		t.Fatal(selection, b.workdir())
	}
	files, err := api.ProjectChanges("owner")
	if err != nil || len(files) != 2 || files[0].Path != "index.html" || !files[0].Local || files[0].Patch != "@@ -0,0 +1,1 @@\n+<h1>Сайт</h1>" {
		t.Fatal(files, err)
	}
	b.cancel = nil
	b.detected = w
	if _, err = b.attachProject(w, site); err != nil || b.workdir() != site {
		t.Fatal(b.workdir(), err)
	}
	if _, err = api.SelectDetectedProject("owner", "task", ""); err != nil || b.workdir() != base {
		t.Fatal(err)
	}
	if _, err = os.Stat(filepath.Join(site, "index.html")); err != nil {
		t.Fatal(err)
	}
	write(base, "second/src/app.js")
	w.observe(Item{Type: "fileChange", Changes: []struct{ Path, Diff string }{{Path: "second/src/app.js"}}})
	w.refresh(t.Context(), b, func(u Update) { json.Unmarshal([]byte(u.Text), &selection) })
	if !selection.Default || len(selection.Options) != 2 || b.reviewDir != base {
		t.Fatal(selection)
	}
	b.detected = w
	if _, err = api.SelectDetectedProject("owner", "task", filepath.Join(desk, "Unrelated")); err == nil {
		t.Fatal("accepted unknown directory")
	}
	if _, err = api.SelectDetectedProject("owner", "task", site); err != nil || b.workdir() != site {
		t.Fatal(err)
	}
}

func TestProjectFolderReplaced(t *testing.T) {
	base, desk := t.TempDir(), t.TempDir()
	w := watchProjects("task", base, desk)
	site := filepath.Join(desk, "Mini Site")
	create := func() {
		t.Helper()
		if err := os.Mkdir(site, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(site, "index.html"), []byte("mini"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	create()
	w.observe(Item{Type: "commandExecution", Command: "mkdir '" + site + "'"})
	w.last = w.scan(t.Context())
	if len(w.last) != 1 || w.last[0] != site {
		t.Fatal(w.last)
	}
	if err := os.Rename(site, filepath.Join(desk, "Saved")); err != nil {
		t.Fatal(err)
	}
	create()
	b := &Bridge{profile: profiles.ChatProfile{Project: base}}
	if _, err := b.attachProject(w, site); err != errFolder {
		t.Fatal("повторный выбор", err)
	}
	if len(w.scan(t.Context())) != 0 || b.profile.Project != base {
		t.Fatal("подключена другая папка с прежним именем")
	}
}

func TestCommandDiscoveryStream(t *testing.T) {
	base := t.TempDir()
	w := watchProjects("job", base)
	dir := filepath.Join(base, "mini-site")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("hello"), 0600); err != nil {
		t.Fatal(err)
	}
	c := &Client{events: make(chan notification, 2)}
	p, _ := json.Marshal(params{"threadId": "a", "turnId": "t", "item": Item{ID: "x", Type: "commandExecution", Command: "mkdir mini-site"}})
	c.events <- notification{"item/completed", p}
	done, _ := json.Marshal(params{"threadId": "a", "turn": Turn{ID: "t", Status: "completed"}})
	c.events <- notification{"turn/completed", done}
	var updates []Update
	err := c.stream(context.Background(), "a", "t", &Bridge{}, w, func(u Update) { updates = append(updates, u) })
	if err != nil || len(updates) == 0 || updates[0].Kind != "project" || w.selection().Folder != dir {
		t.Fatal(err, updates)
	}
}
