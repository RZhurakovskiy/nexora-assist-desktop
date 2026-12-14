package profiles

import (
	"encoding/json"
	"errors"
	uid "github.com/google/uuid"
	"os"
	"path/filepath"
)

// ChatProfile используется только в Go. Путь и владелец не входят в контракт Wails.
type ChatProfile struct {
	ID, Name, Home, Directory, Owner, Email, Model, Last string
	save                                                 func(ChatProfile) error
}

func (p ChatProfile) Save() error { return p.save(p) }

func Chat(s *Startup) (ChatProfile, error) {
	<-s.ready
	if s.session == nil {
		return ChatProfile{}, ErrIndex
	}
	return chatProfile(s.session)
}
func chatProfile(s *Session) (ChatProfile, error) {
	s.chatMu.Lock()
	defer s.chatMu.Unlock()
	return profileByID(s, s.Active())
}

// Chats возвращает только профили из проверенного индекса.
func Chats(start *Startup) ([]ChatProfile, error) {
	<-start.ready
	s := start.session
	if s == nil {
		return nil, ErrIndex
	}
	s.chatMu.Lock()
	defer s.chatMu.Unlock()
	var list []ChatProfile
	for _, item := range s.index.Profiles {
		p, err := profileByID(s, item.ID)
		if err != nil {
			return nil, err
		}
		p.Name = item.Name
		list = append(list, p)
	}
	if len(list) == 0 {
		p, err := profileByID(s, "")
		if err != nil {
			return nil, err
		}
		list = append(list, p)
	}
	return list, nil
}
func profileByID(s *Session, id string) (ChatProfile, error) {
	root := filepath.Dir(s.file.Name())
	if id == "" {
		id = uid.NewString()
	}
	dirs := paths(root, id, "")
	p := ChatProfile{ID: id, Home: dirs.Home, Directory: dirs.Conversations}
	pos := -1
	for n, profile := range s.index.Profiles {
		if profile.ID == id {
			pos = n
			raw := s.index.data["profiles"].([]any)[n].(object)
			p.Owner = raw["owner"].(string)
			p.Email = raw["email"].(string)
			mode := raw["modes"].([]any)[1].(object)
			p.Last = mode["thread"].(string)
			p.Model, _ = mode["model"].(string)
			break
		}
	}
	p.save = func(value ChatProfile) error {
		s.chatMu.Lock()
		defer s.chatMu.Unlock()
		if value.ID != id || value.Owner == "" && value.Email == "" {
			return ErrIndex
		}
		old, err := regular(filepath.Join(root, filename))
		if errors.Is(err, os.ErrNotExist) && len(s.index.Profiles) == 0 {
			old = nil
		} else if err != nil {
			return err
		}
		raw := old
		if raw == nil {
			raw = []byte(`{"profiles":[]}`)
		}
		next, err := parse(root, raw)
		if err != nil {
			return err
		}
		list := next.data["profiles"].([]any)
		n := pos
		if n < 0 {
			if len(list) > 0 {
				return ErrIndex
			}
			fresh := object{"id": id, "label": "", "owner": "", "email": "", "plan": "", "workspace": "", "chat": true}
			if !validProfile(fresh) {
				return ErrIndex
			}
			list = append(list, fresh)
			n = 0
			next.data["profiles"] = list
			next.data["active"] = id
		} else if n >= len(list) || next.Profiles[n].ID != id {
			return ErrIndex
		}
		entry := list[n].(object)
		mode := entry["modes"].([]any)[1].(object)
		if entry["owner"] == value.Owner && entry["email"] == value.Email && mode["thread"] == value.Last {
			return nil
		}
		entry["owner"] = value.Owner
		entry["email"] = value.Email
		mode["thread"] = value.Last
		data, err := json.MarshalIndent(next, "", "  ")
		if err != nil {
			return err
		}
		updated, err := parse(root, data)
		if err != nil {
			return err
		}
		if _, err = (transaction{root, available}).replace(old, data); err != nil {
			return err
		}
		pos = n
		s.index = updated
		return nil
	}
	return p, nil
}

// HistoryProfiles читает общий индекс под той же блокировкой, что и Save.
func HistoryProfiles(s *Startup) []ChatProfile {
	if s == nil || s.session == nil {
		return nil
	}
	s.session.chatMu.Lock()
	defer s.session.chatMu.Unlock()
	index := s.session.index
	var list []ChatProfile
	for n, p := range index.Profiles {
		raw := index.data["profiles"].([]any)[n].(object)
		profile := ChatProfile{ID: p.ID, Name: p.Name, Home: p.Paths.Home, Directory: p.Paths.Conversations, Owner: raw["owner"].(string), Email: raw["email"].(string)}
		if profile.Owner != "" || profile.Email != "" {
			list = append(list, profile)
		}
	}
	return list
}
