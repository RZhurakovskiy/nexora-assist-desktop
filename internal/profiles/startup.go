package profiles

type Appearance struct {
	HideEmoji bool   `json:"hideEmoji"`
	Theme     string `json:"theme"`
	Font      string `json:"font"`
}

// В Wails доступны только идентификатор активного профиля и оформление.
type Startup struct {
	appearance Appearance
	session    *Session
	ready      chan struct{}
	active     string
}

func NewStartup() *Startup                { return &Startup{ready: make(chan struct{})} }
func (s *Startup) Active() string         { <-s.ready; return s.active }
func (s *Startup) Appearance() Appearance { <-s.ready; return s.appearance }

func Start(s *Startup) (func(), error) {
	defer close(s.ready)
	root, err := DefaultRoot()
	if err != nil {
		return nil, err
	}
	session, err := Open(root)
	if err != nil {
		return nil, err
	}
	s.active = session.index.activeChat()
	s.appearance = Appearance{
		HideEmoji: session.index.data["hide_emoji"].(bool),
		Theme:     session.index.data["appearance"].(string),
		Font:      session.index.data["font"].(string),
	}
	s.session = session
	return func() { session.Close() }, nil
}

func (s *Startup) NotificationsEnabled() bool {
	if s.session == nil {
		return false
	}
	s.session.chatMu.Lock()
	defer s.session.chatMu.Unlock()
	return s.session.index.data["mute_notifications"] == false
}
func (s *Startup) ProfileName(id string) string {
	if s.session == nil {
		return ""
	}
	s.session.chatMu.Lock()
	defer s.session.chatMu.Unlock()
	for _, p := range s.session.index.Profiles {
		if p.ID == id {
			return p.Name
		}
	}
	return ""
}
