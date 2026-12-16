package codex

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/profiles"
)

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
