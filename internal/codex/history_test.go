package codex

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/profiles"
)

func TestOfflineNewChatKeepsHistory(t *testing.T) {
	for _, project := range []bool{false, true} {
		f := offline(t)
		events := make(chan app.Event, 64)
		b, closeBridge := NewBridge(nil, nil, func(e app.Event) { events <- e })
		stop := sync.OnceFunc(closeBridge)
		defer stop()
		b.cfg = f.Config
		b.profile = profiles.ChatProfile{ID: "owner", Owner: "owner", Directory: f.Directory, ProjectMode: project, Project: t.TempDir()}
		b.authorize = func(context.Context, *Client, Identity) (Identity, error) { return Identity{Owner: "owner"}, nil }
		b.persist = func(profiles.ChatProfile) error { return nil }
		if _, err := b.Connect(1, false); err != nil {
			t.Fatal(err)
		}
		for i, text := range []string{"first", "second"} {
			if err := b.Start(app.Request{ThreadID: i + 1, TaskID: text, Text: text, Project: project}); err != nil {
				t.Fatal(err)
			}
			b.wg.Wait()
			for len(events) > 0 {
				if e := <-events; e.Error != nil {
					t.Fatal(e.Error)
				}
			}
		}
		first, second := b.threads[1], b.threads[2]
		if first == "" || first == second || b.profile.Last != second {
			t.Fatal("Новая беседа не получила отдельный ID")
		}
		stop()
		next, closeNext := NewBridge(nil, nil, nil)
		defer closeNext()
		next.cfg, next.profile, next.authorize, next.persist = f.Config, b.profile, b.authorize, b.persist
		state, err := next.Connect(1, false)
		if err != nil || state.ConversationID != second {
			t.Fatal("Последняя беседа после перезапуска", err)
		}
		list, err := next.BrowseHistory("owner", false, "")
		if err != nil || len(list.Threads) != 2 {
			t.Fatal("История после перезапуска", project, list, err)
		}
		old, err := next.ReadHistory("owner", first, "", 2)
		if err != nil || len(old.Messages) != 2 || old.Messages[0].Text != "first" || old.Messages[1].Text != "local answer" || f.hits.Load() != 2 {
			t.Fatal("Возврат к первой беседе без повторной отправки", project, err)
		}
	}
}

func TestHistoryProjectLabels(t *testing.T) {
	root := t.TempDir()
	dirs := historyFolders{filepath.Join(root, "chat"), filepath.Join(root, "NextSite"), filepath.Join(root, "profile-id")}
	for _, tt := range []struct {
		record         historyRecord
		project, other bool
		name           string
	}{
		{historyRecord{ID: "legacy", Cwd: dirs.chat}, false, false, ""},
		{historyRecord{ID: "chat", ThreadSource: "nexora_chat", Cwd: dirs.project}, false, false, ""},
		{historyRecord{ID: "default", Cwd: dirs.defaultProject}, true, true, ""},
		{historyRecord{ID: "current", Cwd: dirs.project}, true, false, "NextSite"},
		{historyRecord{ID: "other", Cwd: filepath.Join(root, "old", "NextSite")}, true, true, "NextSite"},
	} {
		row, ok := dirs.entry(tt.record)
		if !ok || row.Project != tt.project || row.OtherProject != tt.other || row.ProjectName != tt.name {
			t.Errorf("%s: %+v", tt.record.ID, row)
		}
		data, err := json.Marshal(row)
		if err != nil || strings.Contains(string(data), filepath.Base(root)) {
			t.Error("В интерфейс попал путь к папке", err)
		}
	}
	if _, ok := dirs.entry(historyRecord{ID: "dot", Cwd: dirs.project, ThreadSource: "nexora_dot_test"}); ok {
		t.Fatal("Служебная беседа в архиве")
	}
}

func TestOfflineArchiveAcrossProjects(t *testing.T) {
	f := offline(t)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	b, stop := NewBridge(nil, nil, nil)
	defer stop()
	b.cfg = f.Config
	b.profile = profiles.ChatProfile{ID: "owner", Owner: "owner", Directory: f.Directory, Project: filepath.Join(t.TempDir(), "First")}
	b.authorize = func(context.Context, *Client, Identity) (Identity, error) { return Identity{Owner: "owner"}, nil }
	b.persist = func(profiles.ChatProfile) error { return nil }
	if _, err := b.Connect(1, false); err != nil {
		t.Fatal(err)
	}
	archive := func(dir string, project bool) string {
		t.Helper()
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
		c := b.client
		id, err := c.thread(ctx, dir, "", b.model, project)
		if err != nil {
			t.Fatal(err)
		}
		turn, err := c.startTurn(ctx, id, "hello", b.model, "", nil, nil, projectOptions{dir: dir, enabled: project})
		if err != nil {
			t.Fatal(err)
		}
		if err := c.Stream(ctx, id, turn, func(Update) {}); err != nil {
			t.Fatal(err)
		}
		if err := c.call(ctx, "thread/archive", params{"threadId": id}, nil); err != nil {
			t.Fatal(err)
		}
		return id
	}
	chat := archive(f.Directory, false)
	first := archive(b.profile.Project, true)
	second := archive(filepath.Join(t.TempDir(), "Second"), true)
	owner := b.profile.ID
	list, err := b.BrowseHistory(owner, true, "")
	if err != nil || len(list.Threads) != 3 {
		t.Fatal("Общий архив", list, err)
	}
	for _, row := range list.Threads {
		if row.Project != (row.ID != chat) || row.OtherProject != (row.ID == second) {
			t.Fatalf("Неверная привязка беседы %+v", row)
		}
	}
	if _, err := b.ChangeHistory("other", first, "unarchive", false); err != ErrRequest {
		t.Fatal("Смена владельца")
	}
	for _, id := range []string{first, second} {
		if _, err := b.ChangeHistory(owner, id, "unarchive", false); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := b.ReadHistory(owner, second, "", 2); err != ErrRequest {
		t.Fatal("Подмена папки проекта")
	}
	state, err := b.ReadHistory(owner, first, "", 2)
	if err != nil || !state.Project || state.Folder != b.profile.Project || b.profile.ProjectMode || b.parked[2] != first || b.threads[2] != "" {
		t.Fatal("Восстановление Codex из чата", err)
	}
	accounts := &Accounts{sessions: map[string]*Bridge{owner: b}}
	if state, err = accounts.Mode(owner, 2, true); err != nil || state.ConversationID != first {
		t.Fatal("Возврат в Codex", err)
	}
	list, err = b.BrowseHistory(owner, false, "")
	if err != nil || len(list.Threads) != 1 || list.Threads[0].ID != first {
		t.Fatal("История текущей папки", list, err)
	}
	list, err = b.BrowseHistory(owner, true, "")
	if err != nil || len(list.Threads) != 1 || list.Threads[0].ID != chat {
		t.Fatal("Обычный чат пропал из архива Codex", list, err)
	}
	if _, err = b.ChangeHistory(owner, chat, "unarchive", false); err != nil {
		t.Fatal(err)
	}
	state, err = b.ReadHistory(owner, chat, "", 3)
	if err != nil || state.Project || b.parked[3] != chat || b.threads[2] != first || f.hits.Load() != 3 {
		t.Fatal("Восстановление чата из Codex", err)
	}
}
