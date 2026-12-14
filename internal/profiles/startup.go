package profiles

// Startup публикует только идентификатор активного профиля.
type Startup struct {
	session *Session
	ready   chan struct{}
	active  string
}

func NewStartup() *Startup        { return &Startup{ready: make(chan struct{})} }
func (s *Startup) Active() string { <-s.ready; return s.active }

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
	s.session = session
	return func() { session.Close() }, nil
}
