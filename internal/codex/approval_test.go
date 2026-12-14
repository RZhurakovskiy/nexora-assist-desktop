package codex

import (
	"context"
	"encoding/json"
	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/profiles"
	"testing"
	"time"
)

func TestModeAccess(t *testing.T) {
	for _, thread := range []string{"", "saved"} {
		_, chat := threadParams("chat", thread, "m", false)
		if chat["approvalPolicy"] != "never" || chat["sandbox"] != "read-only" {
			t.Fatal(chat)
		}
		for _, value := range chat["config"].(params)["features"].(params) {
			if value != false {
				t.Fatal(chat)
			}
		}
		turn := projectOptions{}.turnParams(thread, input("test"))
		policy := turn["sandboxPolicy"].(params)
		if len(turn["environments"].([]string)) != 0 || policy["type"] != "readOnly" || policy["networkAccess"] != false || turn["cwd"] != nil {
			t.Fatal(turn)
		}
		_, project := threadParams("folder", thread, "m", true)
		turn = projectOptions{enabled: true, dir: "folder"}.turnParams(thread, input("test"))
		if project["sandbox"] != "workspace-write" || turn["approvalPolicy"] != "on-request" || turn["sandboxPolicy"].(params)["type"] != "workspaceWrite" || turn["cwd"] != "folder" {
			t.Fatal(turn)
		}
	}
}

func TestSingleApproval(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	b := &Bridge{task: "task", profile: profiles.ChatProfile{Project: "folder"}}
	a := Accounts{sessions: map[string]*Bridge{"first": b, "other": {task: "task"}}}
	request := envelope{Method: commandApproval, Params: json.RawMessage(`{"threadId":"one","turnId":"turn","command":"example","cwd":"folder"}`)}
	unexpected := func(Update) { t.Fatal("неожиданный запрос") }
	if b.approve(ctx, nil, request, "one", "turn", unexpected) {
		t.Fatal("доступ из чата")
	}
	b.profile.ProjectMode = true
	if b.approve(ctx, nil, request, "another", "turn", unexpected) || b.approve(ctx, nil, request, "one", "old", unexpected) {
		t.Fatal("чужой запрос")
	}
	last := ""
	for _, allow := range []bool{false, true, false} {
		approved := b.approve(ctx, nil, request, "one", "turn", func(u Update) {
			if u.Text == "" {
				return
			}
			var p struct{ Token string }
			if json.Unmarshal([]byte(u.Text), &p) != nil || p.Token == "" {
				t.Fatal("токен")
			}
			if a.Decide("other", "task", p.Token, true) == nil || a.Decide("first", "old", p.Token, true) == nil || a.Decide("first", "task", last, true) == nil {
				t.Fatal("чужое разрешение")
			}
			if a.Decide("first", "task", p.Token, allow) != nil || a.Decide("first", "task", p.Token, true) == nil {
				t.Fatal("повтор решения")
			}
			last = p.Token
		})
		if approved != allow || b.approval != nil || ctx.Err() != nil {
			t.Fatal("решение", approved)
		}
		request.Method = fileApproval
	}
}

func TestApprovalInterrupt(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	b := &Bridge{profile: profiles.ChatProfile{ProjectMode: true}}
	request := envelope{Method: fileApproval, Params: json.RawMessage(`{"threadId":"one","turnId":"turn"}`)}
	if b.approve(ctx, nil, request, "one", "turn", func(Update) { cancel() }) || b.approval != nil {
		t.Fatal("отмена оставила разрешение")
	}
}
