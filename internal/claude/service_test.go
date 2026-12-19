package claude

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
	"github.com/google/uuid"
)

func memoryVault() vault {
	var keys sync.Map
	return vault{
		func(_, ref string) (string, error) {
			v, ok := keys.Load(ref)
			if !ok {
				return "", errVault
			}
			return v.(string), nil
		},
		func(_, ref, key string) error { keys.Store(ref, key); return nil },
		func(_, ref string) error { keys.Delete(ref); return nil },
	}
}
func makeService(t *testing.T, root string, v vault) (*Service, chan app.Event) {
	t.Helper()
	events := make(chan app.Event, 50)
	s := open(root, func(e app.Event) { events <- e })
	s.vault = v
	t.Cleanup(s.close)
	return s, events
}
func form(p Profile) Form {
	return Form{ID: p.ID, Address: p.Address, Name: p.Name, Model: p.Model, Bearer: p.Bearer}
}
func save(t *testing.T, s *Service, f Form) Profile {
	t.Helper()
	p, err := s.Save(f)
	if err != nil {
		t.Fatal(err)
	}
	return p
}
func next(t *testing.T, ch chan app.Event, id, kind string) app.Event {
	t.Helper()
	select {
	case e := <-ch:
		if e.ProfileID != id || e.Kind != kind {
			t.Fatalf("expected %s %s, got %+v %v", id, kind, e, e.Error)
		}
		return e
	case <-time.After(5 * time.Second):
		t.Fatal("no event")
		return app.Event{}
	}
}
func run(t *testing.T, s *Service, p Profile, local int, text string) string {
	t.Helper()
	task := uuid.NewString()
	err := s.Start(p.ID, app.Request{Model: p.Model, ThreadID: local, TaskID: task, Text: text})
	if err != nil {
		t.Fatal(err)
	}
	return task
}
func chunkData(w io.Writer, d string) { fmt.Fprint(w, "data: "+d+"\n\n") }
func answer(w http.ResponseWriter) {
	chunkData(w, `{"type":"message_start","message":{"usage":{"input_tokens":3000000,"output_tokens":1,"cache_read_input_tokens":500000,"cache_creation_input_tokens":200000,"cache_creation":{"ephemeral_5m_input_tokens":200000}}}}`)
	chunkData(w, `{"type":"content_block_delta","delta":{"type":"text_delta","text":"hello"}}`)
	chunkData(w, `{"type":"message_delta","usage":{"output_tokens":50}}`)
	chunkData(w, `{"type":"message_delta","usage":{"output_tokens":50000}}`)
	chunkData(w, `{"type":"message_stop"}`)
}
func TestPackageRestartReconciliation(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("x-api-key") != "fake-secret" || r.Header.Get("anthropic-version") == "" {
			t.Error("wrong credentials")
		}
		switch r.URL.Path {
		case "/gateway/v1/models":
			w.Header().Set("X-Token-Balance", "19123000")
			fmt.Fprint(w, `{"data":[{"id":"test"}]}`)
		case "/gateway/v1/messages":
			answer(w)
		default:
			t.Error(r.URL.Path)
		}
	}))
	defer server.Close()
	root := t.TempDir()
	v := memoryVault()
	s, ch := makeService(t, root, v)
	p := save(t, s, Form{Name: "Test", Address: server.URL + "/gateway/v1/", Model: "test", Key: "fake-secret"})
	if _, err := s.Adjust(p.ID, Adjustment{Size: 25000000, Rate: 1}); err != nil {
		t.Fatal(err)
	}
	run(t, s, p, 1, "first")
	if e := next(t, ch, p.ID, "delta"); e.Seq != 1 || e.Text != "hello" {
		t.Fatal(e)
	}
	next(t, ch, p.ID, "completed")
	list, _ := s.List()
	u := list[0].Usage
	if u.Spent != 3750000 || *u.Remaining != 21250000 || *u.Remaining*100/float64(u.Size) != 85 || u.Verified {
		t.Fatal(u)
	}
	// Переносим дату сверки на предыдущий месяц перед повторным запуском.
	a := s.accounts[p.ID]
	r := a.record
	r.Usage.Updated = time.Now().AddDate(0, -2, 0).Unix()
	if err := s.commit(a, r); err != nil {
		t.Fatal(err)
	}
	s.close()
	data, err := os.ReadFile(filepath.Join(s.dir, p.ID+".json"))
	if err != nil || bytes.Contains(data, []byte("fake-secret")) {
		t.Fatal("key in history", err)
	}
	s, ch = makeService(t, root, v)
	state, err := s.Read(p.ID, "", 5)
	if err != nil || len(state.Messages) != 2 || state.Messages[1].Text != "hello" {
		t.Fatal(state, err)
	}
	list, _ = s.List()
	if *list[0].Usage.Remaining != 21250000 || list[0].Usage.Spent != 3750000 {
		t.Fatal(list)
	}
	u, err = s.Check(form(p))
	if err != nil || !u.Verified || *u.Remaining != 19123000 || u.Updated <= r.Usage.Updated {
		t.Fatal(u, err)
	}
	topup := 29123000.0
	p, err = s.Adjust(p.ID, Adjustment{Size: 35000000, Remaining: &topup, Rate: 1.3})
	if err != nil || p.Usage.Verified {
		t.Fatal(p, err)
	}
	f := form(p)
	f.Model = "another"
	p = save(t, s, f)
	run(t, s, p, 5, "new model")
	next(t, ch, p.ID, "delta")
	next(t, ch, p.ID, "completed")
	f.Model = "test"
	p = save(t, s, f)
	if p.Rates[p.Model] != 1.3 || *p.Usage.Remaining != topup-3750000 {
		t.Fatal(p)
	}
	run(t, s, p, 5, "first model")
	next(t, ch, p.ID, "delta")
	next(t, ch, p.ID, "completed")
	list, _ = s.List()
	if *list[0].Usage.Remaining != topup-3750000-4875000 || list[0].Usage.Spent != 11250000 {
		t.Fatal(list)
	}
	ids, err := s.Change(p.ID, "", 5, "archive", false)
	if err != nil || len(ids) != 1 || ids[0] != 5 {
		t.Fatal(ids, err)
	}
	h, _ := s.Browse(p.ID, true)
	if len(h.Threads) != 1 || h.Threads[0].Preview != "first" {
		t.Fatal(h)
	}
	if _, err = s.Change(p.ID, state.ConversationID, 0, "delete", false); err == nil {
		t.Fatal("delete without confirmation")
	}
	if _, err = s.Change(p.ID, state.ConversationID, 0, "unarchive", false); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Change(p.ID, state.ConversationID, 0, "delete", true); err != nil {
		t.Fatal(err)
	}
}
func TestBackgroundIsolationAndCancel(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		key := r.Header.Get("x-api-key")
		if !bytes.Contains(b, []byte("chat-"+key)) || bytes.Count(b, []byte("chat-")) != 1 {
			t.Error("crossed conversations")
		}
		if key == "alpha" {
			chunkData(w, `{"type":"message_start","message":{"usage":{"input_tokens":7}}}`)
			chunkData(w, `{"type":"content_block_delta","delta":{"type":"text_delta","text":"partial"}}`)
			w.(http.Flusher).Flush()
			<-r.Context().Done()
			return
		}
		answer(w)
	}))
	defer server.Close()
	s, ch := makeService(t, t.TempDir(), memoryVault())
	create := func(name string) Profile {
		return save(t, s, Form{Name: name, Key: strings.ToLower(name), Model: "test", Address: server.URL})
	}
	a, b := create("Alpha"), create("Beta")
	task := run(t, s, a, 1, "chat-alpha")
	next(t, ch, a.ID, "delta")
	if !s.HasActiveTask() {
		t.Fatal("background missing")
	}
	if _, err := s.Save(form(a)); err != errBusy {
		t.Fatal(err)
	}
	run(t, s, b, 2, "chat-beta")
	next(t, ch, b.ID, "delta")
	id := next(t, ch, b.ID, "completed").ConversationID
	if _, err := s.Read(a.ID, id, 0); err != errHistory {
		t.Fatal("foreign history")
	}
	s.Cancel(a.ID, task)
	next(t, ch, a.ID, "cancelled")
	list, _ := s.List()
	if list[0].Usage.Spent != 7 || list[1].Usage.Spent != 3750000 || list[1].Usage.Remaining != nil || s.HasActiveTask() {
		t.Fatal(list)
	}
}
func TestEndpointAndErrors(t *testing.T) {
	var leaked atomic.Bool
	destination := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { leaked.Store(true) }))
	defer destination.Close()
	var status atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if status.Load() == 0 {
			http.Redirect(w, r, destination.URL, 307)
			return
		}
		w.WriteHeader(int(status.Load()))
		fmt.Fprint(w, `{"error":{"message":"fake-secret"}}`)
	}))
	s, ch := makeService(t, t.TempDir(), memoryVault())
	p := save(t, s, Form{Name: "Test", Key: "fake-secret", Model: "test", Address: server.URL})
	if _, err := s.Check(form(p)); err != errRedirect || leaked.Load() {
		t.Fatal(err)
	}
	f := form(p)
	f.Address = destination.URL
	if _, err := s.Check(f); err != errKey {
		t.Fatal(err)
	}
	if _, err := s.Save(f); err != errKey {
		t.Fatal(err)
	}
	for _, url := range []string{"http://remote.test", "https://key@host", "https://host?key=secret", "file:///tmp"} {
		if _, err := normalize(url); err == nil {
			t.Fatal(url)
		}
	}
	for code, want := range map[int]error{401: errAuth, 402: errLimit, 429: errRate, 503: errNetwork} {
		status.Store(int32(code))
		run(t, s, p, 1, "fail")
		if e := next(t, ch, p.ID, "failed"); e.Error.Message != want.Error() {
			t.Fatal(e.Error)
		}
	}
	server.Close()
	run(t, s, p, 1, "offline")
	if e := next(t, ch, p.ID, "failed"); e.Error.Message != errNetwork.Error() {
		t.Fatal(e.Error)
	}
	f.Key = "replacement"
	p = save(t, s, f)
	if err := s.Start(p.ID, app.Request{ThreadID: 1, TaskID: "test", Model: p.Model, Text: "again"}); err == nil || leaked.Load() {
		t.Fatal("old chat sent")
	}
}
func TestUsageAndStreamErrors(t *testing.T) {
	var out result
	err := readStream(strings.NewReader("data: "+`{"type":"error","error":{"type":"authentication_error","message":"secret"}}`+"\n"), &out, func(string) {})
	if err != errAuth {
		t.Fatal(err)
	}
	err = readStream(strings.NewReader("data: {}\n"), &out, func(string) {})
	if err != errNetwork {
		t.Fatal(err)
	}
	var u Usage
	var b balance
	if json.Unmarshal([]byte(`{"token_balance":0,"token_package_size":123}`), &b) != nil {
		t.Fatal("json")
	}
	u.apply(99, 4, b)
	if !u.Verified || u.Size != 123 || *u.Remaining != 0 || u.Spent != 99 {
		t.Fatal(u)
	}
}

func TestProbeSaveAndVerifiedCharge(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer sample-only" || r.Header.Get("x-api-key") != "" {
			t.Error("wrong authorization")
		}
		switch r.URL.Path {
		case "/v1/models":
			w.WriteHeader(404)
		case "/v1/messages/count_tokens":
			fmt.Fprint(w, `{"input_tokens":1,"token_balance":25000000,"token_package_size":25000000}`)
		case "/v1/messages":
			w.Header().Set("X-Token-Balance", "21250000")
			answer(w)
		default:
			t.Error(r.URL.Path)
		}
	}))
	defer server.Close()
	s, ch := makeService(t, t.TempDir(), memoryVault())
	f := Form{Address: server.URL + "/v1/messages", Key: "sample-only", Bearer: true, Model: "test"}
	if u, err := s.Check(f); err != nil || !u.Verified || u.Spent != 0 {
		t.Fatal(u, err)
	}
	p := save(t, s, f)
	if p.Name != "Claude" || p.Usage.Size != 25000000 || !p.Usage.Verified || *p.Usage.Remaining != 25000000 {
		t.Fatal(p)
	}
	if _, err := s.Adjust(p.ID, Adjustment{Size: 25000000, Rate: 8}); err != nil {
		t.Fatal(err)
	}
	run(t, s, p, 1, "first")
	next(t, ch, p.ID, "delta")
	next(t, ch, p.ID, "completed")
	p, err := s.Adjust(p.ID, Adjustment{Size: 25000000, Rate: 1.3})
	if err != nil || !p.Usage.Verified || *p.Usage.Remaining != 21250000 || p.Usage.Spent != 3750000 {
		t.Fatal(p, err)
	}
	other := form(p)
	other.Key = "another-key"
	p = save(t, s, other)
	if p.Usage.Remaining != nil || p.Usage.Size != 0 || p.Usage.Spent != 3750000 {
		t.Fatal(p)
	}
	other.Address = "https://example.invalid"
	p = save(t, s, other)
	if len(p.Rates) != 0 || p.Usage.Spent != 3750000 {
		t.Fatal(p)
	}
}

func TestFailedPromptIsNotResent(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Messages []message `json:"messages"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil || len(req.Messages) != 1 {
			t.Error("unexpected conversation", err)
			return
		}
		if req.Messages[0].Content[0].Text == "first" {
			w.WriteHeader(http.StatusBadRequest)
			fmt.Fprint(w, `{"error":{"type":"invalid_request_error","message":"Your credit balance is too low. sample-key"}}`)
			return
		}
		answer(w)
	}))
	defer server.Close()
	s, ch := makeService(t, t.TempDir(), memoryVault())
	p := save(t, s, Form{Address: server.URL, Key: "sample-key", Model: "test"})
	run(t, s, p, 1, "first")
	if e := next(t, ch, p.ID, "failed"); e.Error.Message != errLimit.Error() {
		t.Fatal(e.Error)
	}
	run(t, s, p, 1, "second")
	next(t, ch, p.ID, "delta")
	next(t, ch, p.ID, "completed")
}

func TestUnavailableVaultKeepsOriginalProfile(t *testing.T) {
	s, _ := makeService(t, t.TempDir(), memoryVault())
	p := save(t, s, Form{Address: "https://first.invalid", Key: "old-key", Model: "test"})
	s.vault.set = func(_, _, _ string) error { return errVault }
	f := form(p)
	f.Address, f.Key = "https://second.invalid", "different-key"
	if _, err := s.Save(f); err != errVault {
		t.Fatal(err)
	}
	r := s.accounts[p.ID].record
	if key, err := s.secret(r); err != nil || key != "old-key" || r.Address != p.Address {
		t.Fatal("original key unavailable")
	}
	data, err := os.ReadFile(filepath.Join(s.dir, p.ID+".json"))
	if err != nil || bytes.Contains(data, []byte("different-key")) || bytes.Contains(data, []byte(f.Address)) {
		t.Fatal("unexpected fallback")
	}
}

func TestSystemVault(t *testing.T) {
	if os.Getenv("NEXORA_TEST_KEYRING") != "1" {
		t.Skip("requires unlocked test keyring")
	}
	s := open(t.TempDir(), nil)
	defer s.close()
	key := uuid.NewString()
	p := save(t, s, Form{Name: "Test", Model: "test", Key: key, Address: "https://example.invalid"})
	r := s.accounts[p.ID].record
	ref := r.credential()
	defer func() {
		if err := s.vault.remove(vaultName, ref); err != nil {
			t.Error(err)
		}
	}()
	if got, err := s.secret(r); err != nil || got != key {
		t.Fatal("keyring round trip", err)
	}
	r.Address = "https://another.invalid"
	if _, err := s.secret(r); err == nil {
		t.Fatal("credential was not scoped to the endpoint")
	}
}
