package profiles

type Appearance struct {
	Theme string `json:"theme"`
	Font  string `json:"font"`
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
	s.active = session.Active()
	s.appearance = Appearance{
		Theme: session.index.data["appearance"].(string),
		Font:  session.index.data["font"].(string),
	}
	s.session = session
	return func() { session.Close() }, nil
}
