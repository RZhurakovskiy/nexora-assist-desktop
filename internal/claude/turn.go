package claude

import (
	"context"
	"errors"
	"maps"
	"slices"
	"strings"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
	"github.com/google/uuid"
)

func (s *Service) Cancel(id, task string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if a := s.accounts[id]; a != nil {
		if j, ok := a.jobs[task]; ok {
			j.cancel()
		}
	}
}
func (s *Service) Start(id string, req app.Request) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	a := s.accounts[id]
	if a == nil || req.ThreadID <= 0 || req.TaskID == "" || a.Offline || !a.supports(req.Model) || req.GenerateImage || !app.ValidAttachments(req.Attachments, len(req.Images)) || (req.Media != "" && len(req.Attachments) > 0) || (strings.TrimSpace(req.Text) == "" && len(req.Images)+len(req.Attachments) == 0) {
		return errProfile
	}
	if s.ctx.Err() != nil || a.checking {
		return errBusy
	}
	for task, j := range a.jobs {
		if task == req.TaskID || j.local == req.ThreadID {
			return errBusy
		}
	}
	r := a.record
	m := r.spec(req.Model)
	if req.Media == "" && (m.Kind != "text" || req.Resume != "") || req.Media != "" && (req.Media != m.Kind || req.Project || m.Kind == "text") || req.Project && !m.Tools || len(req.Images) > 0 && !m.Vision {
		return errProfile
	}
	r.Selected = req.Model
	cid := a.local[req.ThreadID]
	c := r.Chats[cid]
	if cid == "" {
		cid = uuid.NewString()
		c.Address = r.Address
	}
	if c.Address != r.Address {
		return errors.New("Адрес API изменился. Начните новый чат, чтобы не передать прежнюю переписку.")
	}
	if cid != "" && c.Folder == "" && len(c.Messages) == 0 {
		c.Folder = a.folders[req.ThreadID]
	}
	if (c.Folder != "") != req.Project {
		return errProfile
	}
	if req.Media != "" {
		if req.Resume != "" && c.pending(req.Model, a.Ref) != req.Resume {
			return errHistory
		}
		for file, p := range c.Pending {
			if p.Model == req.Model && p.Ref == a.Ref && req.Resume != file {
				return errors.New("Получите результат уже созданной задачи.")
			}
		}
	}
	c.Model = req.Model
	if c.Archived {
		return errHistory
	}
	c.Updated = time.Now().Unix()
	user := app.Message{ID: req.TaskID + "-user", Role: "user", Text: req.Text, Images: req.Images, Attachments: append([]app.Attachment{}, req.Attachments...)}
	c.Messages = append(slices.Clone(c.Messages), user)
	body, err := prepare(r, req, c.Messages)
	if err != nil {
		return err
	}
	r.Chats = maps.Clone(r.Chats)
	r.Chats[cid] = c
	r.Last = cid
	if err = s.commit(a, r); err != nil {
		return err
	}
	a.local[req.ThreadID] = cid
	ctx, cancel := context.WithCancel(s.ctx)
	for task, other := range a.jobs {
		other.shared = true
		a.jobs[task] = other
	}
	a.jobs[req.TaskID] = job{local: req.ThreadID, cancel: cancel, shared: len(a.jobs) > 0}
	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		defer cancel()
		event := app.Event{ThreadID: req.ThreadID, TaskID: req.TaskID, ProfileID: id, ConversationID: cid}
		push := func(kind, text string) {
			event.Seq++
			event.Kind, event.Text = kind, text
			s.emit(event)
		}
		var out result
		var runErr error
		var media []app.GeneratedImage
		switch {
		case req.Project:
			runErr = s.code(ctx, r, req, c.Folder, body, &out, push)
		case req.Media != "":
			media, runErr = s.media(ctx, r, req, cid, push)
		default:
			runErr = s.stream(ctx, r, body, &out, func(text string) { push("delta", text) })
		}
		s.mu.Lock()
		next := a.record
		if !req.Project && req.Media == "" {
			next.accountFor(req.Model, out.usage.total(), out.balance, r.requestRate(req.Model), !a.jobs[req.TaskID].shared)
		}
		c = next.Chats[cid]
		if len(media) > 0 {
			c.Pending = maps.Clone(c.Pending)
			delete(c.Pending, media[0].ID)
		}
		if req.Media != "" && len(media) == 0 {
			for file, p := range c.Pending {
				if p.Model == req.Model && p.Ref == r.Ref {
					event.TurnID = file
					break
				}
			}
		}
		cancelled := ctx.Err() != nil
		if out.text.Len() > 0 || len(media) > 0 {
			c.Messages = append(c.Messages, app.Message{ID: req.TaskID + "-reply", Role: "assistant", Generated: media, Text: out.text.String(), Attachments: []app.Attachment{}})
			c.Updated = time.Now().Unix()
			next.Chats = maps.Clone(next.Chats)
			next.Chats[cid] = c
		}
		if saveErr := s.commit(a, next); saveErr != nil {
			runErr = saveErr
			cancelled = false
		}
		delete(a.jobs, req.TaskID)
		s.mu.Unlock()
		switch {
		case cancelled:
			push("cancelled", "")
		case runErr != nil:
			event.Error = &app.ChatError{Code: "unavailable", Message: runErr.Error()}
			push("failed", "")
		default:
			push("completed", "")
		}
	}()
	return nil
}
func (s *Service) stream(ctx context.Context, r record, body map[string]any, out *result, emit func(string)) error {
	key, err := s.secret(r)
	if err != nil {
		return err
	}
	path := "messages"
	if r.Protocol == "openai" {
		path = "chat/completions"
	}
	resp, err := s.request(ctx, r.Profile, key, path, body)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	out.balance = headerBalance(resp.Header)
	if r.Protocol == "openai" {
		return readOpenAI(resp.Body, out, emit)
	}
	return readStream(resp.Body, out, emit)
}
