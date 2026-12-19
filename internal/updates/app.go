package updates

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/engine"
)

type asset struct {
	Name   string
	Digest string
	Size   int64
}

func appName(platform string) string {
	if platform == "linux" {
		return "nexora-assist-desktop-amd64.deb"
	}
	if os.Getenv("NEXORA_PORTABLE") == "1" {
		return "Nexora-Portable-x64.exe"
	}
	return "Nexora-Setup-x64.exe"
}
func (a asset) valid(platform string) bool {
	hash, e := hex.DecodeString(strings.TrimPrefix(a.Digest, "sha256:"))
	return e == nil && strings.HasPrefix(a.Digest, "sha256:") && len(hash) == sha256.Size && a.Size > 0 && a.Size <= 768<<20 && a.Name == appName(platform)
}
func verify(path string, a asset) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	h := sha256.New()
	n, e := io.Copy(h, io.LimitReader(f, a.Size+1))
	return e == nil && a.Size == n && fmt.Sprintf("sha256:%x", h.Sum(nil)) == a.Digest
}

type prepared struct {
	path    string
	file    asset
	version string
}

func (s *Service) DownloadApp() {
	s.mu.Lock()
	defer s.mu.Unlock()
	c := s.found
	if s.phase != "" || s.life.Err() != nil || !c.file.valid(runtime.GOOS) || !engine.Newer(c.app, AppVersion) {
		return
	}
	ctx, cancel := context.WithCancel(s.life)
	s.phase, s.stop, s.problem, s.message, s.percent = "app", cancel, "", "", 0
	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		defer cancel()
		p, err := s.fetchApp(ctx, c)
		s.mu.Lock()
		defer s.mu.Unlock()
		s.phase, s.stop, s.percent = "", nil, 0
		if ctx.Err() != nil {
			s.message = "Обновление отменено."
			return
		}
		if err != nil {
			s.problem = "Не удалось загрузить или проверить пакет Nexora."
			return
		}
		s.ready = prepared{p, c.file, c.app}
	}()
}

type progressReader struct {
	io.ReadCloser
	size, done int64
	progress   func(int)
}

func (p *progressReader) Read(b []byte) (int, error) {
	n, e := p.ReadCloser.Read(b)
	p.done += int64(n)
	if p.size > 0 {
		p.progress(int(min(100, p.done*100/p.size)))
	}
	return n, e
}
func (s *Service) progress(v int) { s.mu.Lock(); defer s.mu.Unlock(); s.percent = v }

type monitor struct {
	http.RoundTripper
	report func(int)
}

func (m monitor) RoundTrip(req *http.Request) (*http.Response, error) {
	r, e := m.RoundTripper.RoundTrip(req)
	if e == nil && strings.HasSuffix(req.URL.Path, ".tgz") {
		r.Body = &progressReader{r.Body, r.ContentLength, 0, m.report}
	}
	return r, e
}
func (s *Service) fetchApp(ctx context.Context, c catalog) (string, error) {
	if !c.file.valid(runtime.GOOS) || !filepath.IsAbs(s.root) || !engine.Newer(c.app, AppVersion) {
		return "", errPackage
	}
	dir := filepath.Join(s.root, "app-"+c.app)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	dst := filepath.Join(dir, c.file.Name)
	if verify(dst, c.file) {
		return dst, nil
	}
	client := *s.client
	client.CheckRedirect = func(r *http.Request, prev []*http.Request) error {
		if len(prev) > 3 || r.URL.Scheme != "https" || r.URL.Host != "release-assets.githubusercontent.com" {
			return http.ErrUseLastResponse
		}
		return nil
	}
	req, err := http.NewRequestWithContext(ctx, "GET", "https://github.com/"+repository+"/releases/download/v"+c.app+"/"+c.file.Name, nil)
	if err != nil {
		return "", err
	}
	res, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return "", errPackage
	}
	f, err := os.CreateTemp(dir, ".download-")
	if err != nil {
		return "", err
	}
	defer os.Remove(f.Name())
	h := sha256.New()
	rd := &progressReader{res.Body, c.file.Size, 0, s.progress}
	n, err := io.Copy(io.MultiWriter(f, h), io.LimitReader(rd, c.file.Size+1))
	if closeErr := f.Close(); err != nil || closeErr != nil || n != c.file.Size || fmt.Sprintf("sha256:%x", h.Sum(nil)) != c.file.Digest {
		return "", errPackage
	}
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	return dst, os.Rename(f.Name(), dst)
}

var errPackage = errors.New("Не удалось проверить пакет обновления.")

func SetAppHandler(s *Service, handler func()) { s.quit = handler }
func (s *Service) ApplyApp() error {
	s.mu.Lock()
	p := s.ready
	if s.phase != "" || p.path == "" || p.version != s.found.app || s.quit == nil {
		s.mu.Unlock()
		return errPackage
	}
	s.phase = "verifying"
	s.mu.Unlock()
	ok := verify(p.path, p.file)
	s.mu.Lock()
	s.phase = ""
	if !ok || s.life.Err() != nil {
		s.ready = prepared{}
		s.mu.Unlock()
		return errPackage
	}
	s.appRequested = true
	s.mu.Unlock()
	s.quit()
	return nil
}

// Проверяем ещё раз после освобождения процессов, файлов и блокировки профилей.
func StartInstaller(s *Service) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.appRequested {
		return nil
	}
	s.appRequested = false
	p := s.ready
	if !verify(p.path, p.file) {
		return errPackage
	}
	if runtime.GOOS == "linux" {
		return exec.Command("xdg-open", p.path).Start()
	}
	return exec.Command(p.path).Start()
}
func BlockClose(s *Service, busy bool) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.appRequested && busy {
		s.appRequested = false
		s.problem = "Дождитесь завершения активных задач."
		return true
	}
	return s.phase == "switching" || s.phase == "verifying"
}
func (s *Service) backgroundDue(now time.Time) bool {
	return s.cfg.Auto && now.Sub(time.Unix(s.cfg.Checked, 0)) >= 6*time.Hour
}
