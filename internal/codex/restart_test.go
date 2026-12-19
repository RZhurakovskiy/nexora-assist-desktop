package codex

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/profiles"
)

func TestOfflineRestart(t *testing.T) {
	for _, mode := range []string{"completed", "crash", "shutdown"} {
		t.Run(mode, func(t *testing.T) {
			f := offline(t)
			c, err := Dial(t.Context(), f.Config)
			if err != nil {
				t.Fatal(err)
			}
			events := make(chan app.Event, 100)
			b, closeBridge := NewBridge(nil, nil, func(e app.Event) { events <- e })
			defer closeBridge()
			b.cfg = f.Config
			b.client = c
			b.model = "test"
			b.authorize = func(context.Context, *Client, Identity) (Identity, error) { return Identity{Owner: "test"}, nil }
			b.profile = profiles.ChatProfile{ID: "11111111-1111-4111-8111-111111111111", Owner: "test"}
			b.persist = func(profiles.ChatProfile) error { return nil }
			if err = b.Start(app.Request{ThreadID: 1, TaskID: "job", Text: "hello"}); err != nil {
				t.Fatal(err)
			}
			seq := 1
			killed := false
			for {
				select {
				case <-time.After(15 * time.Second):
					t.Fatal("timeout")
				case e := <-events:
					if e.ProfileID != b.profile.ID || e.TurnID == "" || e.ConversationID == "" || e.Seq != seq {
						t.Fatal("event", e.Kind, e.Error)
					}
					seq++
					if e.Kind == "delta" && !killed {
						switch mode {
						case "shutdown":
							closeBridge()
							select {
							case <-c.p.exited:
								return
							default:
								t.Fatal("not stopped")
							}
						case "crash":
							killed = true
							c.p.cmd.Process.Kill()
						}
					}
					if e.Kind == "failed" || e.Kind == "completed" || e.Kind == "cancelled" {
						b.wg.Wait()
						if mode == "completed" && e.Kind != "completed" {
							t.Fatal(e.Error)
						}
						if mode == "crash" && (!killed || b.client == nil || b.client == c) {
							t.Fatal("no restart", e.Error)
						}
						if mode == "shutdown" {
							t.Fatal("no delta")
						}
						if f.hits.Load() != 1 {
							t.Fatal("duplicate")
						}
						if mode == "completed" {
							c.Close()
							if err = b.recover(t.Context(), &e); err != nil {
								t.Fatal(err)
							}
							if e.Kind != "replace" || e.Text != "local answer" || f.hits.Load() != 1 {
								t.Fatal("recovery")
							}
						}
						return
					}
				}
			}
		})
	}
}

func TestOfflinePreparedSession(t *testing.T) {
	for _, mode := range []string{"shutdown", "cancel", "wrong-owner"} {
		t.Run(mode, func(t *testing.T) {
			f := offline(t)
			b, stop := NewBridge(nil, nil, nil)
			t.Cleanup(stop)
			b.profile = profiles.ChatProfile{ID: "test", Directory: f.Directory, Home: f.Home, Owner: "owner"}
			b.cfg = f.Config
			b.persist = func(profiles.ChatProfile) error {
				t.Error("сохранён неподтверждённый профиль")
				return nil
			}
			started := make(chan *Client, 1)
			b.authorize = func(ctx context.Context, c *Client, want Identity) (Identity, error) {
				started <- c
				switch mode {
				case "cancel":
					<-ctx.Done()
					return Identity{}, ctx.Err()
				case "wrong-owner":
					return Identity{}, ErrOwner
				}
				return want, nil
			}
			b.prepareSession()
			var c *Client
			select {
			case c = <-started:
			case <-time.After(10 * time.Second):
				t.Fatal("не началась проверка владельца")
			}
			switch mode {
			case "shutdown":
				stop()
			case "cancel":
				ctx, err := b.enter()
				if err != nil {
					t.Fatal(err)
				}
				b.Cancel("")
				result := b.sessionFor(ctx, 1, false)
				b.release()
				if result.err != context.Canceled || b.prepared != nil {
					t.Fatal("подготовка не отменена", result.err)
				}
			case "wrong-owner":
				if _, err := b.Connect(1, false); err != ErrOwner {
					t.Fatal("проверка владельца", err)
				}
			}
			select {
			case <-c.p.exited:
			case <-time.After(10 * time.Second):
				t.Fatal("движок остался запущен")
			}
			if b.client != nil || len(b.threads) != 0 {
				t.Fatal("подключён неподтверждённый сеанс")
			}
		})
	}
}

func TestOfflineProfileReopen(t *testing.T) {
	f := offline(t)
	root := t.TempDir()
	t.Setenv("LOCALAPPDATA", root)
	t.Setenv("XDG_DATA_HOME", root)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	var profileID, threadID string
	for round := 0; round < 2; round++ {
		start := profiles.NewStartup()
		release, err := profiles.Start(start)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(release)
		p, err := profiles.Chat(start)
		if err != nil {
			t.Fatal(err)
		}
		if round == 0 {
			profileID = p.ID
			if err = os.MkdirAll(filepath.Dir(p.Home), 0700); err != nil {
				t.Fatal(err)
			}
			if err = os.Rename(f.Home, p.Home); err != nil {
				t.Fatal(err)
			}
		} else if p.ID != profileID || p.Last != threadID {
			t.Fatal("lost profile or thread")
		}
		events := make(chan app.Event, 100)
		b, closeBridge := NewBridge(start, nil, func(e app.Event) { events <- e })
		t.Cleanup(closeBridge)
		b.profile = p
		b.cfg = Config{Engine: f.Engine, Home: p.Home, Directory: p.Directory}
		b.authorize = func(context.Context, *Client, Identity) (Identity, error) {
			return Identity{Owner: "offline-owner"}, nil
		}
		if round == 1 {
			b.prepareSession()
		}
		state, err := b.Connect(1, false)
		if err != nil {
			t.Fatal("connect", err)
		}
		if round == 0 {
			for n := 1; n <= 2; n++ {
				if err = b.Start(app.Request{ThreadID: 1, TaskID: fmt.Sprint(n), Text: fmt.Sprintf("hello%d", n)}); err != nil {
					t.Fatal(err)
				}
				if n == 2 {
					list, err := b.BrowseHistory(p.ID, false, "")
					if err != nil || len(list.Threads) != 1 {
						t.Fatal("список во время ответа", err)
					}
					view, err := b.ReadHistory(p.ID, threadID, "", 0)
					if err != nil || len(view.Messages) < 2 {
						t.Fatal("чтение во время ответа", err)
					}
					if _, err = b.ReadHistory("other", threadID, "", 0); err != ErrRequest {
						t.Fatal("история другого владельца")
					}
				}
			read:
				for {
					select {
					case <-ctx.Done():
						t.Fatal("timeout")
					case e := <-events:
						switch e.Kind {
						case "failed", "cancelled":
							t.Fatal(e.Error)
						case "completed":
							if threadID != "" && threadID != e.ConversationID {
								t.Fatal("new thread")
							}
							threadID = e.ConversationID
							break read
						}
					}
				}
				b.wg.Wait()
			}
		} else {
			if state.ConversationID != threadID || len(state.Messages) != 4 {
				t.Fatal("history", len(state.Messages))
			}
			for i, want := range []string{"hello1", "local answer", "hello2", "local answer"} {
				if state.Messages[i].Text != want {
					t.Fatal("history mismatch", i)
				}
			}
			latest, err := b.client.historyPage(ctx, threadID, "", 1)
			if err != nil || len(latest.Data) != 1 || latest.NextCursor == "" {
				t.Fatal("first page", err)
			}
			older, err := b.Older(1, latest.NextCursor)
			if err != nil || len(older.Messages) != 2 || older.Messages[0].Text != "hello1" {
				t.Fatal("second page", err)
			}
			list, err := b.BrowseHistory(p.ID, false, "")
			if err != nil || len(list.Threads) != 1 {
				t.Fatal("list", list, err)
			}
			view, err := b.ReadHistory(p.ID, threadID, "", 0)
			if err != nil || len(view.Messages) != 4 {
				t.Fatal("preview", err)
			}
			if _, err = b.ChangeHistory(p.ID, threadID, "delete", false); err != ErrRequest {
				t.Fatal("missing confirmation")
			}
			accounts := &Accounts{sessions: map[string]*Bridge{p.ID: b}}
			if _, err = accounts.ChangeOpenThread(p.ID, 1, "delete", false); err != ErrRequest {
				t.Fatal("missing confirmation")
			}
			for _, action := range []string{"archive", "unarchive", "delete"} {
				if action == "archive" {
					_, err = accounts.ChangeOpenThread(p.ID, 1, action, false)
				} else {
					_, err = b.ChangeHistory(p.ID, threadID, action, action == "delete")
				}
				if err != nil {
					t.Fatal(action, err)
				}
				if action == "unarchive" {
					restored, err := b.ReadHistory(p.ID, threadID, "", 2)
					if err != nil || restored.Local != 2 || len(restored.Messages) != 4 {
						t.Fatal("Восстановление беседы в боковой панели", err)
					}
				}
				if action != "delete" {
					list, err = b.BrowseHistory(p.ID, action == "archive", "")
					if err != nil || len(list.Threads) != 1 {
						t.Fatal(action, list, err)
					}
					if action == "archive" {
						if _, err := b.ChangeHistory(p.ID, threadID, "archive", false); err != ErrRequest {
							t.Fatal("Повторная архивация")
						}
						if _, err := b.ReadHistory(p.ID, threadID, "", 2); err != ErrRequest {
							t.Fatal("Открытие архива без восстановления")
						}
						view, err := b.ReadHistory(p.ID, threadID, "", 0)
						if err != nil || len(view.Messages) != 4 || list.Threads[0].UpdatedAt <= 0 {
							t.Fatal("Просмотр архива", list.Threads[0].UpdatedAt, err)
						}
					}
				}
			}
		}
		closeBridge()
		release()
	}
	if f.hits.Load() != 2 {
		t.Fatal("unexpected replay", f.hits.Load())
	}
}
