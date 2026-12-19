package codex

import (
	"context"
	"encoding/json"
	"strings"
	"unicode/utf8"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
	"github.com/google/uuid"
)

const requestUserInput = "item/tool/requestUserInput"

type pendingInput struct {
	id        json.RawMessage
	token     string
	keys      []string
	answers   chan [][]string
	submitted bool
}

func (b *activeTurn) openInput(r envelope, thread, turn string) (*pendingInput, Update) {
	var p struct {
		ThreadID, TurnID string
		Questions        []struct {
			ID, Question string
			IsSecret     bool
			Options      []struct{ Label, Description string }
		}
	}
	if b == nil || thread == "" || turn == "" || len(r.ID) == 0 || string(r.ID) == "null" ||
		json.Unmarshal(r.Params, &p) != nil || p.ThreadID != thread || p.TurnID != turn ||
		len(p.Questions) == 0 || len(p.Questions) > 3 {
		return nil, Update{}
	}
	wait := &pendingInput{id: r.ID, token: uuid.NewString(), answers: make(chan [][]string, 1)}
	msg := app.Message{ID: wait.token, Role: "assistant", Attachments: []app.Attachment{}}
	seen := map[string]bool{}
	for _, q := range p.Questions {
		// В чате нет защищённого поля для ввода секретов.
		if q.IsSecret || strings.TrimSpace(q.ID) == "" || seen[q.ID] ||
			strings.TrimSpace(q.Question) == "" || len(q.Options) > 64 {
			return nil, Update{}
		}
		seen[q.ID] = true
		wait.keys = append(wait.keys, q.ID)
		question := app.Question{Title: q.Question}
		for _, opt := range q.Options {
			if strings.TrimSpace(opt.Label) == "" {
				return nil, Update{}
			}
			question.Options = append(question.Options, opt.Label)
			question.Descriptions = append(question.Descriptions, opt.Description)
		}
		msg.Questions = append(msg.Questions, question)
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.task == "" || b.input != nil {
		return nil, Update{}
	}
	b.input = wait
	data, _ := json.Marshal(msg)
	return wait, Update{"input", string(data)}
}

// Идентификаторы вопросов и запроса JSON-RPC остаются на стороне Go.
func (a *Accounts) AnswerQuestions(owner, task, token string, answers [][]string) error {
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
	wait := b.input
	if b.task != task || wait == nil || wait.token != token || wait.submitted || len(answers) != len(wait.keys) {
		return ErrRequest
	}
	size := 0
	for _, answer := range answers {
		if len(answer) == 0 || len(answer) > 2 {
			return ErrRequest
		}
		for _, value := range answer {
			size += utf8.RuneCountInString(value)
			if size > 4000 || strings.TrimSpace(value) == "" {
				return ErrRequest
			}
		}
	}
	wait.submitted = true
	wait.answers <- answers
	return nil
}

func (w *pendingInput) response(answers [][]string) params {
	result := params{}
	for i, key := range w.keys {
		result[key] = params{"answers": answers[i]}
	}
	return params{"id": w.id, "result": params{"answers": result}}
}

func (b *activeTurn) closeInput(w *pendingInput, answers [][]string, emit func(Update)) {
	b.mu.Lock()
	if b.input == w {
		b.input = nil
	}
	b.mu.Unlock()
	data, _ := json.Marshal(params{"id": w.token, "answers": answers})
	emit(Update{"inputClosed", string(data)})
}

func (c *Client) rejectInput(ctx context.Context, id json.RawMessage) error {
	return c.send(ctx, params{"id": id, "error": params{"code": -32602, "message": "User input unavailable"}})
}
