package updates

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"crypto/sha512"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/engine"
)

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func response(data []byte) *http.Response {
	return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(data)), ContentLength: int64(len(data))}
}
func bundle(t *testing.T, dir, version string) []byte {
	t.Helper()
	bin, target := "bin/codex", "x86_64-unknown-linux-musl"
	if runtime.GOOS == "windows" {
		bin += ".exe"
		target = "x86_64-pc-windows-msvc"
	}
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	w := tar.NewWriter(gz)
	for file, body := range map[string]string{bin: "test-binary", "codex-package.json": fmt.Sprintf(`{"version":%q,"target":%q,"entrypoint":%q}`, version, target, bin)} {
		if dir != "" {
			p := filepath.Join(dir, file)
			if e := os.MkdirAll(filepath.Dir(p), 0700); e != nil {
				t.Fatal(e)
			}
			if e := os.WriteFile(p, []byte(body), 0600); e != nil {
				t.Fatal(e)
			}
		}
		if e := w.WriteHeader(&tar.Header{Name: "package/vendor/" + target + "/" + file, Mode: 0700, Size: int64(len(body))}); e != nil {
			t.Fatal(e)
		}
		if _, e := io.WriteString(w, body); e != nil {
			t.Fatal(e)
		}
	}
	w.Close()
	gz.Close()
	return buf.Bytes()
}
func wait(t *testing.T, s *Service) Status {
	t.Helper()
	for range 500 {
		if state := s.Status(); state.Phase == "" {
			return state
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("timeout")
	return Status{}
}
func TestUpdateCycle(t *testing.T) {
	base := t.TempDir()
	dir := t.TempDir()
	bundle(t, base, "1.0.0")
	raw := bundle(t, "", "1.1.0")
	sum := sha512.Sum512(raw)
	application := []byte("test installer")
	file := asset{Name: appName(runtime.GOOS), Size: int64(len(application)), Digest: fmt.Sprintf("sha256:%x", sha256.Sum256(application))}
	a := release{Tag: "v1.0.0", Immutable: true, Assets: []asset{file}}
	c := release{Tag: "codex-v1.1.0", Immutable: true, Body: fmt.Sprintf("nexora-engine-v1 windows-amd64=%x linux-amd64=%x", sum, sum)}
	for mask, list := range [][]release{nil, {a}, {c}, {a, c}} {
		got := parse(list, runtime.GOOS)
		if (got.file.Name != "") != (mask&1 > 0) || (got.engine != "") != (mask&2 > 0) {
			t.Fatal(mask, got)
		}
	}
	a.Immutable = false
	if parse([]release{a}, runtime.GOOS).file.Name != "" {
		t.Fatal("mutable release")
	}
	a.Immutable = true
	releases, _ := json.Marshal([]release{a, c})
	broken := true
	switched := 0
	change := func(ctx context.Context, path string, commit func() error) (bool, error) {
		if engine.Version(path) == "" {
			return false, errPackage
		}
		switched++
		return true, commit()
	}
	s := New(dir, base, change, nil)
	defer Close(s)
	if e := s.Preferences(false, false); e != nil || s.backgroundDue(time.Now()) {
		t.Fatal(e)
	}
	s.client.Transport = transport(func(r *http.Request) (*http.Response, error) {
		switch {
		case r.URL.Host == "api.github.com":
			return response(releases), nil
		case strings.HasSuffix(r.URL.Path, "latest"):
			return response([]byte(`{"version":"1.1.0"}`)), nil
		case broken:
			return response([]byte("damaged")), nil
		case strings.HasSuffix(r.URL.Path, ".tgz"):
			return response(raw), nil
		default:
			return response(application), nil
		}
	})
	s.Check()
	status := wait(t, s)
	if status.AppUpdate != "1.0.0" || status.Candidate != "1.1.0" || status.Checked == 0 || switched != 0 {
		t.Fatal(status)
	}
	s.Install()
	if wait(t, s).Error == "" || switched != 0 {
		t.Fatal("installed damaged engine")
	}
	s.DownloadApp()
	if wait(t, s).Error == "" || s.ready.path != "" {
		t.Fatal("accepted corrupt package")
	}
	broken = false
	s.DownloadApp()
	if !wait(t, s).AppReady {
		t.Fatal(s.Status())
	}
	quit := false
	SetAppHandler(s, func() { quit = true })
	if s.ApplyApp() != nil || !quit || !BlockClose(s, true) {
		t.Fatal("busy")
	}
	if e := os.WriteFile(s.ready.path, []byte("changed"), 0600); e != nil || s.ApplyApp() == nil {
		t.Fatal("modified file")
	}
	s.Install()
	if wait(t, s).Engine != "1.1.0" || switched != 1 {
		t.Fatal(s.Status())
	}
	restored := New(dir, base, change, nil)
	defer Close(restored)
	if restored.Status().Auto || restored.Status().Previous != "1.0.0" || restored.Status().Engine != "1.1.0" {
		t.Fatal(restored.Status())
	}
	restored.Rollback()
	if wait(t, restored).Engine != "1.0.0" || switched != 2 {
		t.Fatal(restored.Status())
	}
}
func TestInterrupted(t *testing.T) {
	s := New(t.TempDir(), t.TempDir(), nil, nil)
	defer Close(s)
	s.client.Transport = transport(func(*http.Request) (*http.Response, error) { return nil, io.ErrUnexpectedEOF })
	s.Check()
	if wait(t, s).Error == "" {
		t.Fatal("network error missing")
	}
	s.client.Transport = transport(func(r *http.Request) (*http.Response, error) { <-r.Context().Done(); return nil, r.Context().Err() })
	s.Check()
	s.Cancel()
	if v := wait(t, s); v.Notice == "" || v.Error != "" {
		t.Fatal(v)
	}
}

func TestCancelAppAndRetry(t *testing.T) {
	s := New(t.TempDir(), t.TempDir(), nil, nil)
	defer Close(s)
	data := []byte("test application")
	s.found = catalog{app: "1.0.0", file: asset{Name: appName(runtime.GOOS), Size: int64(len(data)), Digest: fmt.Sprintf("sha256:%x", sha256.Sum256(data))}}
	started := make(chan struct{})
	s.client.Transport = transport(func(r *http.Request) (*http.Response, error) {
		close(started)
		<-r.Context().Done()
		return nil, r.Context().Err()
	})
	s.DownloadApp()
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("no request")
	}
	s.Cancel()
	if got := wait(t, s); got.AppReady || got.Notice == "" || got.Error != "" {
		t.Fatal(got)
	}
	s.client.Transport = transport(func(req *http.Request) (*http.Response, error) {
		if req.URL.Host != "github.com" || !strings.HasSuffix(req.URL.Path, "/v1.0.0/"+appName(runtime.GOOS)) {
			t.Error(req.URL)
		}
		return response(data), nil
	})
	s.DownloadApp()
	if got := wait(t, s); !got.AppReady || got.Error != "" {
		t.Fatal(got)
	}
	if s.appRequested {
		t.Fatal("installer started without confirmation")
	}
}
func TestRejectUntrustedReleases(t *testing.T) {
	for _, r := range []release{
		{Tag: "codex-v1.2.3", Immutable: true, Body: "missing checksum"},
		{Tag: "codex-v1.2.3", Body: "nexora-engine-v1 windows-amd64=" + strings.Repeat("a", 128) + " linux-amd64=" + strings.Repeat("b", 128)},
		{Tag: "v1.2.3", Immutable: true, Prerelease: true},
		{Tag: "v1.2.3", Immutable: true, Draft: true},
		{Tag: "v../../invalid", Immutable: true},
	} {
		if result := parse([]release{r}, runtime.GOOS); result != (catalog{}) {
			t.Fatal(result)
		}
	}
}
