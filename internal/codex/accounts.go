package codex

import (
	"sync"

	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/app"
	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/profiles"
)

// Accounts направляет вызов в процесс владельца даже после смены профиля в окне.
type Accounts struct {
	pick     func(string) (string, error)
	mu       sync.Mutex
	closed   bool
	startup  *profiles.Startup
	open     func(string) error
	emit     func(app.Event)
	list     []HistorySource
	sessions map[string]*Bridge
	stops    []func()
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
		a.mu.Unlock()
		var wg sync.WaitGroup
		for _, stop := range stops {
			wg.Go(stop)
		}
		wg.Wait()
	}
}
func (a *Accounts) List() ([]HistorySource, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.closed {
		return nil, ErrDisconnected
	}
	if a.list != nil {
		return a.list, nil
	}
	items, err := profiles.Chats(a.startup)
	if err != nil {
		return nil, err
	}
	for _, p := range items {
		b, stop := NewBridge(a.startup, a.open, a.emit)
		b.profile = p
		b.cfg = Config{Home: p.Home, Directory: p.Directory}
		a.sessions[p.ID] = b
		a.list = append(a.list, HistorySource{p.ID, p.Name})
		a.stops = append(a.stops, stop)
	}
	return a.list, nil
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
func (a *Accounts) Steer(owner, task, text string) error {
	b, err := a.session(owner)
	if err != nil {
		return err
	}
	return b.Steer(task, text)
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
