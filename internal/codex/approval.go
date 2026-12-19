package codex

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/locales"
	"github.com/google/uuid"
	"strings"
	"time"
)

const mcpApproval = "mcpServer/elicitation/request"

func approvalResult(r envelope, allow bool) params {
	if r.Method != mcpApproval {
		return decision(r.ID, allow)
	}
	action := "decline"
	if allow {
		action = "accept"
	}
	return params{"id": r.ID, "result": params{"action": action, "content": params{}}}
}

const commandApproval = "item/commandExecution/requestApproval"
const fileApproval = "item/fileChange/requestApproval"

type grant struct {
	token  string
	answer chan bool
}

func decision(id json.RawMessage, allow bool) params {
	value := "decline"
	if allow {
		value = "accept"
	}
	return params{"id": id, "result": params{"decision": value}}
}
func (a *Accounts) Decide(owner, task, token string, allow bool) error {
	profile, err := a.session(owner)
	if err != nil {
		return err
	}
	b := profile.turn(task)
	if b == nil {
		return ErrRequest
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.approval == nil || b.approval.token != token {
		return ErrRequest
	}
	b.approval.answer <- allow
	b.approval = nil
	return nil
}
func (b *activeTurn) approve(ctx context.Context, done <-chan struct{}, r envelope, id, turn string, emit func(Update)) bool {
	var p struct {
		ThreadID, TurnID, Command, Cwd, Reason, GrantRoot, ServerName, Message, Mode string
		Meta                                                                         struct {
			Kind string          `json:"codex_approval_kind"`
			Tool string          `json:"tool_name"`
			Args json.RawMessage `json:"tool_params"`
		} `json:"_meta"`
		RequestedSchema struct{ Required []string }
	}
	if id == "" || turn == "" || b.dir == "" || json.Unmarshal(r.Params, &p) != nil || p.ThreadID != id || p.TurnID != turn || ctx.Err() != nil {
		return false
	}
	var label string
	switch r.Method {
	case mcpApproval:
		if p.ServerName == "" || p.Message == "" || p.Mode != "form" || len(p.RequestedSchema.Required) > 0 {
			return false
		}
		label = "MCP · " + p.ServerName + "\n" + p.Message
		if p.Meta.Kind == "mcp_tool_call" && p.Meta.Tool != "" {
			label = "MCP · " + p.ServerName + " · " + p.Meta.Tool
			p.Reason = string(p.Meta.Args)
		}
	case commandApproval:
		if strings.TrimSpace(p.Command) == "" || p.Cwd == "" {
			return false
		}
		label = locales.Text("Команда в") + " " + p.Cwd + "\n" + p.Command
	case fileApproval:
		label = locales.Text("Изменить файлы в") + " " + b.dir
		if p.GrantRoot != "" {
			label = locales.Text("Разрешить запись в") + " " + p.GrantRoot
		}
	default:
		return false
	}
	g := &grant{uuid.NewString(), make(chan bool, 1)}
	b.mu.Lock()
	b.approval = g
	b.mu.Unlock()
	defer func() { b.mu.Lock(); b.approval = nil; b.mu.Unlock(); emit(Update{"approval", ""}) }()
	data, _ := json.Marshal(params{"token": g.token, "label": label, "reason": p.Reason})
	emit(Update{"approval", string(data)})
	select {
	case ok := <-g.answer:
		return ok && ctx.Err() == nil
	case <-ctx.Done():
	case <-done:
	case <-time.After(2 * time.Minute):
	}
	return false
}
func (i Item) eachEdit(emit func(string)) {
	if i.Type != "fileChange" || (i.Status != "" && i.Status != "completed") {
		return
	}
	for _, change := range i.Changes {
		if change.Path == "" || strings.ContainsAny(change.Path, "\r\n") {
			continue
		}
		emit(shortAction(change.Path + "\n" + change.patch() + "\n"))
	}
}

// Для нового или удалённого файла движок может вернуть само содержимое.
func (f fileUpdate) patch() string {
	if f.Diff == "" || (f.Kind.Type != "add" && f.Kind.Type != "delete") || strings.HasPrefix(f.Diff, "@@ ") || strings.HasPrefix(f.Diff, "diff --git ") || strings.Contains(f.Diff, "\n@@ ") {
		return f.Diff
	}
	body := strings.TrimSuffix(f.Diff, "\n")
	n := 1 + strings.Count(body, "\n")
	header, sign := fmt.Sprintf("@@ -0,0 +1,%d @@\n", n), "+"
	if f.Kind.Type == "delete" {
		header, sign = fmt.Sprintf("@@ -1,%d +0,0 @@\n", n), "-"
	}
	return header + sign + strings.ReplaceAll(body, "\n", "\n"+sign)
}

func actionText(i Item) string {
	if i.Type != "commandExecution" {
		return ""
	}
	return shortAction("Команда · " + i.Command + "\n" + i.AggregatedOutput)
}
func shortAction(text string) string {
	if len(text) <= 32000 {
		return text
	}
	runes := []rune(text)
	if len(runes) > 32000 {
		return string(runes[:32000]) + "…"
	}
	return text
}

type projectOptions struct {
	fullAccess       bool
	enabled          bool
	dir, skill, path string
}

func (o projectOptions) turnParams(id string, parts []params) params {
	if o.enabled && o.skill != "" {
		parts = append(parts, params{"type": "skill", "name": o.skill, "path": o.path})
	}
	p := params{"threadId": id, "input": parts, "approvalPolicy": "on-request", "sandboxPolicy": params{"type": "workspaceWrite", "writableRoots": []string{}, "networkAccess": false, "excludeTmpdirEnvVar": true, "excludeSlashTmp": true}}
	if o.enabled && o.fullAccess {
		p["approvalPolicy"] = "never"
		p["sandboxPolicy"] = params{"type": "dangerFullAccess"}
	}
	if o.dir != "" {
		p["cwd"] = sandboxPath(o.dir)
	}
	return p
}
