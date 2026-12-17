package codex

import (
	"context"
	"encoding/json"
	"github.com/google/uuid"
	"strings"
	"time"
)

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
	var p struct{ ThreadID, TurnID, Command, Cwd, Reason, GrantRoot string }
	if id == "" || turn == "" || b.dir == "" || json.Unmarshal(r.Params, &p) != nil || p.ThreadID != id || p.TurnID != turn || ctx.Err() != nil {
		return false
	}
	var label string
	switch r.Method {
	case commandApproval:
		if strings.TrimSpace(p.Command) == "" || p.Cwd == "" {
			return false
		}
		label = "Команда в " + p.Cwd + "\n" + p.Command
	case fileApproval:
		label = "Изменить файлы в " + b.dir
		if p.GrantRoot != "" {
			label = "Разрешить запись в " + p.GrantRoot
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
func actionText(i Item) string {
	var text strings.Builder
	switch i.Type {
	case "commandExecution":
		text.WriteString("Команда · " + i.Command + "\n" + i.AggregatedOutput)
	case "fileChange":
		for _, change := range i.Changes {
			text.WriteString(change.Path + "\n" + change.Diff + "\n")
		}
	default:
		return ""
	}
	runes := []rune(text.String())
	if len(runes) > 32000 {
		return string(runes[:32000]) + "…"
	}
	return text.String()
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
