package codex

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/app"
	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/profiles"
)

func TestOfflineAccounts(t *testing.T) {
	for _, crash := range []bool{false, true} {
		t.Run(fmt.Sprintf("crash=%v", crash), func(t *testing.T) {
			gate := make(chan struct{})
			first, second := offlineWithGate(t, gate), offlineWithGate(t, gate)
			root := t.TempDir()
			t.Setenv("LOCALAPPDATA", root)
			t.Setenv("XDG_DATA_HOME", root)
			dir, err := profiles.DefaultRoot()
			if err != nil {
				t.Fatal(err)
			}
			if err = os.MkdirAll(dir, 0700); err != nil {
				t.Fatal(err)
			}
			var entries []params
			for i := 1; i <= 10; i++ {
				entries = append(entries, params{"id": fmt.Sprintf("11111111-1111-4111-8111-%012d", i), "owner": fmt.Sprint(i), "label": fmt.Sprint(i), "email": "", "chat": true, "workspace": "", "plan": ""})
			}
			data, err := json.Marshal(params{"profiles": entries})
			if err != nil {
				t.Fatal(err)
			}
			if err = os.WriteFile(filepath.Join(dir, "profiles.json"), data, 0600); err != nil {
				t.Fatal(err)
			}
			start := profiles.NewStartup()
			release, err := profiles.Start(start)
			if err != nil {
				t.Fatal(err)
			}
			defer release()
			events := make(chan app.Event, 100)
			accounts, shutdown := NewAccounts(start, nil, func(e app.Event) { events <- e })
			defer shutdown()
			list, err := accounts.List()
			if err != nil || len(list) != 10 {
				t.Fatal(list, err)
			}
			if err = accounts.Start("unknown", app.Request{}); err != ErrOwner {
				t.Fatal("неизвестный профиль", err)
			}
			var processes []*Client
			for i, f := range []*fixture{first, second} {
				owner := list[i].ID
				b := accounts.sessions[owner]
				if err = os.MkdirAll(filepath.Dir(b.cfg.Home), 0700); err != nil {
					t.Fatal(err)
				}
				if err = os.Rename(f.Home, b.cfg.Home); err != nil {
					t.Fatal(err)
				}
				b.cfg.Engine = f.Engine
				b.authorize = func(_ context.Context, _ *Client, want Identity) (Identity, error) { return want, nil }
				state, err := accounts.Connect(owner, 1, false)
				if err != nil || state.ProfileID != owner {
					t.Fatal("connect", err)
				}
				processes = append(processes, b.client)
			}
			for _, p := range list[:2] {
				if err = accounts.Start(p.ID, app.Request{ThreadID: 1, TaskID: "same", Text: p.Name}); err != nil {
					t.Fatal(err)
				}
			}
			deadline := time.After(35 * time.Second)
			seen := map[string]bool{}
			done := map[string]string{}
			for len(done) < 2 {
				select {
				case <-deadline:
					t.Fatal("timeout", seen, done)
				case e := <-events:
					if e.ProfileID != list[0].ID && e.ProfileID != list[1].ID {
						t.Fatal("profile", e)
					}
					if e.Kind == "delta" && !seen[e.ProfileID] {
						seen[e.ProfileID] = true
						if len(seen) == 2 {
							if crash {
								if err = processes[0].p.cmd.Process.Kill(); err != nil {
									t.Fatal(err)
								}
							}
							close(gate)
						}
					}
					if e.Kind == "completed" || e.Kind == "cancelled" || e.Kind == "failed" {
						if len(seen) != 2 {
							t.Fatal("ответы не пересекались", e.Kind, e.Error)
						}
						done[e.ProfileID] = e.Kind
					}
				}
			}
			if done[list[1].ID] != "completed" || !crash && done[list[0].ID] != "completed" || first.hits.Load() != 1 || second.hits.Load() != 1 {
				t.Fatal(done)
			}
			if !crash {
				for _, p := range list[:2] {
					accounts.sessions[p.ID].wg.Wait()
				}
				owner := list[0].ID
				b := accounts.sessions[owner]
				if err = start.SaveNotes([]string{"общая заметка"}); err != nil {
					t.Fatal(err)
				}
				if err = accounts.Preferences(owner, b.model, "", "recall"); err != nil {
					t.Fatal(err)
				}
				if len(b.additions()) != 2 || len(accounts.sessions[list[1].ID].additions()) != 1 {
					t.Fatal("обучение и заметки")
				}
				if err = start.SaveNotes(nil); err != nil {
					t.Fatal(err)
				}
				if len(b.additions()) != 1 || len(accounts.sessions[list[1].ID].additions()) != 0 {
					t.Fatal("удаление заметки")
				}
				if err = os.MkdirAll(b.profile.Project, 0700); err != nil {
					t.Fatal(err)
				}
				project, err := accounts.Mode(owner, 2, true)
				if err != nil || len(project.Messages) != 0 || len(b.additions()) != 0 {
					t.Fatal("проект", err)
				}
				folder, err := filepath.EvalSymlinks(t.TempDir())
				if err != nil {
					t.Fatal(err)
				}
				accounts.pick = func(string) (string, error) { return folder, nil }
				info, err := accounts.Project(owner, "choose")
				if err != nil || !info.Changed || info.Folder != folder {
					t.Fatal("папка проекта", info.Changed, err)
				}
				if _, err = accounts.Project(list[1].ID, "choose"); err != ErrRequest {
					t.Fatal("доступ из чата", err)
				}
				src := filepath.Join(t.TempDir(), "example")
				if err = os.Mkdir(src, 0700); err != nil {
					t.Fatal(err)
				}
				if err = os.WriteFile(filepath.Join(src, "SKILL.md"), []byte("---\nname: example\ndescription: Local example for tests\n---\nUse this for examples.\n"), 0600); err != nil {
					t.Fatal(err)
				}
				accounts.pick = func(string) (string, error) { return src, nil }
				info, err = accounts.Project(owner, "install")
				if err != nil || b.skills["example"] == "" {
					t.Fatal("установка навыка", err)
				}
				if _, err = accounts.Project(owner, "install"); err != errSkill {
					t.Fatal("повторная установка", err)
				}
				if err = accounts.Start(owner, app.Request{Skill: "example", ThreadID: 2, TaskID: "project", Text: "проект", Project: true}); err != nil {
					t.Fatal(err)
				}
				b.wg.Wait()
				completed := false
				for len(events) > 0 {
					e := <-events
					if e.Kind == "completed" && e.TaskID == "project" {
						completed = true
					}
				}
				if !completed {
					t.Fatal("задача проекта не завершилась")
				}
				if b.profile.Last == "" || b.profile.Last == b.profile.OtherLast {
					t.Fatal("история проекта")
				}
				chat, err := accounts.Mode(owner, 1, false)
				if err != nil || len(chat.Messages) != 2 || chat.Study != "recall" {
					t.Fatal("возврат в чат", err)
				}
				if err = accounts.Preferences(owner, b.model, "", "off"); err != nil || len(b.additions()) != 0 {
					t.Fatal("отключение обучения", err)
				}
			}
			saved, err := profiles.Chats(start)
			if err != nil || saved[0].Last == "" || saved[1].Last == "" || saved[0].Last == saved[1].Last {
				t.Fatal("потеря истории", err)
			}
		})
	}
}
