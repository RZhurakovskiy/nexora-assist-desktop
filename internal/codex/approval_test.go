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
		if chat["approvalPolicy"] != "on-request" || chat["sandbox"] != "workspace-write" || chat["cwd"] != "chat" || chat["environments"] != nil || chat["baseInstructions"] != nil || chat["config"] != nil {
			t.Fatal(chat)
		}
		turn := projectOptions{dir: "chat"}.turnParams(thread, input("test"))
		policy := turn["sandboxPolicy"].(params)
		if turn["environments"] != nil || policy["type"] != "workspaceWrite" || policy["networkAccess"] != false || turn["cwd"] != "chat" || turn["approvalPolicy"] != "on-request" {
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
		t.Fatal("доступ без рабочей папки")
	}
	b.profile.ProjectMode = true
	if b.approve(ctx, nil, request, "another", "turn", unexpected) || b.approve(ctx, nil, request, "one", "old", unexpected) {
		t.Fatal("чужой запрос")
	}
	last := ""
	b.cfg.Directory = "chat"
	for n, allow := range []bool{false, true, false, true} {
		b.profile.ProjectMode = n >= 2
		request.Method = []string{commandApproval, fileApproval}[n%2]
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
	}
}

func TestApprovalInterrupt(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	b := &Bridge{profile: profiles.ChatProfile{ProjectMode: true, Project: "folder"}}
	request := envelope{Method: fileApproval, Params: json.RawMessage(`{"threadId":"one","turnId":"turn"}`)}
	if b.approve(ctx, nil, request, "one", "turn", func(Update) { cancel() }) || b.approval != nil {
		t.Fatal("отмена оставила разрешение")
	}
}

func TestFullAccessOnlyForExplicitProjectTurn(t *testing.T) {
	for _, project := range []bool{false, true} {
		p := projectOptions{enabled: project, fullAccess: true}.turnParams("test", nil)
		if (p["approvalPolicy"] == "never") != project || (p["sandboxPolicy"].(params)["type"] == "dangerFullAccess") != project {
			t.Fatal(p)
		}
	}
}
