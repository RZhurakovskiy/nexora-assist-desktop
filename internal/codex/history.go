package codex

import (
	"context"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/locales"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/profiles"
)

type historyKey struct{ profile, id string }
type historyAccess struct{ archived, project, otherProject bool }
type historyFolders struct{ chat, project, defaultProject string }
type historyRecord struct {
	ID, Name, Preview, Cwd, ThreadSource string
	UpdatedAt                            int64
}
type HistorySource struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}
type HistoryList struct {
	Sources []HistorySource `json:"sources"`
	Threads []Thread        `json:"threads"`
	Next    string          `json:"next"`
}

// Codex может вернуть расширенный путь Windows для той же папки профиля.
func historyPath(path string) string {
	if runtime.GOOS == "windows" {
		if rest, ok := strings.CutPrefix(path, `\\?\`); ok {
			if len(rest) >= 4 && strings.EqualFold(rest[:4], `UNC\`) {
				path = `\\` + rest[4:]
			} else if filepath.IsAbs(rest) && len(filepath.VolumeName(rest)) == 2 {
				path = rest
			}
		}
	}
	return filepath.Clean(path)
}

func sameHistoryFolder(path, root string) bool {
	if path == "" || root == "" {
		return false
	}
	path, root = historyPath(path), historyPath(root)
	if runtime.GOOS == "windows" {
		return strings.EqualFold(path, root)
	}
	return path == root
}

// В старых чатах нет threadSource. Их отличает каталог бесед профиля.
// В интерфейс передаём только имя проекта, без пути и служебного ID.
func (dirs historyFolders) entry(t historyRecord) (Thread, bool) {
	if t.ID == "" || strings.HasPrefix(t.ThreadSource, "nexora_dot_") {
		return Thread{}, false
	}
	row := Thread{ID: t.ID, Preview: strings.TrimSpace(t.Name), UpdatedAt: t.UpdatedAt}
	if row.Preview == "" {
		row.Preview = t.Preview
	}
	row.Preview = app.AttachmentPreview(row.Preview, locales.Text("Вложение"))
	if t.ThreadSource == "nexora_chat" || sameHistoryFolder(t.Cwd, dirs.chat) {
		return row, true
	}
	if !filepath.IsAbs(t.Cwd) {
		return Thread{}, false
	}
	row.Project = true
	row.OtherProject = !sameHistoryFolder(t.Cwd, dirs.project)
	if !sameHistoryFolder(t.Cwd, dirs.defaultProject) && filepath.Dir(t.Cwd) != filepath.Clean(t.Cwd) {
		row.ProjectName = filepath.Base(t.Cwd)
	}
	return row, true
}

func (b *Bridge) source(ctx context.Context, profile string) (*Client, historyFolders, func(), error) {
	if b.reader == nil {
		return nil, historyFolders{}, nil, ErrLogin
	}
	if profile == b.profile.ID {
		_, err := b.authorize(ctx, b.reader, b.identity())
		return b.reader, historyFolders{b.cfg.Directory, b.profile.Project, b.profile.DefaultProject}, func() {}, err
	}
	for _, p := range b.sources {
		if p.ID != profile {
			continue
		}
		c, err := Dial(ctx, Config{Engine: b.cfg.Engine, Home: p.Home, Directory: p.Directory})
		if err != nil {
			return nil, historyFolders{}, nil, err
		}
		if _, err = c.Account(ctx, Identity{Owner: p.Owner, Email: p.Email}); err != nil {
			c.Close()
			return nil, historyFolders{}, nil, err
		}
		return c, historyFolders{p.Directory, p.Project, p.DefaultProject}, c.Close, nil
	}
	return nil, historyFolders{}, nil, ErrOwner
}
func (b *Bridge) BrowseHistory(profile string, archive bool, cursor string) (HistoryList, error) {
	var result HistoryList
	b.historyMu.Lock()
	defer b.historyMu.Unlock()
	if b.reader != nil {
		b.sources = profiles.HistoryProfiles(b.startup)
	}
	ctx := b.life
	c, dirs, closeSource, err := b.source(ctx, profile)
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
		Data       []historyRecord
		NextCursor string
	}
	if err = c.call(ctx, "thread/list", args, &page); err != nil {
		return result, err
	}
	result.Next = page.NextCursor
	if cursor == "" || b.listed == nil {
		b.listed = make(map[historyKey]historyAccess)
	}
	dirs = historyFolders{sandboxPath(dirs.chat), sandboxPath(dirs.project), sandboxPath(dirs.defaultProject)}
	for _, t := range page.Data {
		row, ok := dirs.entry(t)
		if !ok || !archive && (row.Project != b.profile.ProjectMode || row.OtherProject) {
			continue
		}
		b.listed[historyKey{profile, t.ID}] = historyAccess{archive, row.Project, row.OtherProject}
		result.Threads = append(result.Threads, row)
	}
	return result, nil
}
func (b *Bridge) ReadHistory(profile, id, cursor string, local int) (State, error) {
	ctx := b.life
	if local != 0 {
		var err error
		ctx, err = b.enter()
		if err != nil {
			return State{}, err
		}
		defer b.release()
	}
	b.historyMu.Lock()
	defer b.historyMu.Unlock()
	access, ok := b.listed[historyKey{profile, id}]
	if !ok || local < 0 || local > 0 && (profile != b.profile.ID || access.archived || access.otherProject) {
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
	if local == 0 {
		return State{ProfileID: profile, ConversationID: id, Messages: pageMessages(page, false), NextCursor: page.NextCursor}, nil
	}
	// Восстановление не переключает активный режим и не меняет его привязки.
	p, threads, model := b.profile, b.threads, b.model
	if access.project != p.ProjectMode {
		p.Toggle()
		if b.parked == nil {
			b.parked = make(map[int]string)
		}
		threads = b.parked
		model = b.modeModel(p.Model)
	}
	for key, remote := range threads {
		if remote == id {
			local = key
			break
		}
	}
	if remote := threads[local]; remote != "" && remote != id {
		return State{}, ErrRequest
	}
	state := State{Project: p.ProjectMode, Study: p.Study, Effort: p.Effort, Local: local, ProfileID: profile, ConversationID: id, Messages: messages(page), NextCursor: page.NextCursor, Models: b.models, Model: model}
	if err = state.projectFolder(p); err != nil {
		return State{}, err
	}
	threads[local] = id
	return state, nil
}
func (b *Bridge) ChangeHistory(profile, id, action string, confirmed bool) ([]int, error) {
	ctx, err := b.enter()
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
	ctx, err := b.enter()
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
	access, ok := b.listed[key]
	if open {
		access, ok = historyAccess{}, true
	}
	if !ok || profile != b.profile.ID || !(action == "archive" && !access.archived || action == "unarchive" && access.archived || action == "delete" && confirmed) {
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
		access.archived = false
		b.listed[key] = access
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
