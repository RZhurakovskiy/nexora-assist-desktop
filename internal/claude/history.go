package claude

import (
	"maps"
	"sort"

	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/app"
)

type conversation struct {
	Address  string
	Messages []app.Message
	Archived bool
	Updated  int64
}
type State struct {
	ProfileID      string        `json:"profileId"`
	ProfileName    string        `json:"profileName"`
	Local          int           `json:"local"`
	ConversationID string        `json:"conversationId"`
	Model          string        `json:"model"`
	Messages       []app.Message `json:"messages"`
	NextCursor     string        `json:"nextCursor"`
}
type Entry struct {
	ID      string `json:"id"`
	Preview string `json:"preview"`
	Updated int64  `json:"updatedAt"`
}
type History struct {
	Sources []app.Profile `json:"sources"`
	Threads []Entry       `json:"threads"`
	Next    string        `json:"next"`
}

func (s *Service) Browse(id string, archive bool) (History, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	a := s.accounts[id]
	if a == nil {
		return History{}, errProfile
	}
	h := History{Sources: []app.Profile{{ID: id, Name: a.Name}}, Threads: []Entry{}}
	for cid, c := range a.Chats {
		if c.Archived != archive || len(c.Messages) == 0 {
			continue
		}
		title := []rune(c.Messages[0].Text)
		h.Threads = append(h.Threads, Entry{cid, string(title[:min(120, len(title))]), c.Updated})
	}
	sort.Slice(h.Threads, func(i, j int) bool { return h.Threads[i].Updated > h.Threads[j].Updated })
	return h, nil
}

// При открытии уже загруженной беседы используем её локальный номер.
func (s *Service) Read(id, cid string, local int) (State, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	a := s.accounts[id]
	if a == nil {
		return State{}, errProfile
	}
	if cid == "" {
		cid = a.Last
	}
	c, ok := a.Chats[cid]
	if cid != "" && (!ok || local != 0 && c.Archived) {
		return State{}, errHistory
	}
	if local > 0 && cid != "" {
		for n, existing := range a.local {
			if existing == cid {
				local = n
				break
			}
		}
		for _, j := range a.jobs {
			if j.local == local {
				return State{}, errBusy
			}
		}
		if a.Last != cid {
			r := a.record
			r.Last = cid
			if err := s.commit(a, r); err != nil {
				return State{}, err
			}
		}
		a.local[local] = cid
	}
	messages := c.Messages
	if messages == nil {
		messages = []app.Message{}
	}
	return State{id, a.Name, local, cid, a.Model, messages, ""}, nil
}
func (s *Service) Change(id, cid string, local int, action string, confirmed bool) ([]int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	a := s.accounts[id]
	if a == nil {
		return nil, errProfile
	}
	if local != 0 {
		cid = a.local[local]
	}
	c, ok := a.Chats[cid]
	if !ok {
		return nil, errHistory
	}
	for _, j := range a.jobs {
		if a.local[j.local] == cid {
			return nil, errBusy
		}
	}
	r := a.record
	r.Chats = maps.Clone(r.Chats)
	switch action {
	case "archive", "unarchive":
		c.Archived = action == "archive"
		r.Chats[cid] = c
	case "delete":
		if !confirmed {
			return nil, errHistory
		}
		delete(r.Chats, cid)
	default:
		return nil, errHistory
	}
	if r.Last == cid && action != "unarchive" {
		r.Last = ""
	}
	if err := s.commit(a, r); err != nil {
		return nil, err
	}
	ids := []int{}
	for n, v := range a.local {
		if v == cid {
			ids = append(ids, n)
			delete(a.local, n)
		}
	}
	return ids, nil
}
