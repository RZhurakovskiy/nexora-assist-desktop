package updates

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/engine"
)

type installed struct{ Version, Sum string }
type settings struct {
	Auto, Background         bool
	Active, Previous, Staged installed
	Hashes                   map[string]string
	Checked                  int64
}
type Status struct {
	Percent      int    `json:"percent"`
	AppAvailable bool   `json:"appAvailable"`
	AppReady     bool   `json:"appReady"`
	Version      string `json:"version"`
	Engine       string `json:"engine"`
	AppUpdate    string `json:"appUpdate"`
	Latest       string `json:"latest"`
	Candidate    string `json:"candidate"`
	Previous     string `json:"previous"`
	Checked      int64  `json:"checked"`
	Auto         bool   `json:"auto"`
	Background   bool   `json:"background"`
	Downloaded   bool   `json:"downloaded"`
	Phase        string `json:"phase"`
	Error        string `json:"error"`
	Notice       string `json:"notice"`
}
type Switch func(ctx context.Context, dir string, commit func() error) (bool, error)
type Service struct {
	percent                 int
	ready                   prepared
	quit                    func()
	appRequested            bool
	mu                      sync.Mutex
	life                    context.Context
	cancel                  context.CancelFunc
	wg                      sync.WaitGroup
	stop                    context.CancelFunc
	client                  *http.Client
	root, bundled           string
	cfg                     settings
	found                   catalog
	phase, message, problem string
	activate                Switch
	open                    func(string)
}

func New(root, bundled string, activate Switch, open func(string)) *Service {
	ctx, cancel := context.WithCancel(context.Background())
	s := &Service{root: root, bundled: bundled, life: ctx, cancel: cancel, client: engine.Client(), activate: activate, open: open}
	s.client.Transport = monitor{http.DefaultTransport, s.progress}
	s.cfg.Auto = true
	if data, err := os.ReadFile(filepath.Join(root, "state.json")); err == nil {
		var saved settings
		if json.Unmarshal(data, &saved) == nil {
			s.cfg = saved
		}
	}
	bundle := engine.Version(bundled)
	if bundle == "" {
		bundle = engine.Bundled
	}
	if !s.valid(s.cfg.Active) || engine.Newer(bundle, s.cfg.Active.Version) {
		if s.cfg.Active.Version != "" && !s.valid(s.cfg.Active) {
			s.problem = "Установленный движок недоступен. Используется встроенный Codex."
		}
		s.cfg.Active = installed{Version: bundle}
		s.cfg.Previous = installed{}
	}
	if !s.valid(s.cfg.Previous) || s.cfg.Previous == s.cfg.Active {
		s.cfg.Previous = installed{}
	}
	if !s.valid(s.cfg.Staged) || !engine.Newer(s.cfg.Staged.Version, s.cfg.Active.Version) {
		s.cfg.Staged = installed{}
	}
	return s
}

func (s *Service) dir(i installed) string {
	if i.Sum == "" {
		return s.bundled
	}
	return filepath.Join(s.root, "codex-"+i.Version+"-"+i.Sum[:16])
}
func (s *Service) valid(i installed) bool {
	if !engine.Valid(i.Version) {
		return false
	}
	if i.Sum != "" && !validSum.MatchString(i.Sum) {
		return false
	}
	if engine.Version(s.dir(i)) != i.Version {
		return false
	}
	if i.Sum == "" {
		return true
	}
	return intact(s.dir(i), s.cfg.Hashes[i.Sum])
}
func intact(dir, hash string) bool { return hash != "" && engine.Fingerprint(dir) == hash }
func Initial(s *Service) string    { return s.dir(s.cfg.Active) }
func Start(s *Service) {
	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		timer := time.NewTimer(15 * time.Second)
		defer timer.Stop()
		for {
			select {
			case <-s.life.Done():
				return
			case <-timer.C:
				s.mu.Lock()
				if s.backgroundDue(time.Now()) {
					s.start("checking", false)
				}
				s.mu.Unlock()
				timer.Reset(time.Hour)
			}
		}
	}()
}
func Close(s *Service) {
	s.mu.Lock()
	s.cancel()
	s.mu.Unlock()
	s.wg.Wait()
	s.client.CloseIdleConnections()
}

func (s *Service) save(next settings) error {
	if !filepath.IsAbs(s.root) {
		return errors.New("каталог обновлений недоступен")
	}
	if err := os.MkdirAll(s.root, 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(s.root, ".state-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	err = json.NewEncoder(f).Encode(next)
	if err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err == nil {
		err = os.Rename(f.Name(), filepath.Join(s.root, "state.json"))
	}
	if err == nil {
		s.cfg = next
	}
	return err
}
func (s *Service) Status() Status {
	s.mu.Lock()
	defer s.mu.Unlock()
	target := s.target()
	return Status{Percent: s.percent, AppAvailable: s.found.file.Name != "", AppReady: s.ready.path != "" && s.ready.version == s.found.app, Version: AppVersion, Engine: s.cfg.Active.Version, Previous: s.cfg.Previous.Version, Checked: s.cfg.Checked, Auto: s.cfg.Auto, Background: s.cfg.Background, Phase: s.phase, Notice: s.message, Error: s.problem, AppUpdate: s.found.app, Latest: s.found.upstream, Candidate: target.Version, Downloaded: target.Version != "" && target == s.cfg.Staged}
}
func (s *Service) target() installed {
	if engine.Newer(s.found.engine, s.cfg.Active.Version) {
		return installed{s.found.engine, s.found.sum}
	}
	return installed{}
}
func (s *Service) Preferences(auto, background bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	cfg := s.cfg
	cfg.Auto = auto
	cfg.Background = background
	if err := s.save(cfg); err != nil {
		return errors.New("Не удалось сохранить настройки обновлений.")
	}
	return nil
}
func (s *Service) OpenRelease(app bool) {
	s.mu.Lock()
	url := releasePage + "v" + AppVersion
	if app && s.found.app != "" {
		url = releasePage + "v" + s.found.app
	}
	if !app {
		v := s.found.upstream
		if v == "" {
			v = s.cfg.Active.Version
		}
		if s.target().Version != "" {
			v = s.target().Version
		}
		if engine.Valid(v) {
			url = changelog + v
		}
	}
	s.mu.Unlock()
	if url != "" {
		s.open(url)
	}
}
func (s *Service) Check()    { s.mu.Lock(); defer s.mu.Unlock(); s.start("checking", false) }
func (s *Service) Install()  { s.mu.Lock(); defer s.mu.Unlock(); s.start("downloading", true) }
func (s *Service) Rollback() { s.mu.Lock(); defer s.mu.Unlock(); s.start("waiting", true) }
func (s *Service) Cancel() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stop != nil && s.phase != "switching" {
		s.stop()
	}
}

func (s *Service) start(phase string, apply bool) {
	if s.phase != "" || s.life.Err() != nil {
		return
	}
	candidate := s.target()
	rollback := phase == "waiting"
	if rollback {
		candidate = s.cfg.Previous
	}
	if apply && candidate.Version == "" {
		return
	}
	ctx, cancel := context.WithCancel(s.life)
	s.percent = 0
	s.phase, s.stop, s.problem, s.message = phase, cancel, "", ""
	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		defer cancel()
		err := s.run(ctx, candidate, apply, rollback)
		s.mu.Lock()
		defer s.mu.Unlock()
		s.percent = 0
		s.phase, s.stop = "", nil
		if err != nil {
			if ctx.Err() != nil {
				s.message = "Обновление отменено."
			} else {
				s.problem = err.Error()
			}
		}
	}()
}
func (s *Service) run(ctx context.Context, target installed, apply, rollback bool) error {
	if !apply {
		found, err := lookup(ctx, s.client)
		s.mu.Lock()
		if err == nil || found.app != "" || found.engine != "" {
			s.found = found
		}
		if err == nil {
			next := s.cfg
			next.Checked = time.Now().Unix()
			if s.save(next) != nil {
				err = errors.New("Не удалось записать результат проверки.")
			}
		}
		target = s.target()
		download := s.cfg.Background && target.Version != "" && err == nil
		if download {
			s.phase = "downloading"
		}
		s.mu.Unlock()
		if err != nil {
			return errors.New("Не удалось проверить обновления. Проверьте подключение к GitHub и npm и повторите позже.")
		}
		if !download {
			return nil
		}
	}
	if !rollback {
		s.mu.Lock()
		hash := s.cfg.Hashes[target.Sum]
		cached := target == s.cfg.Staged || target == s.cfg.Previous
		s.mu.Unlock()
		ready := cached && intact(s.dir(target), hash)
		if !ready {
			dir := s.dir(target)
			if cached || hash != "" {
				// Повреждённую копию оставляем для диагностики и загружаем чистую.
				if _, e := os.Lstat(dir); e == nil {
					if os.Rename(dir, dir+".bad-"+time.Now().Format("20060102150405")) != nil {
						return errPackage
					}
				}
			}
			if err := engine.Install(ctx, s.client, dir, target.Version, target.Sum); err != nil {
				return errors.New("Не удалось загрузить или проверить пакет Codex. Текущая версия сохранена.")
			}
			s.mu.Lock()
			next := s.cfg
			old := next.Staged
			next.Staged = target
			if next.Hashes == nil {
				next.Hashes = map[string]string{}
			}
			next.Hashes[target.Sum] = engine.Fingerprint(dir)
			if next.Hashes[target.Sum] == "" {
				s.mu.Unlock()
				return errPackage
			}
			err := s.save(next)
			if err == nil {
				s.discard(old)
			} else {
				s.discard(target)
			}
			s.mu.Unlock()
			if err != nil {
				return errors.New("Не удалось сохранить загруженную версию.")
			}
		}
		if !apply {
			return nil
		}
	}
	if !s.valid(target) {
		return errors.New("Файлы версии недоступны.")
	}
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		s.mu.Lock()
		s.phase = "switching"
		s.mu.Unlock()
		ok, err := s.activate(ctx, s.dir(target), func() error {
			s.mu.Lock()
			defer s.mu.Unlock()
			if err := ctx.Err(); err != nil {
				return err
			}
			next := s.cfg
			old := next.Previous
			next.Previous, next.Active = next.Active, target
			if next.Staged == target {
				next.Staged = installed{}
			}
			if err := s.save(next); err != nil {
				return err
			}
			s.discard(old)
			return nil
		})
		if err != nil {
			return errors.New("Проверка запуска Codex не пройдена. Текущая версия осталась активной.")
		}
		s.mu.Lock()
		if ok {
			s.message = "Версия Codex активирована."
			s.mu.Unlock()
			return nil
		}
		s.phase = "waiting"
		s.mu.Unlock()
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
		}
	}
}
func (s *Service) discard(i installed) {
	if i.Sum == "" || i == s.cfg.Active || i == s.cfg.Previous || i == s.cfg.Staged || !validSum.MatchString(i.Sum) || !engine.Valid(i.Version) {
		return
	}
	// Удаляем только собственную устаревшую копию в каталоге обновлений.
	_ = os.RemoveAll(s.dir(i))
}
