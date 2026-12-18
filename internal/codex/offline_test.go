package codex

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type fixture struct {
	Config
	hits atomic.Int32
}

func offline(t *testing.T) *fixture { return offlineWithGate(t, nil) }
func offlineWithGate(t *testing.T, gate <-chan struct{}) *fixture {
	return offlineWithTool(t, gate, nil)
}
func offlineWithTool(t *testing.T, gate <-chan struct{}, tool func(*http.Request) params) *fixture {
	t.Helper()
	return offlineSequence(t, gate, tool)
}
func offlineSequence(t *testing.T, gate <-chan struct{}, tools ...func(*http.Request) params) *fixture {
	t.Helper()
	return offlineReply(t, gate, nil, tools...)
}
func offlineReply(t *testing.T, gate <-chan struct{}, reply func(*http.Request) string, tools ...func(*http.Request) params) *fixture {
	t.Helper()
	f := &fixture{Config: config(t)}
	t.Setenv("NO_PROXY", "127.0.0.1,localhost")
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/images/generations" {
			json.NewEncoder(w).Encode(params{"created": 1, "data": []params{{"b64_json": examplePNG}}})
			return
		}
		if r.URL.Path != "/v1/responses" || r.Method != "POST" {
			http.NotFound(w, r)
			return
		}
		n := f.hits.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Connection", "close")
		event := func(m params) {
			data, _ := json.Marshal(m)
			fmt.Fprintf(w, "data: %s\n\n", data)
			w.(http.Flusher).Flush()
		}
		msg := fmt.Sprintf("m%d", n)
		event(params{"type": "response.created", "response": params{"id": "resp"}})
		turn := int(n-1) / 2
		hasTool := turn < len(tools) && tools[turn] != nil
		if hasTool && n%2 == 1 {
			item := tools[turn](r)
			event(params{"type": "response.output_item.added", "item": item})
			event(params{"type": "response.output_item.done", "item": item})
			event(params{"type": "response.completed", "response": params{"id": "resp", "status": "completed"}})
			return
		}
		if hasTool {
			// При отказе до запуска команды причина бывает только в ответе инструмента.
			var body struct {
				Input []struct{ Type, Output string }
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err == nil {
				for _, item := range body.Input {
					if item.Type == "function_call_output" {
						t.Logf("Результат тестовой команды: %.500s", item.Output)
					}
				}
			}
		}
		item := params{"id": msg, "type": "message", "role": "assistant", "content": []string{}}
		event(params{"type": "response.output_item.added", "item": item})
		event(params{"type": "response.output_text.delta", "delta": "local "})
		delay := 400 * time.Millisecond
		if gate != nil {
			delay = 20 * time.Second
		}
		select {
		case <-r.Context().Done():
			return
		case <-gate:
		case <-time.After(delay):
			if gate != nil {
				return
			}
		}
		tail := "answer"
		if reply != nil {
			tail = reply(r)
		}
		event(params{"type": "response.output_text.delta", "delta": tail})
		item["content"] = []params{{"type": "output_text", "text": "local " + tail}}
		event(params{"type": "response.output_item.done", "item": item})
		event(params{"type": "response.completed", "response": params{"id": "resp", "status": "completed"}})
	}))
	t.Cleanup(srv.Close)
	if err := os.MkdirAll(f.Home, 0700); err != nil {
		t.Fatal(err)
	}
	// Фоновая загрузка плагинов может продолжаться во время удаления временного профиля.
	settings := fmt.Sprintf(`chatgpt_base_url="%[1]s"
model_provider="nexora_test"
model="test"
[features]
plugins=false
remote_plugin=false
[model_providers.nexora_test]
name="Nexora Test"
base_url="%[1]s/v1"
wire_api="responses"
requires_openai_auth=false
`, srv.URL)
	if err := os.WriteFile(filepath.Join(f.Home, "config.toml"), []byte(settings), 0600); err != nil {
		t.Fatal(err)
	}
	return f
}
func TestChatShell(t *testing.T) {
	f := offlineWithTool(t, nil, func(r *http.Request) params {
		var body struct{ Tools []struct{ Name, Type string } }
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
		}
		var shell, search bool
		for _, tool := range body.Tools {
			shell = shell || tool.Name == "exec_command"
			search = search || tool.Type == "web_search"
		}
		if !shell || !search {
			t.Error("не подключены консоль или поиск")
		}
		return params{"type": "function_call", "name": "exec_command", "id": "fc_test", "call_id": "call_test", "arguments": `{"cmd":"echo nexora_test","login":false}`}
	})
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	c, id := f.open(t, ctx, "")
	turn, err := c.startTurn(ctx, id, "test", "test", "", nil, nil, projectOptions{dir: f.Directory})
	if err != nil {
		t.Fatal(err)
	}
	var actions []string
	var executing bool
	err = c.Stream(ctx, id, turn, func(u Update) {
		if u.Kind == "activity" && strings.HasPrefix(u.Text, "Выполняю команду") {
			executing = true
		}
		if u.Kind == "action" {
			actions = append(actions, u.Text)
		}
	})
	if err != nil || !executing || len(actions) != 1 || !strings.Contains(actions[0], "\nnexora_test") {
		t.Fatalf("Проверка команды: ошибка %v, запуск %t, действия %q", err, executing, actions)
	}
}
func (f *fixture) open(t *testing.T, ctx context.Context, id string) (*Client, string) {
	t.Helper()
	c, err := Dial(ctx, f.Config)
	if err != nil {
		t.Fatal("dial", err)
	}
	t.Cleanup(c.Close)
	id, err = c.Thread(ctx, f.Directory, id, "test")
	if err != nil {
		t.Fatal("thread", err)
	}
	return c, id
}
func TestOfflineRoundTrip(t *testing.T) {
	f := offline(t)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	c, id := f.open(t, ctx, "")
	turn, err := c.Begin(ctx, id, "hello", "test")
	if err != nil {
		t.Fatal("start", err)
	}
	var text strings.Builder
	err = c.Stream(ctx, id, turn, func(u Update) {
		if u.Kind == "delta" {
			text.WriteString(u.Text)
		}
	})
	if err != nil || text.String() != "local answer" {
		t.Fatal("stream", text.String(), err)
	}
	c.Close()
	next, _ := f.open(t, ctx, id)
	page, err := next.History(ctx, id, "")
	if err != nil || len(page.Data) != 1 || page.Data[0].ID != turn || len(page.Data[0].Items) < 2 {
		t.Fatal("history", len(page.Data), err)
	}
	if _, err := next.Threads(ctx, ""); err != nil {
		t.Fatal("list", err)
	}
	if f.hits.Load() != 1 {
		t.Fatal("replayed request")
	}
}

func TestOfflineSteerMidSentence(t *testing.T) {
	gate := make(chan struct{})
	release := sync.OnceFunc(func() { close(gate) })
	defer release()
	f := offlineWithGate(t, gate)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	c, id := f.open(t, ctx, "")
	turn, err := c.Begin(ctx, id, "hello", "test")
	if err != nil {
		t.Fatal(err)
	}
	var shown string
	sent := false
	err = c.Stream(ctx, id, turn, func(u Update) {
		switch u.Kind {
		case "replace":
			shown = u.Text
		case "delta":
			shown += u.Text
			// Первый ответ ещё не закончен. Завершиться разрешаем только второму.
			if sent {
				release()
			} else {
				sent = true
				if err := c.Steer(ctx, id, turn, "detail"); err != nil {
					t.Fatal(err)
				}
			}
		}
	})
	if err != nil || shown != "local answer" || f.hits.Load() != 2 {
		t.Fatalf("После уточнения показано %q, запросов %d, ошибка %v", shown, f.hits.Load(), err)
	}
}

func TestOfflineInterruptAndSteer(t *testing.T) {
	f := offline(t)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	c, id := f.open(t, ctx, "")
	turn, err := c.Begin(ctx, id, "hello", "test")
	if err != nil {
		t.Fatal(err)
	}
	work, stop := context.WithCancel(ctx)
	defer stop()
	var steer error
	sent := false
	err = c.Stream(work, id, turn, func(u Update) {
		if !sent && u.Kind == "delta" {
			sent = true
			steer = c.Steer(ctx, id, turn, "detail")
			stop()
		}
	})
	if !sent || steer != nil || err != context.Canceled {
		t.Fatal("steer/interrupt", sent, steer, err)
	}
}
