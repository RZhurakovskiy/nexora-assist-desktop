package codex

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"strings"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
)

var ErrOwner = errors.New("Аккаунт не совпадает с владельцем профиля.")
var ErrBrowser = errors.New("Не удалось открыть безопасную страницу входа.")

type Identity struct{ Owner, Email, Name string }
type Account struct {
	UserID  string
	Account *struct{ Type, Email, PlanType, WorkspaceName, DisplayName, Name string }
}
type Model struct {
	Efforts []struct {
		Level string `json:"reasoningEffort"`
	} `json:"supportedReasoningEfforts"`
	Model     string `json:"model"`
	IsDefault bool   `json:"isDefault"`
	Hidden    bool   `json:"hidden"`
}
type Limits = app.Limits

func Dial(ctx context.Context, cfg Config) (*Client, error) {
	c, err := connect(cfg)
	if err != nil {
		return nil, err
	}
	err = c.call(ctx, "initialize", params{"clientInfo": params{"name": "nexora-assist", "title": "Nexora Assist", "version": "0.1.0"}, "capabilities": params{"experimentalApi": true}}, nil)
	if err == nil {
		err = c.send(ctx, params{"method": "initialized"})
	}
	if err != nil {
		c.Close()
		return nil, err
	}
	return c, nil
}
func (a Account) verify(want Identity) (Identity, error) {
	if a.Account == nil || a.Account.Type != "chatgpt" {
		return Identity{}, ErrLogin
	}
	got := Identity{Owner: a.UserID, Email: a.Account.Email}
	if got == (Identity{}) || want.Owner != "" && want.Owner != got.Owner || want.Owner == "" && want.Email != "" && want.Email != got.Email {
		return Identity{}, ErrOwner
	}
	for _, name := range []string{a.Account.DisplayName, a.Account.Name, a.Account.WorkspaceName} {
		name = strings.Join(strings.Fields(name), " ")
		if name != "" && !strings.Contains(name, "@") && !strings.EqualFold(name, "Personal") && !strings.EqualFold(name, "Личное") && len([]rune(name)) <= 128 {
			got.Name = name
			break
		}
	}
	return got, nil
}
func (c *Client) Account(ctx context.Context, want Identity) (Identity, error) {
	var a Account
	if err := c.call(ctx, "account/read", params{"refreshToken": false}, &a); err != nil {
		return Identity{}, err
	}
	return a.verify(want)
}
func (c *Client) Logout(ctx context.Context) error {
	return c.call(ctx, "account/logout", params{}, nil)
}
func authURL(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && u.Host == "auth.openai.com" && u.User == nil && len(u.Path) > 7 && u.Path[:7] == "/oauth/"
}

// Вход завершается только после подтверждения того же loginId и проверки владельца.
func (c *Client) Login(ctx context.Context, want Identity, open func(string) error) (Identity, error) {
	var start struct{ LoginID, AuthURL string }
	if err := c.call(ctx, "account/login/start", params{"type": "chatgpt"}, &start); err != nil {
		return Identity{}, err
	}
	if start.LoginID == "" {
		return Identity{}, ErrLogin
	}
	pending := true
	defer func() {
		if pending {
			cleanup, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			c.call(cleanup, "account/login/cancel", params{"loginId": start.LoginID}, nil)
		}
	}()
	if ctx.Err() != nil {
		return Identity{}, ctx.Err()
	}
	if !authURL(start.AuthURL) || open(start.AuthURL) != nil {
		return Identity{}, ErrBrowser
	}
	for {
		select {
		case <-ctx.Done():
			return Identity{}, ctx.Err()
		case <-c.done:
			return Identity{}, ErrDisconnected
		case e := <-c.events:
			var result struct {
				LoginID string
				Success bool
			}
			if e.Method != "account/login/completed" || json.Unmarshal(e.Params, &result) != nil || result.LoginID != start.LoginID {
				continue
			}
			pending = false
			if !result.Success {
				return Identity{}, ErrLogin
			}
			id, err := c.Account(ctx, want)
			if err == ErrOwner {
				c.Logout(ctx)
			}
			return id, err
		}
	}
}
func (c *Client) Models(ctx context.Context) ([]Model, error) {
	var list []Model
	cursor := ""
	for {
		p := params{}
		if cursor != "" {
			p["cursor"] = cursor
		}
		var result struct {
			Data       []Model
			NextCursor string
		}
		if err := c.call(ctx, "model/list", p, &result); err != nil {
			return nil, err
		}
		for _, m := range result.Data {
			if m.Model != "" && !m.Hidden {
				list = append(list, m)
			}
		}
		if result.NextCursor == "" {
			break
		}
		if result.NextCursor == cursor {
			return nil, ErrRequest
		}
		cursor = result.NextCursor
	}
	if len(list) == 0 {
		return nil, ErrModel
	}
	return list, nil
}
func (c *Client) Limits(ctx context.Context) (Limits, error) {
	var r struct {
		RateLimits          Limits
		RateLimitsByLimitID map[string]Limits
	}
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	err := c.call(ctx, "account/rateLimits/read", params{}, &r)
	if limit, ok := r.RateLimitsByLimitID["codex"]; ok {
		return limit, err
	}
	return r.RateLimits, err
}
