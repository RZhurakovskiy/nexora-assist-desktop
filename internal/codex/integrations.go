package codex

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"
)

// Only expose display fields. Configs and tool errors may contain credentials.
type Integration struct {
	Name     string   `json:"name"`
	Address  string   `json:"address"`
	Enabled  bool     `json:"enabled"`
	Status   string   `json:"status"`
	Tools    []string `json:"tools"`
	Approval string   `json:"approval"`
}
type IntegrationChange struct {
	Action   string   `json:"action"`
	Name     string   `json:"name"`
	URL      string   `json:"url"`
	Command  string   `json:"command"`
	Args     []string `json:"args"`
	TokenEnv string   `json:"tokenEnv"`
	Approval string   `json:"approval"`
}
type serverConfig struct {
	OAuth    oauthRegistration
	URL      string
	Command  string
	Enabled  *bool
	Approval string `json:"default_tools_approval_mode"`
}

var serverName = regexp.MustCompile("^[a-zA-Z0-9_-]{1,64}$")
var tokenName = regexp.MustCompile("^[A-Za-z_][A-Za-z0-9_]{0,127}$")
var invalidServer = errors.New("Проверьте имя, адрес сервера и параметры доступа.")

func serverURL(raw string) *url.URL {
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" || u.User != nil || u.Fragment != "" {
		return nil
	}
	if u.Scheme == "https" || (u.Scheme == "http" && (u.Hostname() == "localhost" || net.ParseIP(u.Hostname()).IsLoopback())) {
		return u
	}
	return nil
}

func (in IntegrationChange) config() (params, error) {
	if in.Approval != "prompt" && in.Approval != "writes" {
		return nil, invalidServer
	}
	v := params{"default_tools_approval_mode": in.Approval}
	if in.Command != "" {
		if in.URL != "" || in.TokenEnv != "" || strings.TrimSpace(in.Command) == "" || strings.ContainsAny(in.Command, "\x00\r\n") {
			return nil, invalidServer
		}
		v["command"] = in.Command
		if len(in.Args) > 0 {
			v["args"] = in.Args
		}
	} else {
		if serverURL(in.URL) == nil || len(in.Args) > 0 {
			return nil, invalidServer
		}
		v["url"] = in.URL
		if in.TokenEnv != "" {
			if !tokenName.MatchString(in.TokenEnv) {
				return nil, invalidServer
			}
			v["bearer_token_env_var"] = in.TokenEnv
		}
	}
	return v, nil
}

func (a *Accounts) Integrations(owner string, in IntegrationChange) ([]Integration, error) {
	b, err := a.session(owner)
	if err != nil {
		return nil, err
	}
	ctx, err := b.control(in.Action == "list")
	if err != nil {
		return nil, err
	}
	defer b.release()
	if b.client == nil {
		return nil, ErrDisconnected
	}
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	return b.client.integrations(ctx, in, b.open)
}

func (c *Client) servers(ctx context.Context) (map[string]serverConfig, error) {
	var response struct {
		Config struct {
			Servers map[string]serverConfig `json:"mcp_servers"`
		}
	}
	err := c.call(ctx, "config/read", params{}, &response)
	return response.Config.Servers, err
}

func (c *Client) integrations(ctx context.Context, in IntegrationChange, open func(string) error) ([]Integration, error) {
	servers, err := c.servers(ctx)
	if err != nil {
		return nil, err
	}
	if in.Action != "list" {
		if !serverName.MatchString(in.Name) {
			return nil, invalidServer
		}
		old, exists := servers[in.Name]
		if in.Action == "add" && exists {
			return nil, errors.New("Это имя уже используется.")
		}
		if in.Action != "add" && !exists {
			return nil, invalidServer
		}
		path := "mcp_servers." + in.Name
		var value any
		switch in.Action {
		case "login":
			if serverURL(old.URL) == nil {
				return nil, invalidServer
			}
			if old.URL == youGileURL && open != nil {
				return nil, c.youGileLogin(ctx, in.Name, old.OAuth, open)
			}
			var r struct{ AuthorizationURL string }
			if err = c.call(ctx, "mcpServer/oauth/login", params{"name": in.Name}, &r); err != nil {
				return nil, errors.New("Вход через OAuth недоступен. Проверьте адрес и способ авторизации.")
			}
			if serverURL(r.AuthorizationURL) == nil || open == nil {
				return nil, invalidServer
			}
			return nil, open(r.AuthorizationURL)
		case "add":
			value, err = in.config()
			if err != nil {
				return nil, err
			}
		case "enable", "disable":
			path += ".enabled"
			value = in.Action == "enable"
		case "remove": // A null replacement deletes only this server.
		default:
			return nil, invalidServer
		}
		var result struct{ Status string }
		if err = c.call(ctx, "config/value/write", params{"keyPath": path, "value": value, "mergeStrategy": "replace"}, &result); err != nil {
			return nil, err
		}
		if result.Status != "ok" {
			return nil, errors.New("Настройку переопределяет другой источник. Обновите список.")
		}
		if err = c.call(ctx, "config/mcpServer/reload", params{}, nil); err != nil {
			return nil, errors.New("Настройки сохранены. Для применения перезапустите приложение.")
		}
		servers, err = c.servers(ctx)
		if err != nil {
			return nil, err
		}
	}
	entries := map[string]*Integration{}
	for name, s := range servers {
		address := "stdio"
		if u := serverURL(s.URL); u != nil {
			address = u.Host
		}
		enabled := s.Enabled == nil || *s.Enabled
		status := "disabled"
		if enabled {
			status = "pending"
		}
		entries[name] = &Integration{Name: name, Address: address, Enabled: enabled, Status: status, Tools: []string{}, Approval: s.Approval}
	}
	out := []Integration{}
	if len(entries) == 0 {
		return out, nil
	}
	var cursor string
	for {
		var page struct {
			Data []struct {
				Name, AuthStatus, ToolsError string
				Tools                        map[string]json.RawMessage
			}
			NextCursor string
		}
		p := params{}
		if cursor != "" {
			p["cursor"] = cursor
		}
		if err = c.call(ctx, "mcpServerStatus/list", p, &page); err != nil {
			return nil, err
		}
		for _, s := range page.Data {
			item := entries[s.Name]
			if item == nil || !item.Enabled {
				continue
			}
			switch {
			case s.AuthStatus == "notLoggedIn":
				item.Status = "login"
			case s.ToolsError != "":
				item.Status = "error"
			default:
				item.Status = "ready"
				for name := range s.Tools {
					item.Tools = append(item.Tools, name)
				}
				sort.Strings(item.Tools)
			}
		}
		cursor = page.NextCursor
		if cursor == "" {
			break
		}
	}
	for _, e := range entries {
		out = append(out, *e)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out, nil
}
