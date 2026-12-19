package codex

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
)

type Thread struct {
	ID           string `json:"id"`
	Preview      string `json:"preview"`
	UpdatedAt    int64  `json:"updatedAt,omitempty"`
	Project      bool   `json:"project,omitempty"`
	ProjectName  string `json:"projectName,omitempty"`
	OtherProject bool   `json:"otherProject,omitempty"`
	Cwd          string `json:"-"`
}
type ThreadPage struct {
	Data       []Thread `json:"data"`
	NextCursor string   `json:"nextCursor"`
}
type fileUpdate struct {
	Path, Diff string
	Kind       struct{ Type string }
}
type Item struct {
	Result           json.RawMessage `json:"result,omitempty"`
	SavedPath        string          `json:"savedPath,omitempty"`
	Cwd              string
	Command          string
	Status           string
	AggregatedOutput string
	Changes          []fileUpdate

	ID        string                             `json:"id"`
	Type      string                             `json:"type"`
	Text      string                             `json:"text"`
	Content   []struct{ Type, Text, URL string } `json:"content"`
	Delivery  string                             `json:"delivery,omitempty"`
	Questions []app.Question                     `json:"questions,omitempty"`
}

func (i Item) questions() []app.Question {
	if i.Type != "agentMessage" || i.Delivery != "async" || i.ID == "" || len(i.Questions) > 32 {
		return nil
	}
	for _, q := range i.Questions {
		if strings.TrimSpace(q.Title) == "" || len(q.Options) > 64 {
			return nil
		}
	}
	return i.Questions
}

type Turn struct {
	ID     string `json:"id"`
	Status string `json:"status"`
	Items  []Item `json:"items"`
	Error  *struct {
		Message        string
		CodexErrorInfo json.RawMessage
	} `json:"error"`
}
type Page struct {
	home       string
	Data       []Turn
	NextCursor string
}

func (c *Client) Thread(ctx context.Context, dir, id, model string) (string, error) {
	return c.thread(ctx, dir, id, model, false)
}
func (c *Client) thread(ctx context.Context, dir, id, model string, project bool) (string, error) {
	method, p := threadParams(dir, id, model, project)
	var res struct{ Thread Thread }
	if err := c.call(ctx, method, p, &res); err != nil {
		return "", err
	}
	if res.Thread.ID == "" || id != "" && id != res.Thread.ID {
		return "", ErrRequest
	}
	return res.Thread.ID, nil
}
func threadParams(dir, id, model string, project bool) (string, params) {
	method := "thread/start"
	p := params{"sandbox": "workspace-write", "approvalPolicy": "on-request", "cwd": sandboxPath(dir), "developerInstructions": screenshotInstructions}
	if id != "" {
		method = "thread/resume"
		p["threadId"] = id
		p["excludeTurns"] = true
	} else {
		if !project {
			p["threadSource"] = "nexora_chat"
		}
	}
	if model != "" {
		p["model"] = model
	}
	return method, p
}
func (c *Client) Threads(ctx context.Context, cursor string) (ThreadPage, error) {
	p := params{"sortKey": "updated_at", "limit": 30, "currentAccountOnly": true, "sourceKinds": []string{"appServer", "vscode", "cli"}}
	if cursor != "" {
		p["cursor"] = cursor
	}
	var result ThreadPage
	err := c.call(ctx, "thread/list", p, &result)
	return result, err
}
func (c *Client) History(ctx context.Context, id, cursor string) (Page, error) {
	return c.historyPage(ctx, id, cursor, 30)
}
func (c *Client) historyPage(ctx context.Context, id, cursor string, limit int) (Page, error) {
	p := params{"threadId": id, "limit": limit, "sortDirection": "desc", "itemsView": "full"}
	if cursor != "" {
		p["cursor"] = cursor
	}
	var page Page
	err := c.call(ctx, "thread/turns/list", p, &page)
	page.home = c.home
	return page, err
}
func input(text string) []params {
	return []params{{"type": "text", "text": text, "text_elements": []string{}}}
}
func (c *Client) Begin(ctx context.Context, id, text, model string) (string, error) {
	return c.startTurn(ctx, id, text, model, "", nil, nil, projectOptions{})
}
func turnInput(text string, images, extra []string) []params {
	var parts []params
	if strings.TrimSpace(text) != "" {
		parts = input(text)
	}
	for _, part := range extra {
		parts = append(parts, input(part)...)
	}
	for _, url := range images {
		parts = append(parts, params{"type": "image", "url": url})
	}
	return parts
}
func (c *Client) startTurn(ctx context.Context, id, text, model, effort string, images []string, extra []string, project projectOptions) (string, error) {
	p := project.turnParams(id, turnInput(text, images, extra))
	if model != "" {
		p["model"] = model
	}
	if effort != "" {
		p["effort"] = effort
	}
	var r struct{ Turn Turn }
	if err := c.call(ctx, "turn/start", p, &r); err != nil {
		return "", err
	}
	if r.Turn.ID == "" {
		return "", ErrRequest
	}
	return r.Turn.ID, nil
}
func (c *Client) Steer(ctx context.Context, id, turn, text string, images ...string) error {
	return c.call(ctx, "turn/steer", params{"threadId": id, "expectedTurnId": turn, "input": turnInput(text, images, nil)}, nil)
}
func (c *Client) Interrupt(ctx context.Context, id, turn string) error {
	return c.call(ctx, "turn/interrupt", params{"threadId": id, "turnId": turn}, nil)
}

type Update struct{ Kind, Text string }

func (i Item) questionUpdate() Update {
	data, _ := json.Marshal(app.Message{
		ID: i.ID, Role: "assistant", Questions: i.questions(), Text: i.Text, Attachments: []app.Attachment{},
	})
	return Update{"question", string(data)}
}

func activity(item Item) string {
	switch item.Type {
	case "reasoning":
		return "Обдумываю ответ"
	case "commandExecution":
		command := []rune(strings.Join(strings.Fields(item.Command), " "))
		if len(command) > 160 {
			command = append(command[:160], '…')
		}
		return strings.TrimSpace("Выполняю команду\n" + string(command))
	case "fileChange":
		return "Изменяю файлы"
	case "webSearch":
		return "Ищу в интернете"
	case "mcpToolCall", "dynamicToolCall":
		return "Использую инструмент"
	case "plan":
		return "Составляю план"
	}
	return ""
}

func (c *Client) Stream(ctx context.Context, id, turn string, emit func(Update)) error {
	return c.stream(ctx, id, turn, nil, nil, emit)
}
func (c *Client) stream(ctx context.Context, id, turn string, b *activeTurn, watch *discovery, emit func(Update)) error {
	box := c.inbox(id)
	var tick <-chan time.Time
	if watch != nil {
		timer := time.NewTicker(time.Second)
		defer timer.Stop()
		tick = timer.C
	}
	var interrupt <-chan time.Time
	cancel := ctx.Done()
	type messagePart struct {
		strings.Builder
		closed bool
	}
	parts := make(map[string]*messagePart)
	previous := make(map[string]bool)
	async := make(map[string]bool)
	var order []string
	var hasText bool
	generations := newGenerations(c.home, emit)
	replace := func() {
		var full strings.Builder
		for _, key := range order {
			if part := parts[key]; part.Len() > 0 {
				if full.Len() > 0 {
					full.WriteString("\n\n")
				}
				full.WriteString(part.String())
			}
		}
		hasText = full.Len() > 0
		emit(Update{"replace", full.String()})
	}
	// После turn/steer движок может прервать сообщение без item/completed.
	// Сохраняем его место на случай, если итоговый текст всё же придёт позже.
	discardDrafts := func() {
		changed := false
		for _, part := range parts {
			if !part.closed {
				part.Reset()
				part.closed = true
				changed = true
			}
		}
		if changed {
			replace()
		}
	}
	message := func(key, text string, final bool) {
		if previous[key] || (async[key] && !final) {
			return
		}
		part := parts[key]
		if part != nil && final {
			part.closed = true
		}
		if text == "" || (part != nil && part.closed && !final) {
			return
		}
		if part == nil {
			part = &messagePart{closed: final}
			parts[key] = part
			order = append(order, key)
			part.WriteString(text)
			if hasText {
				text = "\n\n" + text
			}
			hasText = true
			emit(Update{"delta", text})
			return
		}
		if final {
			if part.String() == text {
				return
			}
			part.Reset()
		}
		part.WriteString(text)
		if !final && order[len(order)-1] == key {
			emit(Update{"delta", text})
			return
		}
		replace()
	}
	// У вопроса есть собственный блок. Повтор событий в turn/completed
	// не должен дублировать ни его, ни уже показанное вступление.
	showQuestion := func(id string, update Update) {
		if part := parts[id]; part != nil && part.Len() > 0 {
			part.Reset()
			replace()
		}
		for _, key := range order {
			previous[key] = true
		}
		previous[id] = true
		clear(parts)
		order = nil
		hasText = false
		emit(update)
	}
	finishMessage := func(item Item) {
		if previous[item.ID] {
			return
		}
		if len(item.questions()) == 0 {
			message(item.ID, item.Text, true)
			return
		}
		showQuestion(item.ID, item.questionUpdate())
	}
	var waiting *pendingInput
	var replies <-chan [][]string
	closeQuestion := func(answers [][]string) {
		if waiting != nil {
			b.closeInput(waiting, answers, emit)
			waiting, replies = nil, nil
		}
	}
	defer closeQuestion(nil)
	running := map[string]string{}
	completed := map[string]bool{}
	for {
		select {
		case <-tick:
			if len(running) > 0 && ctx.Err() == nil {
				watch.refresh(ctx, b.owner, emit)
			}
		case <-cancel:
			cancel = nil
			closeQuestion(nil)
			timeout, stop := context.WithTimeout(context.Background(), 5*time.Second)
			err := c.Interrupt(timeout, id, turn)
			stop()
			if err != nil {
				return err
			}
			interrupt = time.After(5 * time.Second)
		case <-interrupt:
			// Таймаут остановки одной беседы не должен завершать соседние.
			c.mu.Lock()
			alone := len(c.routes) <= 1
			c.mu.Unlock()
			if alone {
				c.stop()
			}
			return context.Canceled
		case <-c.done:
			return ErrDisconnected
		case answers := <-replies:
			if ctx.Err() == nil {
				if err := c.send(ctx, waiting.response(answers)); err != nil {
					if ctx.Err() != nil {
						continue
					}
					return err
				}
				closeQuestion(answers)
			}
		case r := <-box.requests:
			allow := b != nil && b.approve(ctx, c.done, r, id, turn, emit)
			if err := c.send(context.Background(), approvalResult(r, allow)); err != nil {
				return err
			}
		case e := <-box.events:
			if e.Method == requestUserInput {
				var r envelope
				if json.Unmarshal(e.Params, &r) != nil || len(r.ID) == 0 || ctx.Err() != nil {
					continue
				}
				w, question := b.openInput(r, id, turn)
				if w == nil {
					if err := c.rejectInput(ctx, r.ID); err != nil && ctx.Err() == nil {
						return err
					}
					continue
				}
				waiting, replies = w, w.answers
				showQuestion(w.token, question)
				continue
			}
			var p struct {
				ThreadID, TurnID, ItemID, Delta string
				RequestID                       json.RawMessage
				Diff                            string
				Turn                            Turn
				Item                            Item
				AuthMode                        *string
			}
			if json.Unmarshal(e.Params, &p) != nil {
				continue
			}
			if e.Method == "account/updated" && p.AuthMode == nil {
				return ErrLogin
			}
			if p.ThreadID != id {
				continue
			}
			if e.Method == "serverRequest/resolved" && waiting != nil && string(p.RequestID) == string(waiting.id) {
				closeQuestion(nil)
				continue
			}
			if e.Method == "turn/completed" && p.Turn.ID == turn {
				switch p.Turn.Status {
				case "completed":
					for _, item := range p.Turn.Items {
						generations.observe(item, true)
						if b != nil {
							b.documents.observe(item)
						}
						if item.Type == "agentMessage" {
							finishMessage(item)
						}
					}
					return nil
				case "interrupted":
					return context.Canceled
				default:
					if p.Turn.Error != nil {
						switch string(p.Turn.Error.CodexErrorInfo) {
						case `"usageLimitExceeded"`:
							return ErrLimit
						case `"rateLimitExceeded"`:
							return errRate
						}
						return classify(p.Turn.Error.Message)
					}
					return ErrRequest
				}
			}
			if p.TurnID != turn {
				continue
			}
			switch e.Method {
			case "turn/diff/updated":
				if len(p.Diff) <= maxReview {
					emit(Update{"diff", p.Diff})
				}
			case "item/agentMessage/delta":
				message(p.ItemID, p.Delta, false)
			case "item/started", "item/completed":
				if p.Item.Type == "imageGeneration" {
					generations.observe(p.Item, e.Method == "item/completed")
					continue
				}
				if b != nil && e.Method == "item/completed" {
					b.documents.observe(p.Item)
				}
				if p.Item.Type == "userMessage" && e.Method == "item/completed" {
					discardDrafts()
					continue
				}
				if watch != nil && (p.Item.Type == "commandExecution" || p.Item.Type == "fileChange") {
					watch.observe(p.Item)
					if e.Method == "item/completed" && ctx.Err() == nil {
						watch.refresh(ctx, b.owner, emit)
					}
				}
				if p.Item.Type == "agentMessage" {
					if e.Method == "item/completed" {
						finishMessage(p.Item)
					} else if p.Item.Delivery == "async" {
						async[p.Item.ID] = true
					}
					continue
				}
				label := activity(p.Item)
				if label == "" || completed[p.Item.ID] {
					continue
				}
				if e.Method == "item/started" {
					running[p.Item.ID] = label
					emit(Update{"activity", label})
					continue
				}
				if p.Item.ID != "" {
					completed[p.Item.ID] = true
				}
				delete(running, p.Item.ID)
				if p.Item.Type == "fileChange" {
					p.Item.eachEdit(func(text string) { emit(Update{"action", text}) })
				} else if text := actionText(p.Item); text != "" {
					emit(Update{"action", text})
				}
				next := "Готовлю ответ"
				switch p.Item.Type {
				case "commandExecution", "fileChange", "webSearch", "mcpToolCall", "dynamicToolCall":
					next = "Анализирую результат"
				}
				for _, active := range running {
					next = active
					if strings.HasPrefix(active, "Выполняю команду") {
						break
					}
				}
				emit(Update{"activity", next})
			}
		}
	}
}
