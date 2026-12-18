package profiles

import (
	"encoding/json"
	"errors"
	uid "github.com/google/uuid"
	"os"
	"path/filepath"
	"strings"
)

// ChatProfile используется только в Go. Путь и владелец не входят в контракт Wails.
type ChatProfile struct {
	Label, AccountName                                   string
	FullAccess                                           bool
	Project, DefaultProject, Effort, Study               string
	ProjectMode                                          bool
	OtherLast, OtherModel, OtherEffort                   string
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

// Старый клиент оставлял в индексе пустую запись для следующего входа.
// Не меняем сам индекс и позиции записей, которые использует Save.
func (i *Index) placeholder(n int) bool {
	raw := i.data["profiles"].([]any)[n].(object)
	if raw["owner"] != "" || raw["email"] != "" || i.Profiles[n].Name != "Новый аккаунт" {
		return false
	}
	for _, mode := range raw["modes"].([]any) {
		if mode.(object)["thread"] != "" {
			return false
		}
	}
	return true
}

func (i *Index) activeChat() string {
	first := ""
	for n, item := range i.Profiles {
		if i.placeholder(n) {
			continue
		}
		if item.ID == i.Active {
			return item.ID
		}
		if first == "" {
			first = item.ID
		}
	}
	return first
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
	for n, item := range s.index.Profiles {
		if s.index.placeholder(n) {
			continue
		}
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

var ErrDuplicateAccount = errors.New("Этот аккаунт уже добавлен. Выберите другой аккаунт в браузере.")

func NewChatProfile(start *Startup) (ChatProfile, error) {
	<-start.ready
	s := start.session
	if s == nil {
		return ChatProfile{}, ErrIndex
	}
	s.chatMu.Lock()
	defer s.chatMu.Unlock()
	if len(s.index.Profiles) == 0 {
		return ChatProfile{}, ErrIndex
	}
	return profileByID(s, "")
}

func profileByID(s *Session, id string) (ChatProfile, error) {
	root := filepath.Dir(s.file.Name())
	if id == "" {
		id = uid.NewString()
	}
	dirs := paths(root, id, "")
	p := ChatProfile{ID: id, Home: dirs.Home, Directory: dirs.Conversations, Project: dirs.Project, DefaultProject: dirs.Project, Study: "off"}
	pos := -1
	for n, profile := range s.index.Profiles {
		if profile.ID == id {
			pos = n
			raw := s.index.data["profiles"].([]any)[n].(object)
			p.Owner = raw["owner"].(string)
			p.Email = raw["email"].(string)
			p.Label, _ = raw["label"].(string)
			p.AccountName, _ = raw["nexoraAccountName"].(string)
			p.FullAccess, _ = raw["nexoraFullAccess"].(bool)
			p.Project = profile.Paths.Project
			p.Study = raw["study"].(string)
			p.ProjectMode = !raw["chat"].(bool)
			index := 1
			if p.ProjectMode {
				index = 0
			}
			other := raw["modes"].([]any)[1-index].(object)
			p.OtherLast = other["thread"].(string)
			p.OtherModel, _ = other["model"].(string)
			p.OtherEffort = other["effort"].(string)
			mode := raw["modes"].([]any)[index].(object)
			p.Effort = mode["effort"].(string)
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
			for _, item := range list {
				existing := item.(object)
				if value.Owner != "" && existing["owner"] != "" {
					if existing["owner"] == value.Owner {
						return ErrDuplicateAccount
					}
				} else if value.Email != "" && strings.EqualFold(existing["email"].(string), value.Email) {
					return ErrDuplicateAccount
				}
			}
			fresh := object{"id": id, "label": "", "owner": "", "email": "", "plan": "", "workspace": "", "chat": true}
			if !validProfile(fresh) {
				return ErrIndex
			}
			list = append(list, fresh)
			n = len(list) - 1
			next.data["profiles"] = list
			next.data["active"] = id
		} else if n >= len(list) || next.Profiles[n].ID != id {
			return ErrIndex
		}
		entry := list[n].(object)
		index := 1
		if value.ProjectMode {
			index = 0
		}
		mode := entry["modes"].([]any)[index].(object)
		currentModel, _ := mode["model"].(string)
		accountName, _ := entry["nexoraAccountName"].(string)
		access, _ := entry["nexoraFullAccess"].(bool)
		if value.Label == entry["label"] && value.AccountName == accountName && value.FullAccess == access && value.Project == p.Project && entry["owner"] == value.Owner && entry["email"] == value.Email && mode["thread"] == value.Last && entry["chat"] == !value.ProjectMode && entry["study"] == value.Study && currentModel == value.Model && mode["effort"] == value.Effort {
			return nil
		}
		entry["label"] = value.Label
		entry["nexoraAccountName"] = value.AccountName
		entry["nexoraFullAccess"] = value.FullAccess
		entry["owner"] = value.Owner
		entry["email"] = value.Email
		mode["thread"] = value.Last
		// Проект может определиться, когда пользователь уже вернулся в чат.
		if value.Project != p.Project {
			entry["project"] = value.Project
		}
		entry["chat"] = !value.ProjectMode
		entry["study"] = value.Study
		mode["effort"] = value.Effort
		if value.Model != "" {
			mode["model"] = value.Model
		}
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
		p.Project = value.Project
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
		profile := ChatProfile{
			ID: p.ID, Name: p.Name, Home: p.Paths.Home, Directory: p.Paths.Conversations,
			Project: p.Paths.Project, DefaultProject: paths(filepath.Dir(s.session.file.Name()), p.ID, "").Project,
			Owner: raw["owner"].(string), Email: raw["email"].(string),
		}
		if profile.Owner != "" || profile.Email != "" {
			list = append(list, profile)
		}
	}
	return list
}

func (p *ChatProfile) Toggle() {
	p.ProjectMode = !p.ProjectMode
	p.Model, p.OtherModel = p.OtherModel, p.Model
	p.Last, p.OtherLast = p.OtherLast, p.Last
	p.Effort, p.OtherEffort = p.OtherEffort, p.Effort
}
func (s *Startup) Notes() []string {
	result := []string{}
	if s == nil || s.session == nil {
		return result
	}
	session := s.session
	session.chatMu.Lock()
	defer session.chatMu.Unlock()
	for _, v := range session.index.data["notes"].([]any) {
		result = append(result, v.(string))
	}
	return result
}
func (s *Startup) SetNotifications(enabled bool) error {
	return s.saveField("mute_notifications", !enabled)
}
func (s *Startup) SaveNotes(notes []string) error {
	if len(notes) > 256 {
		return ErrIndex
	}
	for _, note := range notes {
		if len(note) > 16384 {
			return ErrIndex
		}
	}
	return s.saveField("notes", append([]string{}, notes...))
}
func (s *Startup) saveField(key string, value any) error {
	<-s.ready
	session := s.session
	if session == nil {
		return ErrIndex
	}
	session.chatMu.Lock()
	defer session.chatMu.Unlock()
	root := filepath.Dir(session.file.Name())
	old, err := regular(filepath.Join(root, filename))
	if err != nil {
		return ErrIndex
	}
	next, err := parse(root, old)
	if err != nil {
		return err
	}
	next.data[key] = value
	data, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return ErrIndex
	}
	updated, err := parse(root, data)
	if err != nil {
		return err
	}
	if _, err = (transaction{root, available}).replace(old, data); err != nil {
		return ErrIndex
	}
	session.index = updated
	return nil
}
