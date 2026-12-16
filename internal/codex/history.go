package codex

import (
	"context"
	"path/filepath"
	"strings"

	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/profiles"
)

type historyKey struct{ profile, id string }
type HistorySource struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}
type HistoryList struct {
	Sources []HistorySource `json:"sources"`
	Threads []Thread        `json:"threads"`
	Next    string          `json:"next"`
}

func (b *Bridge) source(ctx context.Context, profile string) (*Client, string, func(), error) {
	if b.reader == nil {
		return nil, "", nil, ErrLogin
	}
	if profile == b.profile.ID {
		_, err := b.authorize(ctx, b.reader, b.identity())
		dir := b.cfg.Directory
		if b.profile.ProjectMode {
			dir = b.profile.Project
		}
		return b.reader, dir, func() {}, err
	}
	for _, p := range b.sources {
		if p.ID != profile {
			continue
		}
		c, err := Dial(ctx, Config{Engine: b.cfg.Engine, Home: p.Home, Directory: p.Directory})
		if err != nil {
			return nil, "", nil, err
		}
		if _, err = c.Account(ctx, Identity{p.Owner, p.Email}); err != nil {
			c.Close()
			return nil, "", nil, err
		}
		dir := p.Directory
		if b.profile.ProjectMode {
			dir = p.Project
		}
		return c, dir, c.Close, nil
	}
	return nil, "", nil, ErrOwner
}
func (b *Bridge) BrowseHistory(profile string, archive bool, cursor string) (HistoryList, error) {
	var result HistoryList
	b.historyMu.Lock()
	defer b.historyMu.Unlock()
	if b.reader != nil {
		b.sources = profiles.HistoryProfiles(b.startup)
	}
	ctx := b.life
	c, dir, closeSource, err := b.source(ctx, profile)
	if err != nil {
		return result, err
	}
	defer closeSource()
	for _, p := range b.sources {
		result.Sources = append(result.Sources, HistorySource{p.ID, p.Name})
	}
	args := params{"sortKey": "updated_at", "limit": 100, "currentAccountOnly": true, "archived": archive, "sourceKinds": []string{"appServer", "vscode", "cli"}}
	if cursor != "" {
		args["cursor"] = cursor
	}
	var page struct {
		Data []struct {
			ID, Name, Preview, Cwd, ThreadSource string
			UpdatedAt                            int64
		}
		NextCursor string
	}
	if err = c.call(ctx, "thread/list", args, &page); err != nil {
		return result, err
	}
	result.Next = page.NextCursor
	if cursor == "" || b.listed == nil {
		b.listed = make(map[historyKey]bool)
	}
	root := filepath.Clean(sandboxPath(dir))
	for _, t := range page.Data {
		sameFolder := dir != "" && t.Cwd != "" && filepath.Clean(sandboxPath(t.Cwd)) == root
		if b.profile.ProjectMode && (t.ThreadSource == "nexora_chat" || !sameFolder) {
			continue
		}
		if t.ID == "" || strings.HasPrefix(t.ThreadSource, "nexora_dot_") || (t.ThreadSource != "nexora_chat" && !sameFolder) {
			continue
		}
		b.listed[historyKey{profile, t.ID}] = archive
		title := strings.TrimSpace(t.Name)
		if title == "" {
			title = t.Preview
		}
		result.Threads = append(result.Threads, Thread{ID: t.ID, Preview: title, UpdatedAt: t.UpdatedAt})
	}
	return result, nil
}
func (b *Bridge) ReadHistory(profile, id, cursor string, local int) (State, error) {
	ctx := b.life
	if local != 0 {
		var err error
		ctx, err = b.enter("")
		if err != nil {
			return State{}, err
		}
		defer b.release()
	}
	b.historyMu.Lock()
	defer b.historyMu.Unlock()
	archived, ok := b.listed[historyKey{profile, id}]
	if !ok || local < 0 || local > 0 && (profile != b.profile.ID || archived) {
		return State{}, ErrRequest
	}
	c, _, closeSource, err := b.source(ctx, profile)
	if err != nil {
		return State{}, err
	}
	defer closeSource()
	page, err := c.History(ctx, id, cursor)
	if err != nil {
		return State{}, err
	}
	if local > 0 {
		for key, remote := range b.threads {
			if remote == id {
				local = key
				break
			}
		}
		if remote := b.threads[local]; remote != "" && remote != id {
			return State{}, ErrRequest
		}
		b.threads[local] = id
	}
	if local == 0 {
		return State{ProfileID: profile, ConversationID: id, Messages: pageMessages(page, false), NextCursor: page.NextCursor}, nil
	}
	state := State{Project: b.profile.ProjectMode, Study: b.profile.Study, Effort: b.profile.Effort, Local: local, ProfileID: profile, ConversationID: id, Messages: messages(page), NextCursor: page.NextCursor, Models: b.models, Model: b.model}
	err = state.projectFolder(b.profile)
	return state, err
}
func (b *Bridge) ChangeHistory(profile, id, action string, confirmed bool) ([]int, error) {
	ctx, err := b.enter("")
	if err != nil {
		return nil, err
	}
	defer b.release()
	b.historyMu.Lock()
	defer b.historyMu.Unlock()
	return b.changeHistory(ctx, profile, id, action, confirmed, false)
}

// Идентификатор открытой беседы берём только из текущего режима профиля.
func (a *Accounts) ChangeOpenThread(owner string, local int, action string, confirmed bool) ([]int, error) {
	b, err := a.session(owner)
	if err != nil {
		return nil, err
	}
	ctx, err := b.enter("")
	if err != nil {
		return nil, err
	}
	defer b.release()
	b.historyMu.Lock()
	defer b.historyMu.Unlock()
	id := b.threads[local]
	if id == "" || local < 1 || action == "unarchive" {
		return nil, ErrRequest
	}
	return b.changeHistory(ctx, owner, id, action, confirmed, true)
}
func (b *Bridge) changeHistory(ctx context.Context, profile, id, action string, confirmed, open bool) ([]int, error) {
	key := historyKey{profile, id}
	archived, ok := b.listed[key]
	if open {
		archived, ok = false, true
	}
	if !ok || profile != b.profile.ID || !(action == "archive" && !archived || action == "unarchive" && archived || action == "delete" && confirmed) {
		return nil, ErrRequest
	}
	c, _, closeSource, err := b.source(ctx, profile)
	if err != nil {
		return nil, err
	}
	defer closeSource()
	if err = c.call(ctx, "thread/"+action, params{"threadId": id}, nil); err != nil {
		return nil, err
	}
	if action == "unarchive" {
		// Восстановленную беседу можно сразу загрузить в боковую панель.
		b.listed[key] = false
		return nil, nil
	}
	delete(b.listed, key)
	var removed []int
	for local, remote := range b.threads {
		if remote == id {
			removed = append(removed, local)
			delete(b.threads, local)
		}
	}
	if b.profile.Last == id {
		b.profile.Last = ""
		if err = b.persist(b.profile); err != nil {
			return removed, errSave
		}
	}
	return removed, nil
}
