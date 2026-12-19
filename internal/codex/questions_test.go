package codex

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
)

const tinyPNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="

func siteQuestions(*http.Request) params {
	return params{"type": "function_call", "name": "request_user_input_async", "id": "fc_test", "call_id": "call_test", "arguments": `{"questions":[{"title":"Какой сайт?","options":["Студия","Визитка"]},{"title":"Как назвать?"}]}`}
}

func TestImageOnly(t *testing.T) {
	images := []string{tinyPNG}
	if !validMessage("", images) || validMessage("  ", nil) || validMessage("", []string{"file:///a"}) || validMessage("", []string{tinyPNG, tinyPNG, tinyPNG, tinyPNG, tinyPNG}) {
		t.Fatal("Проверка вложений без текста")
	}
	parts := turnInput(" ", images, nil)
	if len(parts) != 1 || parts[0]["type"] != "image" || parts[0]["url"] != tinyPNG {
		t.Fatal("Ожидалось только изображение")
	}
}

func TestQuestionStream(t *testing.T) {
	c := &Client{events: make(chan notification, 10)}
	push := func(method string, v params) {
		v["threadId"], v["turnId"] = "thread", "turn"
		data, _ := json.Marshal(v)
		c.events <- notification{method, data}
	}
	intro := Item{ID: "first", Type: "agentMessage", Text: "Вступление"}
	q := Item{ID: "ask", Type: "agentMessage", Text: "Вопрос\n- Да", Delivery: "async", Questions: []app.Question{{Title: "Вопрос", Options: []string{"Да"}}}}
	end := Item{ID: "final", Type: "agentMessage", Text: "Итог"}
	push("item/completed", params{"item": intro})
	push("item/started", params{"item": q})
	push("item/agentMessage/delta", params{"itemId": q.ID, "delta": q.Text})
	push("item/completed", params{"item": q})
	push("item/completed", params{"item": end})
	push("turn/completed", params{"turn": Turn{ID: "turn", Status: "completed", Items: []Item{intro, q, end}}})
	var got []Update
	err := c.Stream(t.Context(), "thread", "turn", func(u Update) { got = append(got, u) })
	if err != nil || len(got) != 3 || got[0].Text != intro.Text || got[1].Kind != "question" || got[2].Text != end.Text {
		t.Fatal(got, err)
	}
	plain := q
	plain.Delivery = ""
	if len(plain.questions()) != 0 {
		t.Fatal("Обычный список принят за вопрос")
	}
}

func TestOfflineImageSteer(t *testing.T) {
	f := offline(t)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	c, id := f.open(t, ctx, "")
	turn, err := c.Begin(ctx, id, "test", "test")
	if err != nil {
		t.Fatal(err)
	}
	work, stop := context.WithCancel(ctx)
	defer stop()
	sent := false
	err = c.Stream(work, id, turn, func(u Update) {
		if !sent && u.Kind == "delta" {
			if err := c.Steer(ctx, id, turn, "", tinyPNG); err != nil {
				t.Error(err)
			}
			sent = true
			stop()
		}
	})
	if !sent || err != context.Canceled {
		t.Fatal("Дополнение снимком", sent, err)
	}
}

func TestOfflineQuestionAndImage(t *testing.T) {
	f := offlineWithTool(t, nil, func(r *http.Request) params {
		var body struct {
			Input []struct {
				Role    string
				Content []struct{ Type string }
			}
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
		}
		found := false
		for _, msg := range body.Input {
			for _, part := range msg.Content {
				if msg.Role == "user" && part.Type == "input_image" {
					found = true
				}
			}
		}
		if !found {
			t.Error("Снимок не дошёл до модели")
		}
		return siteQuestions(r)
	})
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	c, err := Dial(ctx, f.Config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(c.Close)
	id, err := c.thread(ctx, f.Directory, "", "gpt-6.3-astra", true)
	if err != nil {
		t.Fatal(err)
	}
	turn, err := c.startTurn(ctx, id, "", "gpt-6.3-astra", "", []string{tinyPNG}, nil, projectOptions{})
	if err != nil {
		t.Fatal(err)
	}
	var questions int
	var response strings.Builder
	err = c.Stream(ctx, id, turn, func(u Update) {
		switch u.Kind {
		case "question":
			var q app.Message
			if json.Unmarshal([]byte(u.Text), &q) != nil || len(q.Questions) != 2 || len(q.Questions[0].Options) != 2 {
				t.Error(u)
			}
			questions++
		case "replace":
			response.Reset()
			response.WriteString(u.Text)
		case "delta":
			response.WriteString(u.Text)
		}
	})
	if err != nil || questions != 1 || response.String() != "local answer" {
		t.Fatalf("Вопросов %d, ответ %q, ошибка %v", questions, response.String(), err)
	}
	page, err := c.History(ctx, id, "")
	if err != nil {
		t.Fatal(err)
	}
	msgs := messages(page)
	if len(msgs) != 3 || len(msgs[0].Images) != 1 || len(msgs[1].Questions) != 2 {
		t.Fatal("В истории пропал вопрос или снимок")
	}
	if preview := pageMessages(page, false); len(preview[0].Images) > 0 {
		t.Fatal("В текстовый просмотр попало вложение")
	}
}
