package codex

import (
	"context"
	"testing"
	"time"

	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/app"
	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/profiles"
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
