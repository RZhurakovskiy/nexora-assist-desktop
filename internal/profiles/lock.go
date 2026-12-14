package profiles

import (
	"errors"
	"os"
	"path/filepath"
	"sync"
)

var ErrBusy = errors.New("хранилище занято или блокировка недоступна")

// Дескриптор остаётся открытым на всё время работы, как в main.rs.
func acquire(root string) (*os.File, error) {
	f, err := os.OpenFile(filepath.Join(root, "instance.lock"), os.O_CREATE|os.O_WRONLY, 0600)
	if err != nil {
		return nil, ErrBusy
	}
	if err = lock(f); err != nil {
		f.Close()
		return nil, ErrBusy
	}
	return f, nil
}

// Session не передаёт Wails содержимое индекса.
type Session struct {
	chatMu sync.Mutex
	file   *os.File
	index  *Index
}

func Open(root string) (*Session, error) {
	if err := os.MkdirAll(root, 0700); err != nil {
		return nil, err
	}
	f, err := acquire(root)
	if err != nil {
		return nil, err
	}
	index, err := Read(root)
	if errors.Is(err, os.ErrNotExist) {
		if _, pending := os.Lstat(filepath.Join(root, "profiles.new")); errors.Is(pending, os.ErrNotExist) {
			index, err = parse(root, []byte(`{"profiles":[]}`))
		}
	}
	if err != nil {
		f.Close()
		return nil, ErrIndex
	}
	return &Session{file: f, index: index}, nil
}
func (s *Session) Close() error   { return s.file.Close() }
func (s *Session) Active() string { return s.index.Active }
