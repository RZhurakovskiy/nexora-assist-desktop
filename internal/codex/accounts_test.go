package codex

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/profiles"
)

func TestAddProfile(t *testing.T) {
	root := t.TempDir()
	t.Setenv("LOCALAPPDATA", root)
	t.Setenv("XDG_DATA_HOME", root)
	open := func() (*profiles.Startup, func()) {
		start := profiles.NewStartup()
		release, err := profiles.Start(start)
		if err != nil {
			t.Fatal(err)
		}
		return start, release
	}
	start, release := open()
	release = sync.OnceFunc(release)
	defer release()
	first, err := profiles.Chat(start)
	if err != nil {
		t.Fatal(err)
	}
	first.Owner, first.Email = "first", "first@example.org"
	if err := first.Save(); err != nil {
		t.Fatal(err)
	}
	a, shutdown := NewAccounts(start, nil, nil)
	shutdown = sync.OnceFunc(shutdown)
	defer shutdown()
	if _, err := a.List(); err != nil {
		t.Fatal(err)
	}
	original := a.sessions[first.ID]
	add := func(owner string) (State, error) {
		f := offline(t)
		p, err := profiles.NewChatProfile(start)
		if err != nil || p.Home == first.Home || p.Directory == first.Directory {
			t.Fatal("папки профиля", err)
		}
		b, stop := NewBridge(start, nil, nil)
		b.profile, b.cfg = p, f.Config
		b.authorize = func(context.Context, *Client, Identity) (Identity, error) {
			if owner == "" {
				a.CancelAddProfile()
				return Identity{}, context.Canceled
			}
			return Identity{Owner: owner, Email: owner + "@example.org", Name: "Алексей"}, nil
		}
		return a.addProfile(2, b, stop)
	}
	if _, err := add(""); err != context.Canceled {
		t.Fatal("отмена", err)
	}
	if _, err := add("first"); err != profiles.ErrDuplicateAccount {
		t.Fatal("повторный вход", err)
	}
	if list, err := a.List(); err != nil || len(list) != 1 {
		t.Fatal("лишние профили", list, err)
	}
	second, err := add("second")
	if err != nil || a.sessions[first.ID] != original || a.sessions[second.ProfileID] == nil {
		t.Fatal("подключение второго профиля", err)
	}
	if second.ProfileName != "Алексей" || second.FullAccess {
		t.Fatal("неверные настройки нового профиля")
	}
	if err := a.SetFullAccess(second.ProfileID, true); err != nil {
		t.Fatal(err)
	}
	if err := a.RenameProfile(second.ProfileID, "  Мой профиль  "); err != nil {
		t.Fatal(err)
	}
	if err := a.RenameProfile(second.ProfileID, "  "); err != ErrRequest {
		t.Fatal(err)
	}
	if err := a.SetFullAccess("unknown", true); err != ErrOwner {
		t.Fatal(err)
	}
	first.Last = "thread-first"
	if err := first.Save(); err != nil {
		t.Fatal(err)
	}
	shutdown()
	release()
	reopened, closeSession := open()
	defer closeSession()
	list, err := profiles.Chats(reopened)
	if err != nil || len(list) != 2 || list[0].Last != first.Last || list[1].ID != second.ProfileID || list[1].Last != "" || list[1].Name != "Мой профиль" || list[0].FullAccess || !list[1].FullAccess {
		t.Fatal("восстановление двух профилей", err)
	}
}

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
			data, err := json.Marshal(params{"profiles": entries, "active": entries[1]["id"]})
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
				if i == 1 {
					PrepareActive(accounts)
					if b.prepared == nil || accounts.sessions[list[0].ID].prepared != nil {
						t.Fatal("движок должен запускаться только для активного профиля")
					}
				}
				state, err := accounts.Connect(owner, 1, false)
				if err != nil || state.ProfileID != owner || b.prepared != nil {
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
				if validFolder(b.profile.Project) {
					t.Fatal("unexpected project folder")
				}
				project, err := accounts.Mode(owner, 2, true)
				if err != nil || len(project.Messages) != 0 || len(b.additions()) != 0 {
					t.Fatal("проект", err)
				}
				if !project.DefaultFolder || !validFolder(project.Folder) {
					t.Fatal("default folder missing")
				}
				localSkill := filepath.Join(project.Folder, ".agents", "skills", "local-example")
				if err = os.MkdirAll(localSkill, 0700); err != nil {
					t.Fatal(err)
				}
				if err = os.WriteFile(filepath.Join(localSkill, "SKILL.md"), []byte("---\nname: local-example\ndescription: Local example for tests\n---\nLocal example.\n"), 0600); err != nil {
					t.Fatal(err)
				}
				listing, listErr := accounts.Project(owner, "list")
				if listErr != nil {
					t.Fatal(listErr)
				}
				if b.skills["local-example"] == "" {
					t.Fatal("не найден локальный навык")
				}
				t.Log("доступно навыков", len(listing.Skills))
				if err = accounts.Start(owner, app.Request{ThreadID: 2, TaskID: "automatic", Project: true, Skill: "local-example", Text: "привет"}); err != nil {
					t.Fatal(err)
				}
				b.wg.Wait()
				automatic := false
				for len(events) > 0 {
					e := <-events
					if e.TaskID == "automatic" && e.Kind == "completed" {
						automatic = true
					}
				}
				if !automatic {
					t.Fatal("запрос без выбора папки не завершился")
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

func TestBackgroundTask(t *testing.T) {
	a := Accounts{sessions: map[string]*Bridge{"one": {}, "two": {turns: map[string]*activeTurn{"answer": {}}}}}
	if !a.HasActiveTask() {
		t.Fatal("пропущен фоновый ответ")
	}
	a.sessions["two"].turns = nil
	if a.HasActiveTask() {
		t.Fatal("активных задач нет")
	}
}
