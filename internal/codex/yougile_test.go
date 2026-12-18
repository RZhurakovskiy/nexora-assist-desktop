package codex

import (
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestYouGileCallback(t *testing.T) {
	if callbackPath() != "/callback/wvEUmTBXAYQf" {
		t.Fatal("unexpected callback path")
	}
	for _, success := range []bool{false, true} {
		engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != callbackPath() || r.URL.Query().Get("code") != "test-code" {
				t.Error("wrong callback")
			}
			w.WriteHeader(200)
		}))
		defer engine.Close()
		result := make(chan bool, 1)
		result <- success
		host := "127.0.0.1:48937"
		handler := callbackHandler(host, engine.Listener.Addr().(*net.TCPAddr).Port, "test-state", result)
		visit := func(addr, state string) *httptest.ResponseRecorder {
			r := httptest.NewRequest("GET", "http://"+addr+callbackPath()+"?code=test-code&state="+state, nil)
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, r)
			return w
		}
		if visit(host, "wrong").Code != 404 || visit("example.org", "test-state").Code != 404 {
			t.Fatal("invalid request accepted")
		}
		w := visit(host, "test-state")
		body := w.Body.String()
		if w.Code != 200 || strings.Contains(body, "Вход выполнен") != success || strings.Contains(body, "test-code") || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatal("invalid confirmation")
		}
		if visit(host, "test-state").Code != 404 {
			t.Fatal("accepted replay")
		}
	}
}
