package codex

import (
	"strings"
	"sync"
	"unicode"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/profiles"
)

// Accounts направляет вызов в процесс владельца даже после смены профиля в окне.
type Accounts struct {
	engine     string
	pick       func(string) (string, error)
	mu         sync.Mutex
	closed     bool
	startup    *profiles.Startup
	open       func(string) error
	emit       func(app.Event)
	list       []HistorySource
	sessions   map[string]*Bridge
	stops      []func()
	adding     *Bridge
	stopAdding func()
}

func NewAccounts(start *profiles.Startup, open func(string) error, emit func(app.Event), pick ...func(string) (string, error)) (*Accounts, func()) {
	a := &Accounts{startup: start, open: open, emit: emit, sessions: make(map[string]*Bridge)}
	if len(pick) > 0 {
		a.pick = pick[0]
	}
	return a, func() {
		a.mu.Lock()
		a.closed = true
		stops := a.stops
		if a.adding != nil {
			stops = append(stops, a.stopAdding)
		}
		a.mu.Unlock()
		var wg sync.WaitGroup
		for _, stop := range stops {
			wg.Go(stop)
		}
		wg.Wait()
	}
}

// PrepareActive начинает восстановление активного профиля до создания окна.
// Вход через браузер возможен только по явной команде из интерфейса.
func PrepareActive(a *Accounts) {
	owner := a.startup.Active()
	if owner == "" {
		return
	}
	if _, err := a.List(); err != nil {
		return
	}
	if b, err := a.session(owner); err == nil {
		b.prepareSession()
	}
}

func (a *Accounts) List() ([]HistorySource, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.closed {
		return nil, ErrDisconnected
	}
	if a.list != nil {
		return a.names(), nil
	}
	items, err := profiles.Chats(a.startup)
	if err != nil {
		return nil, err
	}
	for _, p := range items {
		b, stop := NewBridge(a.startup, a.open, a.emit)
		b.profile = p
		b.cfg = Config{Engine: a.engine, Home: p.Home, Directory: p.Directory}
		a.sessions[p.ID] = b
		a.list = append(a.list, HistorySource{p.ID, p.Name})
		a.stops = append(a.stops, stop)
	}
	return a.names(), nil
}

func (a *Accounts) names() []HistorySource {
	items := append([]HistorySource(nil), a.list...)
	for _, p := range profiles.HistoryProfiles(a.startup) {
		for i := range items {
			if items[i].ID == p.ID {
				items[i].Name = p.Name
				break
			}
		}
	}
	return items
}

func (a *Accounts) AddProfile(local int) (State, error) {
	p, err := profiles.NewChatProfile(a.startup)
	if err != nil {
		return State{}, errSave
	}
	b, stop := NewBridge(a.startup, a.open, a.emit)
	b.profile = p
	b.cfg = Config{Home: p.Home, Directory: p.Directory}
	return a.addProfile(local, b, sync.OnceFunc(stop))
}

func (a *Accounts) addProfile(local int, b *Bridge, stop func()) (State, error) {
	a.mu.Lock()
	if a.closed || a.adding != nil || len(a.list) == 0 {
		a.mu.Unlock()
		stop()
		return State{}, errBusy
	}
	if b.cfg.Engine == "" {
		b.cfg.Engine = a.engine
	}
	a.adding, a.stopAdding = b, stop
	a.mu.Unlock()

	// Вход в браузере не должен блокировать работу остальных профилей.
	state, err := b.Connect(local, true)
	a.mu.Lock()
	a.adding, a.stopAdding = nil, nil
	if err != nil || a.closed {
		a.mu.Unlock()
		stop()
		if err == nil {
			err = ErrDisconnected
		}
		return State{}, err
	}
	a.sessions[state.ProfileID] = b
	a.list = append(a.list, HistorySource{state.ProfileID, b.profile.Email})
	a.stops = append(a.stops, stop)
	a.mu.Unlock()
	return state, nil
}

func (a *Accounts) CancelAddProfile() {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.adding != nil {
		a.adding.Cancel("")
	}
}
func (a *Accounts) session(owner string) (*Bridge, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.closed {
		return nil, ErrDisconnected
	}
	b := a.sessions[owner]
	if b == nil {
		return nil, ErrOwner
	}
	return b, nil
}
func (a *Accounts) Connect(owner string, local int, login bool) (State, error) {
	b, err := a.session(owner)
	if err != nil {
		return State{}, err
	}
	return b.Connect(local, login)
}

func (a *Accounts) RenameProfile(owner, name string) error {
	name = strings.TrimSpace(name)
	if name == "" || len([]rune(name)) > 48 || strings.IndexFunc(name, unicode.IsControl) >= 0 {
		return ErrRequest
	}
	return a.updateProfile(owner, func(p *profiles.ChatProfile) { p.Label = name })
}

func (a *Accounts) SetFullAccess(owner string, enabled bool) error {
	return a.updateProfile(owner, func(p *profiles.ChatProfile) { p.FullAccess = enabled })
}

func (a *Accounts) updateProfile(owner string, change func(*profiles.ChatProfile)) error {
	b, err := a.session(owner)
	if err != nil {
		return err
	}
	if _, err = b.control(true); err != nil {
		return err
	}
	defer b.release()
	if b.client == nil || b.profile.ID != owner {
		return ErrLogin
	}
	next := b.profile
	change(&next)
	if err = b.persist(next); err != nil {
		return errSave
	}
	b.profile.Label, b.profile.FullAccess = next.Label, next.FullAccess
	return nil
}

func (a *Accounts) Logout(owner string) error {
	b, err := a.session(owner)
	if err != nil {
		return err
	}
	return b.Logout()
}
func (a *Accounts) Start(owner string, req app.Request) error {
	b, err := a.session(owner)
	if err != nil {
		return err
	}
	return b.Start(req)
}
func (a *Accounts) Cancel(owner, task string) {
	if b, err := a.session(owner); err == nil {
		b.Cancel(task)
	}
}
func (a *Accounts) Steer(owner, task, text string, images []string, files []app.Attachment) error {
	b, err := a.session(owner)
	if err != nil {
		return err
	}
	return b.Steer(task, text, images, files)
}
func (a *Accounts) Older(owner string, local int, cursor string) (State, error) {
	b, err := a.session(owner)
	if err != nil {
		return State{}, err
	}
	return b.Older(local, cursor)
}
func (a *Accounts) BrowseHistory(owner, profile string, archive bool, cursor string) (HistoryList, error) {
	b, err := a.session(owner)
	if err != nil {
		return HistoryList{}, err
	}
	return b.BrowseHistory(profile, archive, cursor)
}
func (a *Accounts) ReadHistory(owner, profile, id, cursor string, local int) (State, error) {
	b, err := a.session(owner)
	if err != nil {
		return State{}, err
	}
	return b.ReadHistory(profile, id, cursor, local)
}
func (a *Accounts) ChangeHistory(owner, profile, id, action string, confirmed bool) ([]int, error) {
	b, err := a.session(owner)
	if err != nil {
		return nil, err
	}
	return b.ChangeHistory(profile, id, action, confirmed)
}
func (a *Accounts) Screenshot(owner, name string) string {
	b, err := a.session(owner)
	if err != nil {
		return ""
	}
	return b.Screenshot(name)
}

// HasActiveTask учитывает и фоновые профили, включая ожидание разрешения.
func (a *Accounts) HasActiveTask() bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, b := range a.sessions {
		b.mu.Lock()
		active := len(b.turns) != 0
		b.mu.Unlock()
		if active {
			return true
		}
	}
	return false
}

// Limits не занимает слот текущего запроса и не меняет выбранную беседу.
func (a *Accounts) Limits(owner string) (Limits, error) {
	b, err := a.session(owner)
	if err != nil {
		return Limits{}, err
	}
	b.historyMu.Lock()
	c := b.reader
	b.historyMu.Unlock()
	if c == nil {
		return Limits{}, ErrDisconnected
	}
	return c.Limits(b.life)
}
