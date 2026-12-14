package codex

import (
	"context"
	"encoding/json"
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
