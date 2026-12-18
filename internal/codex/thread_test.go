package codex

import (
	"context"
	"encoding/json"
	"slices"
	"testing"
	"time"
)

func TestStream(t *testing.T) {
	c := &Client{events: make(chan notification, 6)}
	for _, msg := range []struct{ method, body string }{
		{"item/agentMessage/delta", `{"threadId":"other","turnId":"t","delta":"bad"}`},
		{"turn/completed", `{"threadId":"a","turn":{"id":"old","status":"failed"}}`},
		{"item/agentMessage/delta", `{"threadId":"a","turnId":"t","delta":"ok","itemId":"x"}`},
		{"item/completed", `{"threadId":"a","turnId":"t","item":{"id":"x","type":"agentMessage","text":"ok"}}`},
		{"turn/completed", `{"threadId":"a","turn":{"id":"t","status":"completed"}}`},
	} {
		c.events <- notification{msg.method, json.RawMessage(msg.body)}
	}
	ctx, cancel := context.WithTimeout(t.Context(), time.Second)
	defer cancel()
	text := ""
	err := c.Stream(ctx, "a", "t", func(u Update) { text += u.Text })
	if err != nil || text != "ok" {
		t.Fatal(text, err)
	}
}

func followUpStream() (*Client, func(string, params)) {
	c := &Client{events: make(chan notification, 16)}
	push := func(method string, p params) {
		p["threadId"], p["turnId"] = "a", "t"
		data, _ := json.Marshal(p)
		c.events <- notification{method, data}
	}
	return c, push
}

func TestStreamAfterFollowUp(t *testing.T) {
	c, push := followUpStream()
	push("item/agentMessage/delta", params{"itemId": "x", "delta": "1. Один\n2. «там да"})
	push("item/completed", params{"item": Item{ID: "u", Type: "userMessage"}})
	push("item/agentMessage/delta", params{"itemId": "y", "delta": "Дальше"})
	push("item/completed", params{"item": Item{ID: "x", Type: "agentMessage", Text: "1. Один\n2. «там дальше»"}})
	push("item/completed", params{"item": Item{ID: "y", Type: "agentMessage"}})
	push("turn/completed", params{"turn": Turn{ID: "t", Status: "completed", Items: []Item{{ID: "y", Type: "agentMessage", Text: "Дальше."}}}})
	var text string
	err := c.Stream(t.Context(), "a", "t", func(u Update) {
		if u.Kind == "replace" {
			text = u.Text
		} else if u.Kind == "delta" {
			text += u.Text
		}
	})
	if err != nil || text != "1. Один\n2. «там дальше»\n\nДальше." {
		t.Fatal(err, text)
	}
}

func TestStreamRepeatedFollowUps(t *testing.T) {
	c, push := followUpStream()
	push("item/agentMessage/delta", params{"itemId": "intro", "delta": "Проверил папку."})
	push("item/completed", params{"item": Item{ID: "intro", Type: "agentMessage", Text: "Проверил папку."}})
	for _, key := range []string{"x", "y"} {
		push("item/agentMessage/delta", params{"itemId": key, "delta": "Предлага"})
		push("item/completed", params{"item": Item{ID: "u" + key, Type: "userMessage"}})
		push("item/agentMessage/delta", params{"itemId": key, "delta": "ю"})
	}
	push("turn/completed", params{"turn": Turn{ID: "t", Status: "completed", Items: []Item{{ID: "z", Type: "agentMessage", Text: "Готово."}}}})
	var got []Update
	err := c.Stream(t.Context(), "a", "t", func(u Update) { got = append(got, u) })
	want := []Update{
		{"delta", "Проверил папку."},
		{"delta", "\n\nПредлага"}, {"replace", "Проверил папку."},
		{"delta", "\n\nПредлага"}, {"replace", "Проверил папку."},
		{"delta", "\n\nГотово."},
	}
	if err != nil || !slices.Equal(got, want) {
		t.Fatal(got, err)
	}
}

func TestCommandReplyMarkdown(t *testing.T) {
	const block = "```powershell\nPS> Get-Date\n15 декабря\n```"
	for _, streamed := range []bool{false, true} {
		c := &Client{events: make(chan notification, 10)}
		push := func(method string, p params) {
			p["threadId"], p["turnId"] = "a", "t"
			data, _ := json.Marshal(p)
			c.events <- notification{method, data}
		}
		push("item/agentMessage/delta", params{"itemId": "intro", "delta": "Покажу "})
		push("item/agentMessage/delta", params{"itemId": "intro", "delta": "вывод."})
		push("item/completed", params{"item": Item{ID: "cmd", Type: "commandExecution", Command: "Get-Date"}})
		if streamed {
			push("item/agentMessage/delta", params{"itemId": "result", "delta": block})
		}
		push("item/completed", params{"item": Item{ID: "result", Type: "agentMessage", Text: block}})
		push("turn/completed", params{"turn": Turn{ID: "t", Status: "completed"}})
		var text string
		err := c.Stream(t.Context(), "a", "t", func(u Update) {
			if u.Kind == "delta" {
				text += u.Text
			}
		})
		if err != nil || text != "Покажу вывод.\n\n"+block {
			t.Fatalf("%v: %q", err, text)
		}
	}
}

func TestStreamActivity(t *testing.T) {
	c := &Client{events: make(chan notification, 20)}
	item := func(method, id, kind string) {
		data, _ := json.Marshal(params{"threadId": "a", "turnId": "t", "item": params{"type": kind, "id": id, "command": "go test", "aggregatedOutput": "ok", "text": "hidden"}})
		c.events <- notification{method, data}
	}
	for _, kind := range []string{"userMessage", "unknown", "reasoning", "commandExecution"} {
		item("item/started", kind, kind)
		item("item/completed", kind, kind)
	}
	item("item/completed", "commandExecution", "commandExecution")
	c.events <- notification{"turn/completed", json.RawMessage(`{"threadId":"a","turn":{"id":"t","status":"completed"}}`)}
	var got []Update
	err := c.Stream(t.Context(), "a", "t", func(u Update) { got = append(got, u) })
	want := []Update{
		{"activity", "Обдумываю ответ"},
		{"activity", "Готовлю ответ"},
		{"activity", "Выполняю команду\ngo test"},
		{"action", "Команда · go test\nok"},
		{"activity", "Анализирую результат"},
	}
	if err != nil || !slices.Equal(got, want) {
		t.Fatal(got, err)
	}
}

func TestTurnLimitErrors(t *testing.T) {
	for kind, want := range map[string]error{"usageLimitExceeded": ErrLimit, "rateLimitExceeded": errRate, "contextWindowExceeded": ErrRequest} {
		c, push := followUpStream()
		push("turn/completed", params{"turn": params{"id": "t", "status": "failed", "error": params{"message": "context limit", "codexErrorInfo": kind}}})
		if got := c.Stream(t.Context(), "a", "t", func(Update) {}); got != want {
			t.Fatal(kind, got)
		}
	}
}

func TestHistoryFileChanges(t *testing.T) {
	var page Page
	if err := json.Unmarshal([]byte(`{"data":[{"id":"second","items":[
	{"id":"f2","type":"fileChange","status":"failed","changes":[{"path":"ignored.txt","diff":"bad"}]},
	{"id":"f3","type":"fileChange","status":"completed","changes":[{"path":"main.go","diff":"@@ -0,0 +1 @@\n+package main"},{"path":"doc.txt","diff":"@@ -0,0 +1 @@\n+ok"}]},
	{"id":"m2","type":"agentMessage","text":"Готово"}]},
	{"id":"first","items":[{"id":"m1","type":"agentMessage","text":"План"}]}]}`), &page); err != nil {
		t.Fatal(err)
	}
	got := messages(page)
	if len(got) != 2 || len(got[0].Actions) != 0 || len(got[1].Actions) != 2 || got[1].Actions[0] != "main.go\n@@ -0,0 +1 @@\n+package main\n" {
		t.Fatal(got)
	}
	if len(pageMessages(page, false)[1].Actions) != 0 {
		t.Fatal("патч в предпросмотре истории")
	}
}

func TestLiveFileChanges(t *testing.T) {
	c, push := followUpStream()
	push("item/completed", params{"item": params{"type": "fileChange", "id": "e", "status": "completed", "changes": []params{
		{"path": "new.txt", "kind": params{"type": "add"}, "diff": "one\ntwo\n"},
		{"path": "old.txt", "kind": params{"type": "delete"}, "diff": "old"},
	}}})
	push("item/completed", params{"item": params{"type": "fileChange", "id": "bad", "status": "declined", "changes": []params{{"path": "ignored.txt", "diff": "bad"}}}})
	push("turn/completed", params{"turn": params{"id": "t", "status": "completed"}})
	var edits []string
	err := c.Stream(t.Context(), "a", "t", func(u Update) {
		if u.Kind == "action" {
			edits = append(edits, u.Text)
		}
	})
	if err != nil || !slices.Equal(edits, []string{"new.txt\n@@ -0,0 +1,2 @@\n+one\n+two\n", "old.txt\n@@ -1,1 +0,0 @@\n-old\n"}) {
		t.Fatal(edits, err)
	}
}

func TestReasons(t *testing.T) {
	for message, want := range map[string]error{"401 Unauthorized": ErrLogin, "usage limit exceeded": ErrLimit, "model not found": ErrModel, "internal": ErrRequest} {
		if classify(message) != want {
			t.Fatal(message)
		}
	}
	c := &Client{events: make(chan notification, 1)}
	c.events <- notification{"account/updated", json.RawMessage(`{"authMode":null}`)}
	if err := c.Stream(t.Context(), "a", "t", func(Update) {}); err != ErrLogin {
		t.Fatal(err)
	}
}
