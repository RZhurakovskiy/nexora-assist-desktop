package codex

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"
)

func TestLogin(t *testing.T) {
	for _, bad := range []string{"http://auth.openai.com/oauth/x", "https://example.com/oauth/x", "https://auth.openai.com:8080/oauth/x", "https://name@auth.openai.com/oauth/x"} {
		if authURL(bad) {
			t.Fatal(bad)
		}
	}
	for _, cancelLogin := range []bool{false, true} {
		ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
		c := &Client{outgoing: make(chan params), events: make(chan notification, 2), pending: make(map[uint64]chan envelope), done: make(chan struct{})}
		completed := make(chan string, 1)
		go func() {
			for range 2 {
				select {
				case msg := <-c.outgoing:
					method := msg["method"].(string)
					raw := `{"loginId":"login","authUrl":"https://auth.openai.com/oauth/authorize"}`
					if method != "account/login/start" {
						completed <- method
						raw = `{"userId":"owner","account":{"type":"chatgpt","email":"a"}}`
					}
					c.mu.Lock()
					ch := c.pending[msg["id"].(uint64)]
					c.mu.Unlock()
					if ch != nil {
						ch <- envelope{Result: json.RawMessage(raw)}
					}
				case <-time.After(4 * time.Second):
					return
				}
			}
		}()
		got, err := c.Login(ctx, Identity{Owner: "owner"}, func(string) error {
			if cancelLogin {
				cancel()
				return nil
			}
			for _, raw := range []string{`{"loginId":"other","success":false}`, `{"loginId":"login","success":true}`} {
				c.events <- notification{"account/login/completed", json.RawMessage(raw)}
			}
			return nil
		})
		cancel()
		if cancelLogin {
			if !errors.Is(err, context.Canceled) || <-completed != "account/login/cancel" {
				t.Fatal(err)
			}
		} else if err != nil || got.Owner != "owner" || <-completed != "account/read" {
			t.Fatal(err)
		}
	}
	var a Account
	json.Unmarshal([]byte(`{"userId":"wrong","account":{"type":"chatgpt","email":"a"}}`), &a)
	if _, err := a.verify(Identity{Owner: "owner", Email: "a"}); err != ErrOwner {
		t.Fatal(err)
	}
}
func TestReconnect(t *testing.T) {
	cfg := config(t)
	for range 2 {
		c, err := Dial(t.Context(), cfg)
		if err != nil {
			t.Fatal(err)
		}
		_, err = c.Account(t.Context(), Identity{})
		c.Close()
		if err != ErrLogin {
			t.Fatal(err)
		}
	}
}

func TestAccountDisplayName(t *testing.T) {
	for raw, name := range map[string]string{
		`{"type":"chatgpt","displayName":" Анна  Р. ","workspaceName":"Группа"}`: "Анна Р.",
		`{"type":"chatgpt","workspaceName":"Мой отдел"}`:                         "Мой отдел",
		`{"type":"chatgpt","workspaceName":"Personal"}`:                          "",
	} {
		a := Account{UserID: "one"}
		if err := json.Unmarshal([]byte(raw), &a.Account); err != nil {
			t.Fatal(err)
		}
		got, err := a.verify(Identity{Owner: "one"})
		if err != nil || got.Name != name {
			t.Fatal(got, err)
		}
	}
}

func TestCatalog(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	c := &Client{outgoing: make(chan params), pending: make(map[uint64]chan envelope), done: make(chan struct{})}
	go func() {
		for _, raw := range []string{`{"data":[{"model":"hidden","hidden":true}],"nextCursor":"page2"}`, `{"data":[{"model":"test","isDefault":true}]}`, `{"rateLimitsByLimitId":{"codex":{"primary":{"usedPercent":35}}}}`, `{}`} {
			select {
			case msg := <-c.outgoing:
				c.mu.Lock()
				ch := c.pending[msg["id"].(uint64)]
				c.mu.Unlock()
				if ch != nil {
					ch <- envelope{Result: json.RawMessage(raw)}
				}
			case <-ctx.Done():
				return
			}
		}
	}()
	models, err := c.Models(ctx)
	if err != nil || len(models) != 1 || models[0].Model != "test" {
		t.Fatal(err)
	}
	limits, err := c.Limits(ctx)
	if err != nil || limits.Primary == nil || limits.Primary.UsedPercent == nil || *limits.Primary.UsedPercent != 35 {
		t.Fatal(err)
	}
	if err = c.Logout(ctx); err != nil {
		t.Fatal(err)
	}
}

func TestRollingLimits(t *testing.T) {
	var got []Limits
	c := Client{onLimits: func(l Limits) { got = append(got, l) }}
	for _, data := range []string{
		`{"rateLimits":{"limitId":"other","primary":{"usedPercent":70}}}`,
		`{"rateLimits":{}}`,
		`{"rateLimits":{"limitId":"codex","secondary":{"usedPercent":0,"windowDurationMins":10080,"resetsAt":1234}}}`,
	} {
		c.updateLimits(json.RawMessage(data))
	}
	if len(got) != 1 || got[0].Primary != nil || got[0].Secondary == nil {
		t.Fatal(got)
	}
	w := got[0].Secondary
	if w.Minutes != 10080 || w.ResetsAt != 1234 || w.UsedPercent == nil || *w.UsedPercent != 0 {
		t.Fatal(w)
	}
}
