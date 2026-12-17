package codex

import (
	"context"
	"encoding/base64"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/app"
	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/profiles"
)

var errBusy = errors.New("Дождитесь завершения текущей операции.")
var errSave = errors.New("Не удалось сохранить профиль и последнюю беседу.")

type State struct {
	Folder         string        `json:"folder,omitempty"`
	DefaultFolder  bool          `json:"defaultFolder,omitempty"`
	Project        bool          `json:"project"`
	Effort         string        `json:"effort"`
	Study          string        `json:"study"`
	Local          int           `json:"local,omitempty"`
	Models         []Model       `json:"models,omitempty"`
	ProfileID      string        `json:"profileId"`
	ConversationID string        `json:"conversationId"`
	Model          string        `json:"model"`
	Messages       []app.Message `json:"messages"`
	NextCursor     string        `json:"nextCursor"`
}

// Операция владеет состоянием профиля до release. Остановка доступна параллельно.
type Bridge struct {
	desktop       func() string
	detected      *discovery
	approval      *grant
	input         *pendingInput
	skills        map[string]string
	historyMu     sync.Mutex
	reader        *Client
	sources       []profiles.ChatProfile
	listed        map[historyKey]historyAccess
	screenshotDir string
	life          context.Context
	mu            sync.Mutex
	closed        bool
	cancel        context.CancelFunc
	task          string
	reviewDir     string
	steer         func(string, []string) error
	models        []Model
	wg            sync.WaitGroup

	startup   *profiles.Startup
	open      func(string) error
	emit      func(app.Event)
	profile   profiles.ChatProfile
	client    *Client
	prepared  *pendingSession
	cfg       Config
	model     string
	parked    map[int]string
	threads   map[int]string
	authorize func(context.Context, *Client, Identity) (Identity, error)
	persist   func(profiles.ChatProfile) error
}

func NewBridge(startup *profiles.Startup, open func(string) error, emit func(app.Event)) (*Bridge, func()) {
	life, shutdown := context.WithCancel(context.Background())
	b := &Bridge{
		desktop: desktopDir,
		life:    life, startup: startup, open: open, emit: emit,
		threads:   map[int]string{},
		authorize: func(ctx context.Context, c *Client, want Identity) (Identity, error) { return c.Account(ctx, want) },
		persist:   profiles.ChatProfile.Save,
	}
	return b, func() {
		shutdown()
		b.mu.Lock()
		b.closed = true
		if b.cancel != nil {
			b.cancel()
		}
		b.mu.Unlock()
		b.wg.Wait()
		b.disconnect()
	}
}
func (b *Bridge) enter(task string) (context.Context, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.closed {
		return nil, ErrDisconnected
	}
	if b.cancel != nil {
		return nil, errBusy
	}
	ctx, cancel := context.WithCancel(b.life)
	b.task = task
	if task != "" && b.profile.ProjectMode && b.client != nil {
		b.reviewDir = b.profile.Project
	}
	b.cancel = cancel
	b.wg.Add(1)
	return ctx, nil
}
func (b *Bridge) release() {
	b.mu.Lock()
	b.approval = nil
	b.input = nil
	defer b.mu.Unlock()
	b.cancel()
	b.cancel = nil
	b.task = ""
	b.reviewDir = ""
	b.wg.Done()
}
func (b *Bridge) Cancel(task string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.task == task && b.cancel != nil {
		b.cancel()
	}
}
func (b *Bridge) attach(c *Client) {
	b.client = c
	owner, emit := b.profile.ID, b.emit
	c.mu.Lock()
	c.onLimits = func(l Limits) {
		if emit != nil {
			emit(app.Event{ProfileID: owner, Kind: "limits", Limits: &l})
		}
	}
	c.mu.Unlock()
	b.mu.Lock()
	b.screenshotDir = b.cfg.Directory
	if b.profile.ProjectMode {
		b.screenshotDir = b.profile.Project
	}
	b.mu.Unlock()
	b.historyMu.Lock()
	b.reader = c
	b.sources = profiles.HistoryProfiles(b.startup)
	b.historyMu.Unlock()
}
func (b *Bridge) disconnect() {
	b.historyMu.Lock()
	defer b.historyMu.Unlock()
	b.mu.Lock()
	b.reader = nil
	b.sources = nil
	b.screenshotDir = ""
	b.listed = nil
	b.mu.Unlock()
	if b.client != nil {
		b.client.Close()
		b.client = nil
	}
}
func (b *Bridge) identity() Identity { return Identity{b.profile.Owner, b.profile.Email} }

type pendingSession struct {
	cancel context.CancelFunc
	result chan openedSession
}

type openedSession struct {
	client   *Client
	state    State
	identity Identity
	err      error
}

// До первого Connect сеанс изолирован. Если окно закроется раньше,
// горутина сама остановит движок, даже когда результат уже готов.
func (b *Bridge) prepareSession() {
	ctx, cancel := context.WithCancel(b.life)
	p := &pendingSession{cancel: cancel, result: make(chan openedSession)}
	b.prepared = p
	profile := b.profile
	b.wg.Go(func() {
		defer cancel()
		session := b.openSession(ctx, profile, profile.Last, false)
		select {
		case p.result <- session:
		case <-ctx.Done():
			if session.client != nil {
				session.client.Close()
			}
		}
	})
}

func (b *Bridge) sessionFor(ctx context.Context, local int, login bool) openedSession {
	p := b.prepared
	if p != nil {
		b.prepared = nil
		defer p.cancel()
		select {
		case result := <-p.result:
			if !login || !errors.Is(result.err, ErrLogin) {
				return result
			}
		case <-ctx.Done():
			return openedSession{err: ctx.Err()}
		}
	}
	last := b.profile.Last
	if current, ok := b.threads[local]; ok {
		last = current
	}
	return b.openSession(ctx, b.profile, last, login)
}

func (b *Bridge) Connect(local int, login bool) (State, error) {
	ctx, err := b.enter("")
	if err != nil {
		return State{}, err
	}
	defer b.release()
	if local < 1 {
		return State{}, ErrRequest
	}
	if b.profile.ID == "" {
		b.profile, err = profiles.Chat(b.startup)
		if err != nil {
			return State{}, errSave
		}
		b.cfg = Config{Home: b.profile.Home, Directory: b.profile.Directory}
	}
	b.disconnect()
	session := b.sessionFor(ctx, local, login)
	if session.err != nil {
		return State{}, session.err
	}
	c, state := session.client, session.state
	if ctx.Err() != nil {
		c.Close()
		return State{}, ctx.Err()
	}
	profile := b.profile
	profile.Owner, profile.Email = session.identity.Owner, session.identity.Email
	if err = b.persist(profile); err != nil {
		defer c.Close()
		if errors.Is(err, profiles.ErrDuplicateAccount) {
			_ = c.Logout(ctx)
			return State{}, err
		}
		return State{}, errSave
	}
	b.profile = profile
	b.model, b.models = state.Model, state.Models
	b.attach(c)
	b.threads[local] = state.ConversationID
	return state, nil
}

func (b *Bridge) openSession(ctx context.Context, profile profiles.ChatProfile, last string, login bool) openedSession {
	c, err := Dial(ctx, b.cfg)
	if err != nil {
		return openedSession{err: err}
	}
	want := Identity{profile.Owner, profile.Email}
	id, err := b.authorize(ctx, c, want)
	if login && errors.Is(err, ErrLogin) {
		authCtx, cancel := context.WithTimeout(ctx, 5*time.Minute)
		id, err = c.Login(authCtx, want, b.open)
		cancel()
	}
	if err != nil {
		c.Close()
		return openedSession{err: err}
	}
	state, err := loadSession(ctx, c, profile, last)
	if err != nil {
		c.Close()
		return openedSession{err: err}
	}
	return openedSession{client: c, state: state, identity: id}
}

func loadSession(ctx context.Context, c *Client, profile profiles.ChatProfile, last string) (State, error) {
	models, err := c.Models(ctx)
	if err != nil {
		return State{}, err
	}
	model := models[0].Model
	found := false
	for _, m := range models {
		if m.IsDefault {
			model = m.Model
		}
		if m.Model == profile.Model {
			found = true
		}
	}
	if profile.Model != "" {
		if !found {
			return State{}, ErrModel
		}
		model = profile.Model
	}
	state := State{Project: profile.ProjectMode, Effort: profile.Effort, Study: profile.Study, Models: models, ProfileID: profile.ID, Model: model, Messages: []app.Message{}}
	if err = state.projectFolder(profile); err != nil {
		return State{}, err
	}
	if last != "" {
		dir := profile.Directory
		if profile.ProjectMode {
			dir = profile.Project
		}
		if _, err = c.thread(ctx, dir, last, model, profile.ProjectMode); err != nil {
			return State{}, err
		}
		page, err := c.History(ctx, last, "")
		if err != nil {
			return State{}, err
		}
		state.ConversationID = last
		state.Messages = messages(page)
		state.NextCursor = page.NextCursor
	}
	return state, nil
}
func (b *Bridge) Logout() error {
	ctx, err := b.enter("")
	if err != nil {
		return err
	}
	defer b.release()
	if b.client == nil {
		return ErrLogin
	}
	if err = b.client.Logout(ctx); err != nil {
		return err
	}
	b.disconnect()
	b.skills = nil
	b.parked = nil
	b.threads = map[int]string{}
	return nil
}

func messages(page Page) []app.Message {
	return pageMessages(page, true)
}

func pageMessages(page Page, includeImages bool) []app.Message {
	list := []app.Message{}
	// Ограничиваем объём картинок на страницу размером одного полного набора вложений.
	remaining := 4 * (4<<20 + 64)
	for n := len(page.Data) - 1; n >= 0; n-- {
		for _, i := range page.Data[n].Items {
			msg := app.Message{ID: i.ID, Attachments: []app.Attachment{}}
			switch i.Type {
			case "userMessage":
				msg.Role = "user"
				hasImage := false
				for _, part := range i.Content {
					switch part.Type {
					case "text":
						if msg.Text == "" {
							msg.Text = part.Text
						}
					case "image", "localImage":
						hasImage = true
						if includeImages && len(msg.Images) < 4 && len(part.URL) <= remaining && validImages([]string{part.URL}) {
							msg.Images = append(msg.Images, part.URL)
							remaining -= len(part.URL)
						}
					}
				}
				if hasImage && strings.HasPrefix(msg.Text, "[Nexora Assist · ") {
					if strings.HasPrefix(msg.Text, "[Nexora Assist · Общая память] Справочные заметки") {
						msg.Text = ""
					}
					for _, lesson := range lessons {
						if lesson == msg.Text {
							msg.Text = ""
						}
					}
				}
				if hasImage && len(msg.Images) == 0 && msg.Text == "" {
					msg.Text = "Изображение без подписи"
				}
			case "agentMessage":
				msg.Role = "assistant"
				msg.Text = i.Text
				msg.Questions = i.questions()
			default:
				continue
			}
			if msg.Text != "" || len(msg.Images) > 0 || len(msg.Questions) > 0 {
				list = append(list, msg)
			}
		}
	}
	return list
}
func (b *Bridge) Older(local int, cursor string) (State, error) {
	ctx, err := b.enter("")
	if err != nil {
		return State{}, err
	}
	defer b.release()
	id := b.threads[local]
	if b.client == nil || id == "" || cursor == "" {
		return State{}, ErrRequest
	}
	page, err := b.client.History(ctx, id, cursor)
	if err != nil {
		return State{}, err
	}
	return State{ProfileID: b.profile.ID, ConversationID: id, Messages: messages(page), NextCursor: page.NextCursor}, nil
}

func (b *Bridge) Steer(task, text string, images []string) error {
	b.mu.Lock()
	steer := b.steer
	ok := !b.closed && b.task == task && steer != nil && b.input == nil
	b.mu.Unlock()
	if !ok || !validMessage(text, images) {
		return ErrRequest
	}
	return steer(text, images)
}
func validMessage(text string, images []string) bool {
	return (strings.TrimSpace(text) != "" || len(images) > 0) && len([]rune(text)) <= 4000 && validImages(images)
}
func validImages(images []string) bool {
	if len(images) > 4 {
		return false
	}
	for _, url := range images {
		prefix, data, ok := strings.Cut(url, ",")
		if !ok || len(data) > 4<<20 {
			return false
		}
		raw, err := base64.StdEncoding.DecodeString(data)
		if err != nil {
			return false
		}
		mime := http.DetectContentType(raw)
		if (mime != "image/png" && mime != "image/jpeg" && mime != "image/webp") || prefix != "data:"+mime+";base64" {
			return false
		}
	}
	return true
}
func (b *Bridge) Start(req app.Request) error {
	if (req.FullAccess && !req.Project) || !validMessage(req.Text, req.Images) {
		return ErrRequest
	}
	if req.TaskID == "" || req.ThreadID < 1 {
		return ErrRequest
	}
	ctx, err := b.enter(req.TaskID)
	if err != nil {
		return err
	}
	if b.client == nil {
		b.release()
		return ErrLogin
	}
	go func() {
		event := app.Event{ThreadID: req.ThreadID, TaskID: req.TaskID, Seq: 1, ProfileID: b.profile.ID, ConversationID: b.threads[req.ThreadID]}
		err := b.run(ctx, req, &event)
		event.Text = ""
		switch {
		case errors.Is(err, context.Canceled):
			event.Kind = "cancelled"
		case err != nil:
			event.Kind = "failed"
			event.Error = &app.ChatError{Code: "unavailable", Message: err.Error()}
		default:
			event.Kind = "completed"
		}
		b.emit(event)
		b.release()
	}()
	return nil
}
func (b *Bridge) run(ctx context.Context, req app.Request, e *app.Event) error {
	c := b.client
	if _, err := b.authorize(ctx, c, b.identity()); err != nil {
		if errors.Is(err, ErrDisconnected) {
			return b.recover(ctx, e)
		}
		return err
	}
	if req.Project != b.profile.ProjectMode || (!req.Project && req.Skill != "") {
		return ErrRequest
	}
	if req.Model != "" {
		if !b.validModel(req.Model, req.Effort) {
			return ErrModel
		}
		b.model = req.Model
	} else if req.Effort != "" {
		return ErrModel
	}
	if req.Project {
		if err := ensureProject(b.profile); err != nil {
			return err
		}
	}
	dir := b.workdir()
	if !validFolder(dir) {
		return errFolder
	}
	if req.Skill != "" && b.skills[req.Skill] == "" {
		return ErrRequest
	}
	id, err := c.thread(ctx, dir, e.ConversationID, b.model, req.Project)
	if err != nil {
		if errors.Is(err, ErrDisconnected) {
			return b.recover(ctx, e)
		}
		return err
	}
	e.ConversationID = id
	b.threads[req.ThreadID] = id
	if b.profile.Last != id {
		previous := b.profile.Last
		b.profile.Last = id
		if err = b.persist(b.profile); err != nil {
			b.profile.Last = previous
			return errSave
		}
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	// После отправки дожидаемся ID даже при ранней отмене, чтобы прервать именно этот ход.
	var watch *discovery
	if req.Project && dir == b.profile.DefaultProject {
		watch = watchProjects(req.TaskID, dir, b.desktop())
	}
	c.acceptRequests.Store(true)
	defer c.acceptRequests.Store(false)
	e.TurnID, err = c.startTurn(b.life, id, req.Text, b.model, req.Effort, req.Images, b.additions(), projectOptions{fullAccess: req.FullAccess, dir: dir, enabled: req.Project, skill: req.Skill, path: b.skills[req.Skill]})
	if err == nil {
		turn := e.TurnID
		b.mu.Lock()
		b.steer = func(text string, images []string) error { return c.Steer(ctx, id, turn, text, images...) }
		b.mu.Unlock()
		hasPatch := false
		publish := func(u Update) {
			if (u.Kind == "diff" && u.Text != "") || (u.Kind == "action" && !strings.HasPrefix(u.Text, "Команда · ")) {
				hasPatch = true
			}
			e.Kind = u.Kind
			e.Text = u.Text
			b.emit(*e)
			e.Seq++
		}
		err = c.stream(ctx, id, turn, b, watch, publish)
		if watch != nil {
			if err == nil && ctx.Err() == nil {
				watch.refresh(ctx, b, publish)
			}
			if len(watch.last) > 0 {
				sel := watch.selection()
				var include map[string]bool
				if err != nil || ctx.Err() != nil {
					sel.Folder = dir
					sel.Default = true
					sel.InProfile = false
					sel.Options = nil
				} else {
					watch.hints = nil
					watch.existed = nil
					if sel.InProfile {
						include = watch.profileFiles
					}
					watch.profileFiles = nil
					b.detected = watch
					if !sel.Default {
						if _, saveErr := b.attachProject(watch, sel.Folder); saveErr != nil {
							sel.Folder = dir
							sel.Default = true
							sel.Error = saveErr.Error()
						}
					}
				}
				sel.send(publish)
				if (!sel.Default || sel.InProfile) && !hasPatch {
					// Команда терминала может создать сайт без событий fileChange.
					if files, readErr := localChanges(ctx, sel.Folder, include); readErr == nil {
						for _, file := range files {
							if file.Patch != "" {
								publish(Update{"action", file.Path + "\n" + file.Patch})
							}
						}
					}
				}
			}
		}
		b.mu.Lock()
		b.steer = nil
		b.mu.Unlock()
	}
	if errors.Is(err, ErrDisconnected) || errors.Is(err, context.DeadlineExceeded) {
		return b.recover(ctx, e)
	}
	return err
}

// При разрыве выполняем только чтение истории. turn/start здесь не повторяется.
func (b *Bridge) recover(ctx context.Context, e *app.Event) error {
	b.disconnect()
	if ctx.Err() != nil {
		return ctx.Err()
	}
	c, err := Dial(ctx, b.cfg)
	if err != nil {
		return err
	}
	if _, err = b.authorize(ctx, c, b.identity()); err != nil {
		c.Close()
		return err
	}
	b.attach(c)
	if e.ConversationID == "" {
		return ErrDisconnected
	}
	if _, err = c.thread(ctx, b.workdir(), e.ConversationID, b.model, b.profile.ProjectMode); err != nil {
		return err
	}
	page, err := c.History(ctx, e.ConversationID, "")
	if err != nil {
		return err
	}
	for _, turn := range page.Data {
		if turn.ID != e.TurnID || e.TurnID == "" {
			continue
		}
		var parts []string
		for _, i := range turn.Items {
			if len(i.questions()) > 0 {
				u := i.questionUpdate()
				e.Kind, e.Text = u.Kind, u.Text
				b.emit(*e)
				e.Seq++
				parts = nil
				continue
			}
			if i.Type == "agentMessage" && i.Text != "" {
				parts = append(parts, i.Text)
			}
		}
		if len(parts) > 0 {
			e.Kind = "replace"
			e.Text = strings.Join(parts, "\n\n")
			b.emit(*e)
			e.Seq++
		}
		if turn.Status == "completed" {
			return nil
		}
		if turn.Status == "interrupted" {
			return context.Canceled
		}
		break
	}
	return ErrDisconnected
}
