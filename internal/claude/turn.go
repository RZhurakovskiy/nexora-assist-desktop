package claude

import (
	"context"
	"errors"
	"maps"
	"slices"
	"strings"
	"time"

	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/app"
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
	if a == nil || req.ThreadID <= 0 || req.TaskID == "" || req.Model != a.Model || req.Project || req.GenerateImage || len(req.Images) > 4 || (strings.TrimSpace(req.Text) == "" && len(req.Images) == 0) {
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
	cid := a.local[req.ThreadID]
	c := r.Chats[cid]
	if cid == "" {
		cid = uuid.NewString()
		c.Address = r.Address
	}
	if c.Address != r.Address {
		return errors.New("Адрес API изменился. Начните новый чат, чтобы не передать прежнюю переписку.")
	}
	if c.Archived {
		return errHistory
	}
	c.Updated = time.Now().Unix()
	user := app.Message{ID: req.TaskID + "-user", Role: "user", Text: req.Text, Images: req.Images, Attachments: []app.Attachment{}}
	c.Messages = append(slices.Clone(c.Messages), user)
	body, err := payload(r.Model, req.ReplyLanguage, c.Messages)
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
	a.jobs[req.TaskID] = job{req.ThreadID, cancel}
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
		runErr := s.stream(ctx, r, body, &out, func(text string) { push("delta", text) })
		s.mu.Lock()
		next := a.record
		next.Usage.apply(out.usage.total(), r.Rates[r.Model], out.balance)
		cancelled := ctx.Err() != nil
		if out.text.Len() > 0 {
			c.Messages = append(c.Messages, app.Message{ID: req.TaskID + "-reply", Role: "assistant", Text: out.text.String(), Attachments: []app.Attachment{}})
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
	resp, err := s.request(ctx, r.Profile, key, "messages", body)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	out.balance = headerBalance(resp.Header)
	return readStream(resp.Body, out, emit)
}
