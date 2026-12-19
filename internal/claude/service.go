// Package claude изолирует профили Messages API от данных и процессов Codex.
package claude

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/profiles"
	"github.com/google/uuid"
	"github.com/zalando/go-keyring"
)

var (
	errStorage = errors.New("Не удалось прочитать или сохранить данные API-профиля.")
	errVault   = errors.New("Хранилище ключей ОС недоступно или ключ не найден. Проверьте доступ и введите ключ заново.")
	errAddress = errors.New("Укажите адрес HTTPS без пароля, параметров и фрагмента.")
	errKey     = errors.New("Введите API-ключ для этого адреса.")
	errProfile = errors.New("Проверьте имя профиля и идентификатор модели.")
	errBusy    = errors.New("Дождитесь завершения текущей операции.")
	errHistory = errors.New("Беседа недоступна.")
	modelID    = regexp.MustCompile("^[a-zA-Z0-9][a-zA-Z0-9_./:@+-]{0,159}$")
)

const vaultName = "Nexora Assist Desktop Claude"

type Profile struct {
	Protocol string             `json:"protocol"`
	Models   []Model            `json:"models"`
	Sources  map[string]string  `json:"sources"`
	Selected string             `json:"selected"`
	Settings map[string]Options `json:"settings"`
	Study    string             `json:"study"`
	Offline  bool               `json:"offline"`
	ID       string             `json:"id"`
	Name     string             `json:"name"`
	Address  string             `json:"address"`
	Model    string             `json:"model"`
	Bearer   bool               `json:"bearer"`
	Usage    Usage              `json:"usage"`
	Rates    map[string]float64 `json:"rates"`
}
type Form struct {
	Protocol string `json:"protocol"`
	ID       string `json:"id"`
	Name     string `json:"name"`
	Address  string `json:"address"`
	Model    string `json:"model"`
	Bearer   bool   `json:"bearer"`
	Key      string `json:"key"`
}
type record struct {
	Profile
	Ref     string
	Created int64
	Last    string
	Chats   map[string]conversation
}
type job struct {
	shared bool
	local  int
	cancel context.CancelFunc
}
type account struct {
	record
	folders  map[int]string
	local    map[int]string
	jobs     map[string]job
	checking bool
}
type vault struct {
	get    func(string, string) (string, error)
	set    func(string, string, string) error
	remove func(string, string) error
}
type Service struct {
	mu          sync.Mutex
	dir         string
	accounts    map[string]*account
	vault       vault
	client      *http.Client
	emit        func(app.Event)
	ctx         context.Context
	cancel      context.CancelFunc
	wg          sync.WaitGroup
	probeResult *checkedBalance
	catalogs    map[[32]byte]Catalog
	folder      func() (string, error)
	permissions map[string]permission
}

// Сохраняем результат проверки нового ключа до подтверждения формы.
// Сам ключ остаётся только в аргументах текущего вызова.
type checkedBalance struct {
	fingerprint [32]byte
	value       balance
	at          time.Time
}

func (f Form) fingerprint() [32]byte {
	f.Name = ""
	f.Model = ""
	b, _ := json.Marshal(f)
	return sha256.Sum256(b)
}

func New(emit func(app.Event)) (*Service, func()) {
	root, err := profiles.DefaultRoot()
	if err != nil {
		root = ""
	}
	s := open(root, emit)
	return s, s.close
}
func open(root string, emit func(app.Event)) *Service {
	ctx, cancel := context.WithCancel(context.Background())
	s := &Service{catalogs: map[[32]byte]Catalog{}, permissions: map[string]permission{}, ctx: ctx, cancel: cancel, emit: emit, accounts: map[string]*account{},
		vault:  vault{keyring.Get, keyring.Set, keyring.Delete},
		client: &http.Client{Timeout: 10 * time.Minute, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	if root == "" {
		return s
	}
	dir := filepath.Join(root, "claude-v1")
	files, err := os.ReadDir(dir)
	if err != nil && !os.IsNotExist(err) {
		return s
	}
	for _, f := range files {
		if filepath.Ext(f.Name()) != ".json" {
			continue
		}
		b, err := os.ReadFile(filepath.Join(dir, f.Name()))
		var r record
		if err != nil || json.Unmarshal(b, &r) != nil || r.ID+".json" != f.Name() || !strings.HasPrefix(r.ID, "claude-") || r.Chats == nil || r.Rates == nil {
			return s
		}
		if r.Protocol == "" {
			r.Protocol = "anthropic"
			r.Usage.migrate()
			for id := range r.Rates {
				if r.Sources == nil {
					r.Sources = map[string]string{}
				}
				r.Sources[id] = "manual"
			}
		}
		s.accounts[r.ID] = newAccount(r)
	}
	s.dir = dir
	return s
}
func newAccount(r record) *account {
	if r.Settings == nil {
		r.Settings = map[string]Options{}
	}
	if r.Sources == nil {
		r.Sources = map[string]string{}
	}
	return &account{folders: map[int]string{}, record: r, local: map[int]string{}, jobs: map[string]job{}}
}
func (s *Service) close() {
	s.mu.Lock()
	s.cancel()
	s.mu.Unlock()
	s.wg.Wait()
}
func (s *Service) HasActiveTask() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, a := range s.accounts {
		if len(a.jobs) > 0 {
			return true
		}
	}
	return false
}
func (s *Service) List() ([]Profile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.dir == "" {
		return nil, errStorage
	}
	list := []Profile{}
	for _, a := range s.accounts {
		list = append(list, a.Profile)
	}
	sort.Slice(list, func(i, j int) bool { return s.accounts[list[i].ID].Created < s.accounts[list[j].ID].Created })
	return list, nil
}

// Публикуем новую версию записи только после успешной записи на диск.
func (s *Service) commit(a *account, r record) error {
	if s.dir == "" || os.MkdirAll(s.dir, 0700) != nil {
		return errStorage
	}
	f, err := os.CreateTemp(s.dir, ".profile-*")
	if err != nil {
		return errStorage
	}
	defer os.Remove(f.Name())
	err = json.NewEncoder(f).Encode(r)
	if err == nil {
		err = f.Sync()
	}
	if f.Close() != nil || err != nil || os.Rename(f.Name(), filepath.Join(s.dir, r.ID+".json")) != nil {
		return errStorage
	}
	a.record = r
	s.accounts[r.ID] = a
	return nil
}

func normalize(address string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(address))
	if err != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.RawPath != "" || strings.Contains(u.Path, "..") || len(address) > 512 {
		return "", errAddress
	}
	if u.Scheme != "https" && !(u.Scheme == "http" && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1")) {
		return "", errAddress
	}
	u.Host = strings.ToLower(u.Host)
	u.Path = strings.TrimSuffix(strings.TrimSuffix(strings.TrimSuffix(strings.TrimRight(u.Path, "/"), "/v1/messages"), "/v1/chat/completions"), "/v1")
	return u.String(), nil
}
func validName(name string) bool {
	return name != "" && len([]rune(name)) <= 48 && strings.IndexFunc(name, unicode.IsControl) < 0
}
func (f *Form) validate() error {
	if f.Protocol == "" {
		f.Protocol = "anthropic"
	}
	if f.Protocol != "anthropic" && f.Protocol != "openai" {
		return errProfile
	}
	var err error
	f.Address, err = normalize(f.Address)
	if err != nil {
		return err
	}
	f.Name = strings.TrimSpace(f.Name)
	if f.Name == "" && f.ID == "" {
		f.Name = "API"
		if f.Protocol == "anthropic" {
			f.Name = "Claude"
		}
	}
	f.Model = strings.TrimSpace(f.Model)
	f.Key = strings.TrimSpace(f.Key)
	if !validName(f.Name) || !modelID.MatchString(f.Model) || strings.Contains(f.Model, "..") {
		return errProfile
	}
	if len(f.Key) > 2048 || strings.IndexFunc(f.Key, func(c rune) bool { return c < 33 || c > 126 }) >= 0 {
		return errKey
	}
	if f.Key != "" && (strings.Contains(f.Address, f.Key) || strings.Contains(f.Model, f.Key) || strings.Contains(f.Name, f.Key)) {
		return errKey
	}
	return nil
}

// Привязка ключа к адресату действует даже при ручном изменении файла профиля.
func (r record) credential() string {
	return fmt.Sprintf("%s-%x-%s", r.ID, sha256.Sum256([]byte(r.Address)), r.Ref)
}
func (s *Service) secret(r record) (string, error) {
	key, err := s.vault.get(vaultName, r.credential())
	if err != nil || key == "" {
		return "", errVault
	}
	return key, nil
}
func (s *Service) Save(f Form) (Profile, error) {
	if err := f.validate(); err != nil {
		return Profile{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.dir == "" || s.ctx.Err() != nil {
		return Profile{}, errStorage
	}
	a := s.accounts[f.ID]
	if f.ID == "" {
		a = newAccount(record{Profile: Profile{ID: "claude-" + uuid.NewString(), Rates: map[string]float64{}}, Created: time.Now().UnixNano(), Chats: map[string]conversation{}})
	}
	if a == nil {
		return Profile{}, errProfile
	}
	if len(a.jobs) > 0 || a.checking {
		return Profile{}, errBusy
	}
	r := a.record
	if (r.Offline || r.Address != f.Address) && f.Key == "" {
		return Profile{}, errKey
	}
	r.Name, r.Address, r.Model, r.Bearer = f.Name, f.Address, f.Model, f.Bearer
	previous := a.record
	r.Protocol = f.Protocol
	r.Offline = false
	if previous.Model != r.Model {
		r.Selected = r.Model
	}
	if previous.Protocol != f.Protocol || previous.Bearer != f.Bearer {
		r.Models = nil
	}
	if previous.Address != r.Address {
		r.Last = ""
		r.Rates = map[string]float64{}
	}
	if f.Key != "" {
		// Пакет привязан к ключу. Суммарный расход остаётся у профиля.
		changed := previous.Address != r.Address || previous.Offline
		if !changed {
			old, e := s.secret(previous)
			changed = e != nil || old != f.Key
		}
		if changed {
			r.Usage.clearBalance()
			r.Rates = map[string]float64{}
			r.Sources = map[string]string{}
			r.Models = nil
			r.Selected = r.Model
		}
		if check := s.probeResult; check != nil && time.Since(check.at) < 5*time.Minute && check.fingerprint == f.fingerprint() {
			r.Usage.apply(0, 1, check.value)
			r.Usage.Updated = check.at.Unix()
		}
		if changed {
			r.Ref = uuid.NewString()
		}
		if changed && s.vault.set(vaultName, r.credential(), f.Key) != nil {
			return Profile{}, errVault
		}
	}
	if cat, ok := s.catalogs[f.fingerprint()]; ok && time.Since(cat.at) < 5*time.Minute {
		if f.Key == "" || r.Usage.Updated >= cat.at.Unix() {
			cat.Usage = Usage{}
		}
		r.mergeCatalog(cat)
		delete(s.catalogs, f.fingerprint())
	}
	if err := s.commit(a, r); err != nil {
		if r.Ref != previous.Ref {
			s.vault.remove(vaultName, r.credential())
		}
		return Profile{}, err
	}
	if previous.Ref != "" && previous.Ref != r.Ref {
		s.vault.remove(vaultName, previous.credential())
	}
	s.probeResult = nil
	return r.Profile, nil
}
func (s *Service) RenameProfile(id, name string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	name = strings.TrimSpace(name)
	a := s.accounts[id]
	if a == nil || !validName(name) {
		return errProfile
	}
	r := a.record
	r.Name = name
	return s.commit(a, r)
}
