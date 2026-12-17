package codex

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/profiles"
)

func TestProjectRoots(t *testing.T) {
	for _, tt := range []struct {
		name                  string
		before, created, want []string
	}{
		{
			name:    "NextSite with only dependencies on desktop",
			created: []string{"Desktop/NextSite/package.json", "Desktop/NextSite/package-lock.json", "Desktop/NextSite/node_modules/next/index.js", "profile/package.json", "profile/pages/index.js", "profile/pages/_app.js", "profile/pages/style.css", "profile/.next/server/index.js"},
			want:    []string{"profile"},
		},
		{
			name:    "NextSite complete on desktop",
			created: []string{"profile/pages/index.js", "profile/src/App.tsx", "profile/components/Button.tsx", "profile/public/index.html", "Desktop/NextSite/package.json", "Desktop/NextSite/pages/index.js"},
			want:    []string{"Desktop/NextSite"},
		},
		{
			name:    "static site on desktop and configuration without source",
			created: []string{"Desktop/NextSite/package.json", "Desktop/NextSite/next.config.js", "Desktop/NextSite/next-env.d.ts", "Desktop/App/index.html"},
			want:    []string{"Desktop/App"},
		},
		{
			name:    "existing project gets new modules",
			before:  []string{"profile/package.json"},
			created: []string{"profile/pages/index.js", "profile/components/Menu.tsx", "profile/src/main.ts", "profile/lib/colors.ts", "profile/build/main.js"},
		},
		{
			name:    "Go project in profile",
			created: []string{"profile/go.mod", "profile/cmd/server/main.go", "profile/internal/store/store.go"},
			want:    []string{"profile"},
		},
		{
			name:    "standalone child with its own manifest",
			before:  []string{"profile/package.json"},
			created: []string{"profile/src/package.json", "profile/src/index.ts", "profile/pages/index.js", "Desktop/Site/index.html"},
			want:    []string{"profile/src", "Desktop/Site"},
		},
		{
			name:    "two separate sites with identical manifests",
			created: []string{"profile/First/package.json", "profile/First/src/index.js", "Desktop/Second/package.json", "Desktop/Second/src/index.js"},
			want:    []string{"profile/First", "Desktop/Second"},
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			root := t.TempDir()
			abs := func(p string) string { return filepath.Join(root, p) }
			write := func(p string) {
				t.Helper()
				if err := os.MkdirAll(filepath.Dir(abs(p)), 0700); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(abs(p), []byte("{}"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			for _, p := range []string{"profile", "Desktop"} {
				if err := os.Mkdir(abs(p), 0700); err != nil {
					t.Fatal(err)
				}
			}
			for _, p := range tt.before {
				write(p)
			}
			w := watchProjects("task", abs("profile"), abs("Desktop"))
			for _, p := range tt.created {
				write(p)
				w.observe(Item{Type: "commandExecution", Command: "create '" + abs(p) + "'"})
				w.last = w.scan(t.Context())
				for _, candidate := range w.last {
					if !slices.ContainsFunc(tt.want, func(path string) bool { return candidate == abs(path) }) {
						t.Errorf("после %s лишняя папка %s", p, candidate)
					}
				}
			}
			var want []string
			for _, p := range tt.want {
				want = append(want, abs(p))
			}
			if !slices.Equal(w.last, want) {
				t.Fatalf("найдены %v, нужны %v", w.last, want)
			}
		})
	}
}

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
	b := &Bridge{life: t.Context(), profile: profiles.ChatProfile{ProjectMode: true, Project: base, DefaultProject: base, Last: "conversation"}, client: &Client{}, reviewDir: base, cancel: func() {}}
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

func TestProfileProjectReplaced(t *testing.T) {
	root := t.TempDir()
	base := filepath.Join(root, "profile")
	create := func() {
		t.Helper()
		if err := os.Mkdir(base, 0700); err != nil {
			t.Fatal(err)
		}
	}
	create()
	w := watchProjects("task", base)
	for _, file := range []string{"package.json", "index.js"} {
		if err := os.WriteFile(filepath.Join(base, file), []byte("{}"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	w.observe(Item{Type: "commandExecution", Command: "create package.json index.js"})
	w.last = w.scan(t.Context())
	if !w.selection().InProfile {
		t.Fatal(w.last)
	}
	if err := os.Rename(base, filepath.Join(root, "saved")); err != nil {
		t.Fatal(err)
	}
	create()
	b := &Bridge{profile: profiles.ChatProfile{Project: base}}
	if _, err := b.attachProject(w, base); err != errFolder {
		t.Fatal("Папка профиля подменена", err)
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
	err := c.stream(context.Background(), "a", "t", &activeTurn{owner: &Bridge{}}, w, func(u Update) { updates = append(updates, u) })
	if err != nil || len(updates) == 0 || updates[0].Kind != "project" || w.selection().Folder != dir {
		t.Fatal(err, updates)
	}
}
