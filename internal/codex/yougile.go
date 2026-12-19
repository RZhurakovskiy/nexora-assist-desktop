package codex

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/locales"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"time"
)

const youGileURL = "https://ru.yougile.com/data/ai/mcp"
const youGileOrigin = "https://ru.yougile.com"

type oauthRegistration struct {
	ClientID    string `json:"client_id"`
	CallbackURL string `json:"callback_url"`
	Port        int    `json:"callback_port"`
}

var loginUnavailable = errors.New("Не удалось начать вход в YouGile. Проверьте соединение и повторите попытку.")

// Match the per-server redirect path used by the bundled MCP client.
func callbackPath() string {
	digest := sha256.Sum256([]byte(youGileURL))
	return "/callback/" + base64.RawURLEncoding.EncodeToString(digest[:9])
}

func registerYouGile(ctx context.Context, address string) (oauthRegistration, error) {
	var reg oauthRegistration
	reg.CallbackURL = "http://" + address + callbackPath()
	local, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return reg, loginUnavailable
	}
	defer local.Close()
	reg.Port = local.Addr().(*net.TCPAddr).Port
	data, _ := json.Marshal(params{"client_name": "Nexora Code", "redirect_uris": []string{reg.CallbackURL}, "token_endpoint_auth_method": "none", "grant_types": []string{"authorization_code", "refresh_token"}, "response_types": []string{"code"}})
	req, err := http.NewRequestWithContext(ctx, "POST", youGileOrigin+"/data/oauth/register", bytes.NewReader(data))
	if err != nil {
		return reg, loginUnavailable
	}
	req.Header.Set("Content-Type", "application/json")
	cli := http.Client{Timeout: 10 * time.Second, CheckRedirect: noRedirect}
	resp, err := cli.Do(req)
	if err != nil {
		return reg, loginUnavailable
	}
	defer resp.Body.Close()
	var reply struct {
		ID string `json:"client_id"`
	}
	if resp.StatusCode/100 != 2 || json.NewDecoder(io.LimitReader(resp.Body, 65536)).Decode(&reply) != nil || reply.ID == "" {
		return reg, loginUnavailable
	}
	reg.ClientID = reply.ID
	return reg, nil
}

func noRedirect(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

// Codex retains the PKCE verifier, token exchange and credential storage.
// The browser sees a localized page only after the matching completion event.
func (c *Client) youGileLogin(ctx context.Context, name string, reg oauthRegistration, open func(string) error) error {
	address := "127.0.0.1:0"
	if reg.ClientID != "" {
		u, err := url.Parse(reg.CallbackURL)
		if err != nil || u.Hostname() != "127.0.0.1" || u.Path != callbackPath() || u.Port() == "" || reg.Port <= 0 || reg.Port > 65535 {
			return loginUnavailable
		}
		address = u.Host
	}
	listener, err := net.Listen("tcp4", address)
	if err != nil {
		return errors.New("Порт входа YouGile занят. Повторите попытку позже.")
	}
	defer func() {
		if listener != nil {
			listener.Close()
		}
	}()
	if reg.ClientID == "" {
		reg, err = registerYouGile(ctx, listener.Addr().String())
		if err != nil {
			return err
		}
		var result struct{ Status string }
		if err = c.call(ctx, "config/value/write", params{"keyPath": "mcp_servers." + name + ".oauth", "value": reg, "mergeStrategy": "replace"}, &result); err != nil || result.Status != "ok" {
			return loginUnavailable
		}
		if err = c.call(ctx, "config/mcpServer/reload", params{}, nil); err != nil {
			return loginUnavailable
		}
	}
	var r struct{ AuthorizationURL, LoginID string }
	if err = c.call(ctx, "mcpServer/oauth/login", params{"name": name, "timeoutSecs": 300}, &r); err != nil {
		return loginUnavailable
	}
	u := serverURL(r.AuthorizationURL)
	if u == nil || u.Scheme+"://"+u.Host != youGileOrigin || u.Query().Get("redirect_uri") != reg.CallbackURL || u.Query().Get("client_id") != reg.ClientID || u.Query().Get("state") == "" || r.LoginID == "" {
		return loginUnavailable
	}
	result := make(chan bool, 1)
	c.mu.Lock()
	if c.logins == nil {
		c.logins = map[string]chan bool{}
	}
	c.logins[r.LoginID] = result
	c.mu.Unlock()
	handler := callbackHandler(listener.Addr().String(), reg.Port, u.Query().Get("state"), result)
	srv := &http.Server{Handler: handler, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 35 * time.Second, MaxHeaderBytes: 16384}
	go srv.Serve(listener)
	listener = nil
	go func() {
		select {
		case <-c.done:
		case <-time.After(5 * time.Minute):
		case <-handler.finished:
		}
		shutdown, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		srv.Shutdown(shutdown)
		c.mu.Lock()
		delete(c.logins, r.LoginID)
		c.mu.Unlock()
	}()
	if err = open(r.AuthorizationURL); err != nil {
		srv.Close()
	}
	return err
}

type loginHandler struct {
	http.Handler
	finished chan struct{}
}

func callbackHandler(host string, port int, state string, result <-chan bool) *loginHandler {
	done := make(chan struct{}, 1)
	once := make(chan struct{}, 1)
	handle := func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'")
		q := r.URL.Query()
		if r.Method != "GET" || r.Host != host || r.URL.Path != callbackPath() || state == "" || q.Get("state") != state || len(q["state"]) != 1 || (q.Get("code") == "" && q.Get("error") == "") {
			http.NotFound(w, r)
			return
		}
		select {
		case once <- struct{}{}:
		default:
			http.NotFound(w, r)
			return
		}
		defer func() { done <- struct{}{} }()
		cli := http.Client{Timeout: 6 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}, CheckRedirect: noRedirect}
		resp, err := cli.Get("http://127.0.0.1:" + strconv.Itoa(port) + callbackPath() + "?" + q.Encode())
		success := false
		if err == nil {
			resp.Body.Close()
			if resp.StatusCode == 200 && q.Get("error") == "" {
				select {
				case success = <-result:
				case <-time.After(22 * time.Second):
				case <-r.Context().Done():
				}
			}
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		title, body := "Вход не подтверждён", "Вернитесь в Nexora Code и проверьте подключение YouGile."
		if success {
			title, body = "Вход выполнен", "YouGile подключён. Эту вкладку можно закрыть."
		}
		fmt.Fprintf(w, loginPage, locales.Code(), locales.Text(title), locales.Text(title), locales.Text(body))
		if f, ok := w.(http.Flusher); ok {
			f.Flush()
		}
	}
	return &loginHandler{http.HandlerFunc(handle), done}
}

const loginPage = `<!doctype html><html lang="%s"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>%s | Nexora Code</title>
<style>body{margin:0;display:grid;place-items:center;min-height:100vh;background:#171619;color:#f8f6ff;font:16px system-ui}main{margin:16px;padding:36px;border:1px solid #423e49;border-radius:22px;background:#232226;max-width:420px}b{color:#c3a5ff}h1{font-size:26px;margin:24px 0 8px}p{margin:0;color:#c5c0cd;line-height:1.55}</style>
<main><b>Nexora Code</b><h1>%s</h1><p>%s</p></main></html>`
