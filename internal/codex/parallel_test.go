package codex

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/profiles"
)

func TestTurnRouting(t *testing.T) {
	c := &Client{outgoing: make(chan params, 1)}
	a, err := c.subscribe("a")
	if err != nil {
		t.Fatal(err)
	}
	b, err := c.subscribe("b")
	if err != nil {
		t.Fatal(err)
	}
	defer b()
	if _, err = c.subscribe("a"); err != errBusy {
		t.Fatal(err)
	}
	first, second := c.inbox("a"), c.inbox("b")
	req := envelope{Method: commandApproval, ID: []byte("1"), Params: []byte(`{"threadId":"b"}`)}
	if !c.deliver(req, nil) || len(second.requests) != 1 || len(first.requests) != 0 {
		t.Fatal("approval routed to wrong conversation")
	}
	req.Method = requestUserInput
	req.Params = []byte(`{"threadId":"a"}`)
	if !c.deliver(req, []byte("{}")) || len(first.events) != 1 || len(second.events) != 0 {
		t.Fatal("question routed to wrong conversation")
	}
	a()
	req.Method = fileApproval
	if !c.deliver(req, nil) || len(c.outgoing) != 1 || len(first.requests) != 0 || len(second.requests) != 1 {
		t.Fatal("orphaned approval was not declined")
	}
	if !c.deliver(envelope{Method: "account/updated"}, nil) || len(first.events) != 1 || len(second.events) != 1 {
		t.Fatal("account event")
	}
}

func TestOfflineParallelModes(t *testing.T) {
	for _, first := range []bool{false, true} {
		name := "chat-first"
		if first {
			name = "codex-first"
		}
		t.Run(name, func(t *testing.T) {
			gate := make(chan struct{})
			release := sync.OnceFunc(func() { close(gate) })
			f := offlineWithGate(t, gate)
			defer release()
			c, err := Dial(t.Context(), f.Config)
			if err != nil {
				t.Fatal(err)
			}
			events := make(chan app.Event, 100)
			b, stop := NewBridge(nil, nil, func(e app.Event) { events <- e })
			defer stop()
			const owner = "owner"
			b.cfg, b.client, b.model = f.Config, c, "test"
			b.models = []Model{{Model: "test", IsDefault: true}}
			b.authorize = func(context.Context, *Client, Identity) (Identity, error) { return Identity{Owner: owner}, nil }
			b.profile = profiles.ChatProfile{ID: owner, Owner: owner, ProjectMode: first, Project: t.TempDir(), Model: "test", OtherModel: "test"}
			b.persist = func(profiles.ChatProfile) error { return nil }
			api := &Accounts{sessions: map[string]*Bridge{owner: b}}
			ids := map[int]string{}
			next := func() app.Event {
				select {
				case e := <-events:
					if e.Error != nil || e.ProfileID != owner || e.ConversationID == "" || (ids[e.ThreadID] != "" && ids[e.ThreadID] != e.ConversationID) {
						t.Fatalf("unexpected event %+v, %v", e, e.Error)
					}
					ids[e.ThreadID] = e.ConversationID
					return e
				case <-time.After(12 * time.Second):
					t.Fatal("no event")
				}
				return app.Event{}
			}
			for i, job := range []string{"a", "b"} {
				project := first
				if i == 1 {
					project = !first
					if _, err = api.Mode(owner, 2, project); err != nil {
						t.Fatal(err)
					}
				}
				req := app.Request{ThreadID: i + 1, TaskID: job, Text: "hello", Project: project}
				if err = api.Start(owner, req); err != nil {
					t.Fatal(err)
				}
				for {
					e := next()
					if e.Kind == "delta" {
						if e.TaskID != job || e.ThreadID != i+1 {
							t.Fatal(e)
						}
						break
					}
				}
				req.TaskID = "duplicate"
				if err = api.Start(owner, req); err != errBusy {
					t.Fatal("second turn in same thread", err)
				}
			}
			if ids[1] == ids[2] || f.hits.Load() != 2 {
				t.Fatal(ids, f.hits.Load())
			}
			if state, err := api.Mode(owner, 1, first); err != nil || state.ConversationID != ids[1] {
				t.Fatal(state, err)
			}
			api.Cancel(owner, "a")
			for {
				e := next()
				if e.Kind == "cancelled" && e.TaskID == "a" {
					break
				}
				if e.Kind == "completed" {
					t.Fatal(e)
				}
			}
			if !api.HasActiveTask() {
				t.Fatal("cancelled both turns")
			}
			release()
			for {
				e := next()
				if e.TaskID != "b" || e.Kind == "cancelled" {
					t.Fatal(e)
				}
				if e.Kind == "completed" {
					break
				}
			}
			if api.HasActiveTask() || b.profile.Last != ids[1] || b.profile.OtherLast != ids[2] {
				t.Fatal("lost threads")
			}
		})
	}
}
