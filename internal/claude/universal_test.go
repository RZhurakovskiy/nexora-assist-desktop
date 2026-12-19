package claude

import (
	"encoding/json"
	"fmt"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestCatalogAndBilling(t *testing.T) {
	var turns atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer sample-only" {
			t.Error("wrong credential")
		}
		switch r.URL.Path {
		case "/v1/models":
			if r.Method != "GET" {
				t.Error(r.Method)
			}
			fmt.Fprint(w, `{"data":[{"id":"claude","multiplier":2,"supports_tools":true},{"id":"gemini","supports_vision":true},{"id":"gpt-4o","capabilities":{"temperature":true,"fast":true,"efforts":["low","high"]}}]}`)
		case "/v1/chat/completions":
			var req object
			json.NewDecoder(r.Body).Decode(&req)
			n := 30
			if turns.Add(1) > 1 {
				n = 72
			}
			if req["model"] == "gpt-4o" && (req["temperature"] != 0.7 || req["reasoning_effort"] != "high" || req["service_tier"] != "priority" || req["max_completion_tokens"] != float64(512)) {
				t.Error(req)
			}
			if req["model"] == "gemini" && (req["temperature"] != nil || req["service_tier"] != nil || req["reasoning_effort"] != nil) {
				t.Error(req)
			}
			chunkData(w, `{"choices":[{"delta":{"content":"yes"}}]}`)
			chunkData(w, fmt.Sprintf(`{"choices":[],"usage":{"prompt_tokens":%d,"completion_tokens":2,"total_tokens":%d}}`, n-2, n))
			chunkData(w, "[DONE]")
		default:
			t.Error(r.URL.Path)
		}
	}))
	defer server.Close()
	root := t.TempDir()
	v := memoryVault()
	s, ch := makeService(t, root, v)
	f := Form{Protocol: "openai", Address: server.URL + "/v1", Model: "claude", Key: "sample-only", Bearer: true, Name: "test"}
	cat, e := s.Discover(f)
	if e != nil || len(cat.Models) != 3 || turns.Load() != 0 {
		t.Fatal(cat, e)
	}
	p := save(t, s, f)
	if p.Sources["claude"] != "api" || !p.Models[0].Tools || p.Models[1].Kind != "text" {
		t.Fatal(p)
	}
	adjust := func(left *float64) {
		if _, err := s.Adjust(p.ID, Adjustment{Size: 25000000, Remaining: left, Rate: 2}); err != nil {
			t.Fatal(err)
		}
	}
	assert := func(raw int64, bill float64) {
		list, _ := s.List()
		u := list[0].Usage
		if u.Spent != raw || u.Charged != bill || *u.Remaining != 25000000-bill {
			t.Fatal(u, *u.Remaining)
		}
	}
	ask := func() { run(t, s, p, 1, "test"); next(t, ch, p.ID, "delta"); next(t, ch, p.ID, "completed") }
	adjust(nil)
	ask()
	assert(30, 60)
	left := 24999940.0
	adjust(&left)
	ask()
	assert(102, 204)
	s.close()
	s, ch = makeService(t, root, v)
	assert(102, 204)
	left = 24999796
	if e = s.settle(p.ID, app.Request{Model: "claude"}, 0, balance{Remaining: &left}); e != nil {
		t.Fatal(e)
	}
	assert(102, 204)
	temp := 0.7
	for _, model := range []string{"gemini", "gpt-4o"} {
		p.Model = model
		if e = s.Select(p.ID, 1, model, Options{Fast: true, Effort: "high", Temperature: &temp, Max: 512}, "socratic"); e != nil {
			t.Fatal(e)
		}
		ask()
	}
	assert(246, 348)
	s.close()
	s, _ = makeService(t, root, v)
	state, e := s.Read(p.ID, "", 1)
	if e != nil || state.Model != "gpt-4o" || state.Study != "socratic" {
		t.Fatal(state, e)
	}
	list, _ := s.List()
	if list[0].Settings["gpt-4o"].Max != 512 || list[0].Usage.ByModel["claude"] != 102 {
		t.Fatal(list)
	}
}
func TestTariffSources(t *testing.T) {
	p := Profile{Rates: map[string]float64{}, Sources: map[string]string{}}
	p.setRate("a", 2, "manual")
	before, after := 500., 470.
	b := balance{Before: &before, Remaining: &after}
	p.accountFor("a", 10, b, 2, false)
	if p.Sources["a"] != "manual" {
		t.Fatal(p)
	}
	p.accountFor("a", 10, b, 2, true)
	if p.Sources["a"] != "inferred" || p.Rates["a"] != 3 {
		t.Fatal(p)
	}
	charge := 7.
	p.accountFor("a", 10, balance{Rate: 4, Charge: &charge}, 3, true)
	if p.Sources["a"] != "api" || *p.Usage.Remaining != 463 {
		t.Fatal(p)
	}
	p.accountFor("a", 1, balance{}, 4, true)
	if *p.Usage.Remaining != 459 {
		t.Fatal(p)
	}
}
func TestCatalogErrorsLogoutMigration(t *testing.T) {
	var status atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/models" || r.Method != "GET" {
			t.Error("unexpected request")
		}
		if status.Load() != 0 {
			w.WriteHeader(int(status.Load()))
			return
		}
		fmt.Fprint(w, `{"data":[]}`)
	}))
	defer server.Close()
	root := t.TempDir()
	v := memoryVault()
	s, _ := makeService(t, root, v)
	f := Form{Name: "first", Model: "claude-test", Address: server.URL, Key: "fake-key"}
	for _, code := range []int32{401, 403, 404, 500, 0} {
		status.Store(code)
		c, e := s.Discover(f)
		if (e == nil) != (code == 0) || len(c.Models) != 0 {
			t.Fatal(code, c, e)
		}
	}
	p := save(t, s, f)
	r := s.accounts[p.ID].record
	r.Protocol = ""
	r.Rates[r.Model] = 2
	r.Usage.Spent = 30
	r.Usage.Size = 25000000
	left := 24999940.
	r.Usage.Remaining = &left
	r.Chats["chat"] = conversation{Address: r.Address, Messages: []app.Message{{Text: "example"}}}
	r.Last = "chat"
	if e := s.commit(s.accounts[p.ID], r); e != nil {
		t.Fatal(e)
	}
	s.close()
	for range 2 {
		s, _ = makeService(t, root, v)
		list, _ := s.List()
		if len(list) != 1 || list[0].Protocol != "anthropic" || list[0].Usage.Charged != 60 || list[0].Rates[p.Model] != 2 {
			t.Fatal(list)
		}
	}
	if err := s.Logout(p.ID, false); err != nil {
		t.Fatal(err)
	}
	if k, e := s.secret(r); e != nil || k != f.Key {
		t.Fatal(e)
	}
	if err := s.Logout(p.ID, true); err != nil {
		t.Fatal(err)
	}
	if _, e := s.secret(r); e == nil {
		t.Fatal("secret retained")
	}
	s.close()
	s, _ = makeService(t, root, v)
	if _, e := s.Read(p.ID, "", 1); e == nil {
		t.Fatal("offline")
	}
	f.ID = p.ID
	f.Key = "replacement"
	saved := save(t, s, f)
	if len(saved.Rates) != 0 || saved.Usage.Remaining != nil {
		t.Fatal(saved)
	}
	state, e := s.Read(p.ID, "", 1)
	if e != nil || state.Messages[0].Text != "example" {
		t.Fatal(e)
	}
}
func TestCodeApproval(t *testing.T) {
	dir := t.TempDir()
	var turn atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		data, _ := io.ReadAll(r.Body)
		if !strings.Contains(string(data), "tools") || strings.Contains(string(data), "Tutor the learner") {
			t.Error("wrong system context")
		}
		calls := []string{`{"name":"write_file","input":{"path":"demo.txt","content":"hello"}}`, `{"name":"read_file","input":{"path":"demo.txt"}}`, `{"name":"run_command","input":{"argv":["git","init","-q"]}}`}
		n := int(turn.Add(1)) - 1
		if n == 3 {
			fmt.Fprint(w, `{"content":[{"type":"text","text":"done"}]}`)
			return
		}
		fmt.Fprintf(w, `{"content":[{"id":"call","type":"tool_use",%s]}`, calls[n%3][1:])
	}))
	defer server.Close()
	s, ch := makeService(t, t.TempDir(), memoryVault())
	p := save(t, s, Form{Name: "project", Address: server.URL, Key: "sample-only", Model: "claude-test"})
	WithFolderPicker(s, func() (string, error) { return dir, nil })
	if _, e := s.Folder(p.ID, 1); e != nil {
		t.Fatal(e)
	}
	if e := s.Select(p.ID, 1, p.Model, Options{}, "recall"); e != nil {
		t.Fatal(e)
	}
	start := func() {
		if e := s.Start(p.ID, app.Request{ThreadID: 1, TaskID: "turn", Model: p.Model, Project: true, Text: "test"}); e != nil {
			t.Fatal(e)
		}
	}
	start()
	for i := 0; i < 3; i++ {
		event := next(t, ch, p.ID, "approval")
		var prompt struct{ Token string }
		json.Unmarshal([]byte(event.Text), &prompt)
		if i == 0 {
			if _, e := os.Stat(filepath.Join(dir, "demo.txt")); e == nil {
				t.Fatal("early write")
			}
		}
		if s.Decide("other", "turn", prompt.Token, true) == nil || s.Decide(p.ID, "turn", prompt.Token, true) != nil {
			t.Fatal("permission")
		}
		next(t, ch, p.ID, "approval")
		next(t, ch, p.ID, "action")
	}
	next(t, ch, p.ID, "delta")
	next(t, ch, p.ID, "completed")
	if _, e := os.Stat(filepath.Join(dir, ".git")); e != nil {
		t.Fatal(e)
	}
	if data, _ := os.ReadFile(filepath.Join(dir, "demo.txt")); string(data) != "hello" {
		t.Fatal("file")
	}
	start()
	next(t, ch, p.ID, "approval")
	s.Cancel(p.ID, "turn")
	next(t, ch, p.ID, "cancelled")
}
func TestMediaResume(t *testing.T) {
	var posts atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/models":
			fmt.Fprint(w, `{"data":[{"id":"vid","capabilities":{"video_generation":true}},{"id":"image","capabilities":{"image_generation":true}}]}`)
		case "/v1/images/generations":
			fmt.Fprint(w, `{"data":[{"b64_json":"iVBORw0KGgo="}]}`)
		case "/v1/videos":
			posts.Add(1)
			fmt.Fprint(w, `{"id":"job","status":"queued","token_charge":42}`)
		case "/v1/videos/job":
			fmt.Fprint(w, `{"status":"completed","token_charge":42,"token_balance":958,"usage":{"total_tokens":14}}`)
		case "/v1/videos/job/content":
			w.Write([]byte("\x00\x00\x00\x18ftypisom\x00\x00\x00\x00mp41isom"))
		default:
			t.Error(r.URL.Path)
		}
	}))
	defer server.Close()
	s, ch := makeService(t, t.TempDir(), memoryVault())
	f := Form{Protocol: "openai", Address: server.URL, Key: "sample-only", Model: "vid", Name: "test"}
	if _, e := s.Discover(f); e != nil {
		t.Fatal(e)
	}
	p := save(t, s, f)
	req := app.Request{ThreadID: 1, TaskID: "t", Text: "test", Model: "vid", Media: "video"}
	start := func() {
		if e := s.Start(p.ID, req); e != nil {
			t.Fatal(e)
		}
		next(t, ch, p.ID, "generation")
	}
	start()
	for i := 0; i < 200; i++ {
		list, _ := s.List()
		if list[0].Usage.Charged > 0 {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	time.Sleep(50 * time.Millisecond)
	s.Cancel(p.ID, "t")
	ev := next(t, ch, p.ID, "cancelled")
	if ev.TurnID == "" || s.Pending(p.ID, 1, "vid") != ev.TurnID || s.Pending(p.ID, 1, "image") != "" {
		t.Fatal("pending job not saved")
	}
	req.Resume = ev.TurnID
	for _, kind := range []string{"video", "image"} {
		if kind == "image" {
			req.Media = kind
			req.Model = kind
			req.Resume = ""
		}
		start()
		result := next(t, ch, p.ID, "generation")
		next(t, ch, p.ID, "completed")
		var g app.GeneratedImage
		json.Unmarshal([]byte(result.Text), &g)
		if url, e := s.Media(p.ID, g.ID); e != nil || !strings.HasPrefix(url, "data:"+kind+"/") {
			t.Fatal(e, url)
		}
	}
	list, _ := s.List()
	if posts.Load() != 1 || list[0].Usage.Charged != 42 || list[0].Usage.Remaining == nil || *list[0].Usage.Remaining != 958 || list[0].Usage.Spent != 14 || list[0].Usage.ByModel["vid"] != 14 {
		t.Fatal(list)
	}
}

func TestLearningAndModelParameters(t *testing.T) {
	r := record{Profile: Profile{Protocol: "anthropic", Model: "demo", Settings: map[string]Options{"demo": {Max: 1234, Fast: true, Effort: "high"}}, Models: []Model{{ID: "demo", Kind: "text", Efforts: []string{"high"}, Fast: true, Length: true}}}}
	for _, mode := range []string{"socratic", "recall", "explain", "practice", "off"} {
		r.Study = mode
		for _, project := range []bool{false, true} {
			body, e := prepare(r, app.Request{Model: r.Model, Project: project}, []app.Message{{Role: "user", Text: "demo"}})
			if e != nil {
				t.Fatal(e)
			}
			sys, _ := body["system"].(string)
			if !project && mode != "off" {
				if !strings.Contains(sys, app.Lessons[mode]) || sys == "" {
					t.Fatal(mode)
				}
			} else if strings.Contains(sys, "Tutor the learner") {
				t.Fatal(mode)
			}
			if body["max_tokens"] != 1234 || body["speed"] != "fast" || body["output_config"].(object)["effort"] != "high" {
				t.Fatal(body)
			}
		}
	}
}
func TestOpenAICodeAndIsolation(t *testing.T) {
	var n atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		if r.Header.Get("Authorization") != "Bearer sample-only" || strings.Contains(string(raw), "private-thread") {
			t.Error("wrong credential or history")
		}
		if n.Add(1) == 1 {
			fmt.Fprint(w, `{"choices":[{"message":{"role":"assistant","tool_calls":[{"id":"id","function":{"name":"read_file","arguments":"{\"path\":\"example.txt\"}"}}]}}],"usage":{"total_tokens":6}}`)
			return
		}
		if !strings.Contains(string(raw), "example text") {
			t.Error("missing tool output")
		}
		fmt.Fprint(w, `{"choices":[{"message":{"role":"assistant","content":"ok"}}],"usage":{"total_tokens":2}}`)
	}))
	defer server.Close()
	s, ch := makeService(t, t.TempDir(), memoryVault())
	dir := t.TempDir()
	if e := os.WriteFile(filepath.Join(dir, "example.txt"), []byte("example text"), 0600); e != nil {
		t.Fatal(e)
	}
	p := save(t, s, Form{Address: server.URL, Key: "sample-only", Model: "gpt-4o", Bearer: true, Protocol: "openai"})
	q := save(t, s, Form{Address: server.URL, Key: "other-key", Model: "gpt-4o", Bearer: true, Protocol: "openai"})
	s.accounts[q.ID].Chats["private"] = conversation{Messages: []app.Message{{Text: "private-thread"}}}
	WithFolderPicker(s, func() (string, error) { return dir, nil })
	if _, e := s.Folder(p.ID, 1); e != nil {
		t.Fatal(e)
	}
	if e := s.Start(p.ID, app.Request{ThreadID: 1, TaskID: "turn", Model: p.Model, Project: true, Text: "test"}); e != nil {
		t.Fatal(e)
	}
	event := next(t, ch, p.ID, "approval")
	var prompt struct{ Token string }
	json.Unmarshal([]byte(event.Text), &prompt)
	if s.Decide(q.ID, "turn", prompt.Token, true) == nil || s.Decide(p.ID, "turn", prompt.Token, true) != nil {
		t.Fatal("permission")
	}
	for _, kind := range []string{"approval", "action", "delta", "completed"} {
		next(t, ch, p.ID, kind)
	}
	if s.accounts[p.ID].Usage.Spent != 8 || s.accounts[q.ID].Usage.Spent != 0 {
		t.Fatal("wrong billing")
	}
}

func TestParallelChargesAndRateChange(t *testing.T) {
	// Два запроса должны оказаться на сервере до первого ответа.
	arrived := make(chan struct{}, 2)
	release := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer sample-only" {
			t.Error("wrong credential")
		}
		if r.URL.Path == "/v1/models" {
			fmt.Fprint(w, `{"data":[{"id":"a"},{"id":"b","multiplier":3}]}`)
			return
		}
		arrived <- struct{}{}
		select {
		case <-release:
		case <-r.Context().Done():
			return
		}
		chunkData(w, `{"choices":[{"delta":{"content":"yes"}}]}`)
		chunkData(w, `{"choices":[],"usage":{"total_tokens":10}}`)
		chunkData(w, "[DONE]")
	}))
	defer server.Close()
	root, v := t.TempDir(), memoryVault()
	s, ch := makeService(t, root, v)
	defer s.close()
	f := Form{Protocol: "openai", Address: server.URL, Model: "a", Key: "sample-only", Bearer: true, Name: "test"}
	if _, err := s.Discover(f); err != nil {
		t.Fatal(err)
	}
	p := save(t, s, f)
	adjust := func(rate float64) {
		if _, err := s.Adjust(p.ID, Adjustment{Size: 1000, Rate: rate, Model: "a"}); err != nil {
			t.Fatal(err)
		}
	}
	adjust(2)
	run(t, s, p, 1, "first")
	p.Model = "b"
	run(t, s, p, 2, "second")
	for range 2 {
		select {
		case <-arrived:
		case <-time.After(5 * time.Second):
			t.Fatal("no concurrent request")
		}
	}
	if err := s.Logout(p.ID, true); err != errBusy {
		t.Fatal("profile is busy", err)
	}
	close(release)
	for n := 0; n < 2; {
		select {
		case ev := <-ch:
			switch ev.Kind {
			case "completed":
				n++
			case "delta":
			default:
				t.Fatal(ev)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("turn timed out")
		}
	}
	adjust(4)
	p.Model = "a"
	run(t, s, p, 1, "third")
	next(t, ch, p.ID, "delta")
	next(t, ch, p.ID, "completed")
	s.close()
	restored, _ := makeService(t, root, v)
	list, err := restored.List()
	if err != nil || len(list) != 1 {
		t.Fatal(err)
	}
	u := list[0].Usage
	if u.Spent != 30 || u.Charged != 90 || u.Remaining == nil || *u.Remaining != 910 || u.ByModel["a"] != 20 || u.ByModel["b"] != 10 {
		t.Fatal(u)
	}
}

func TestDocumentInBothProtocols(t *testing.T) {
	files := []app.Attachment{{Name: "данные.csv", Size: 16, ID: "attachment", Text: "order-224,value"}}
	for _, protocol := range []string{"openai", "anthropic"} {
		for _, project := range []bool{false, true} {
			r := record{Profile: Profile{Protocol: protocol, Model: "text"}}
			history := []app.Message{{Role: "user", Attachments: files}}
			body, err := prepare(r, app.Request{Model: r.Model, Project: project}, history)
			if err != nil {
				t.Fatal(err)
			}
			raw, err := json.Marshal(body["messages"])
			if err != nil || !strings.Contains(string(raw), "данные.csv") || strings.Count(string(raw), "order-224,value") != 1 {
				t.Fatal(protocol, project, string(raw), err)
			}
		}
	}
}
