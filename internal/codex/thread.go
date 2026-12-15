package codex

import (
	"context"
	"encoding/json"
	"strings"
	"time"
)

type Thread struct {
	ID      string `json:"id"`
	Preview string `json:"preview"`
	Cwd     string `json:"-"`
}
type ThreadPage struct {
	Data       []Thread `json:"data"`
	NextCursor string   `json:"nextCursor"`
}
type Item struct {
	Cwd              string
	Command          string
	AggregatedOutput string
	Changes          []struct{ Path, Diff string }

	ID      string                        `json:"id"`
	Type    string                        `json:"type"`
	Text    string                        `json:"text"`
	Content []struct{ Type, Text string } `json:"content"`
}
type Turn struct {
	ID     string                    `json:"id"`
	Status string                    `json:"status"`
	Items  []Item                    `json:"items"`
	Error  *struct{ Message string } `json:"error"`
}
type Page struct {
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
	p := params{"sandbox": "workspace-write", "approvalPolicy": "on-request", "cwd": sandboxPath(dir)}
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
	return page, err
}
func input(text string) []params {
	return []params{{"type": "text", "text": text, "text_elements": []string{}}}
}
func (c *Client) Begin(ctx context.Context, id, text, model string) (string, error) {
	return c.startTurn(ctx, id, text, model, "", nil, nil, projectOptions{})
}
func (c *Client) startTurn(ctx context.Context, id, text, model, effort string, images []string, extra []string, project projectOptions) (string, error) {
	parts := input(text)
	for _, part := range extra {
		parts = append(parts, input(part)...)
	}
	for _, url := range images {
		parts = append(parts, params{"type": "image", "url": url})
	}
	p := project.turnParams(id, parts)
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
func (c *Client) Steer(ctx context.Context, id, turn, text string) error {
	return c.call(ctx, "turn/steer", params{"threadId": id, "expectedTurnId": turn, "input": input(text)}, nil)
}
func (c *Client) Interrupt(ctx context.Context, id, turn string) error {
	return c.call(ctx, "turn/interrupt", params{"threadId": id, "turnId": turn}, nil)
}

type Update struct{ Kind, Text string }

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
func (c *Client) stream(ctx context.Context, id, turn string, b *Bridge, watch *discovery, emit func(Update)) error {
	var tick <-chan time.Time
	if watch != nil {
		timer := time.NewTicker(time.Second)
		defer timer.Stop()
		tick = timer.C
	}
	var interrupt <-chan time.Time
	cancel := ctx.Done()
	// После дополнения итоговый текст может исправить уже показанный фрагмент.
	parts := make(map[string]*strings.Builder)
	var order []string
	message := func(key, text string, final bool) {
		if text == "" {
			return
		}
		part := parts[key]
		if part == nil {
			part = &strings.Builder{}
			parts[key] = part
			order = append(order, key)
			part.WriteString(text)
			if len(order) > 1 {
				text = "\n\n" + text
			}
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
		var full strings.Builder
		for i, k := range order {
			if i > 0 {
				full.WriteString("\n\n")
			}
			full.WriteString(parts[k].String())
		}
		emit(Update{"replace", full.String()})
	}
	running := map[string]string{}
	completed := map[string]bool{}
	for {
		select {
		case <-tick:
			if len(running) > 0 && ctx.Err() == nil {
				watch.refresh(ctx, b, emit)
			}
		case <-cancel:
			cancel = nil
			timeout, stop := context.WithTimeout(context.Background(), 5*time.Second)
			err := c.Interrupt(timeout, id, turn)
			stop()
			if err != nil {
				return err
			}
			interrupt = time.After(5 * time.Second)
		case <-interrupt:
			c.stop()
			return context.Canceled
		case <-c.done:
			return ErrDisconnected
		case r := <-c.requests:
			allow := b != nil && b.approve(ctx, c.done, r, id, turn, emit)
			if err := c.send(context.Background(), decision(r.ID, allow)); err != nil {
				return err
			}
		case e := <-c.events:
			var p struct {
				ThreadID, TurnID, ItemID, Delta string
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
			if e.Method == "turn/completed" && p.Turn.ID == turn {
				switch p.Turn.Status {
				case "completed":
					for _, item := range p.Turn.Items {
						if item.Type == "agentMessage" {
							message(item.ID, item.Text, true)
						}
					}
					return nil
				case "interrupted":
					return context.Canceled
				default:
					if p.Turn.Error != nil {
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
				if watch != nil && (p.Item.Type == "commandExecution" || p.Item.Type == "fileChange") {
					watch.observe(p.Item)
					if e.Method == "item/completed" && ctx.Err() == nil {
						watch.refresh(ctx, b, emit)
					}
				}
				if p.Item.Type == "agentMessage" {
					if e.Method == "item/completed" {
						message(p.Item.ID, p.Item.Text, true)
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
					for _, change := range p.Item.Changes {
						one := p.Item
						one.Changes = []struct{ Path, Diff string }{change}
						emit(Update{"action", actionText(one)})
					}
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
