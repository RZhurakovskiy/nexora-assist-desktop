package codex

import (
	"context"
	"encoding/base64"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/locales"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/profiles"
)

var errBusy = errors.New("Дождитесь завершения текущей операции.")
var errSave = errors.New("Не удалось сохранить профиль и последнюю беседу.")

type State struct {
	ProfileName    string        `json:"profileName,omitempty"`
	FullAccess     bool          `json:"fullAccess"`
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
	op            sync.Mutex
	turns         map[string]*activeTurn
	documents     []documentFile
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
	reviewDir     string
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

// op защищает привязки бесед, папку и настройки. Приём ответа не держит op.
func (b *Bridge) enter() (context.Context, error) { return b.control(false) }
func (b *Bridge) control(allowTurns bool) (context.Context, error) {
	b.op.Lock()
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.closed {
		b.op.Unlock()
		return nil, ErrDisconnected
	}
	if !allowTurns && len(b.turns) > 0 {
		b.op.Unlock()
		return nil, errBusy
	}
	ctx, cancel := context.WithCancel(b.life)
	b.cancel = cancel
	b.wg.Add(1)
	return ctx, nil
}
func (b *Bridge) release() {
	b.mu.Lock()
	b.cancel()
	b.cancel = nil
	b.mu.Unlock()
	b.op.Unlock()
	b.wg.Done()
}
func (b *Bridge) Cancel(task string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if task == "" && b.cancel != nil {
		b.cancel()
	} else if t := b.turns[task]; t != nil {
		t.cancel()
	}
}
func (b *Bridge) turn(task string) *activeTurn {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.closed {
		return nil
	}
	return b.turns[task]
}
func (b *Bridge) running(local int) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	for _, t := range b.turns {
		if t.local == local {
			return true
		}
	}
	return false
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
func (b *Bridge) identity() Identity { return Identity{Owner: b.profile.Owner, Email: b.profile.Email} }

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
	ctx, err := b.enter()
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
	if session.identity.Name != "" {
		profile.AccountName = session.identity.Name
	}
	state.ProfileName = profile.Label
	if state.ProfileName == "" {
		state.ProfileName = profile.AccountName
	}
	if state.ProfileName == "" {
		state.ProfileName, _, _ = strings.Cut(profile.Email, "@")
	}
	state.FullAccess = profile.FullAccess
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
	want := Identity{Owner: profile.Owner, Email: profile.Email}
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
	ctx, err := b.enter()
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
	b.mu.Lock()
	b.documents = nil
	b.mu.Unlock()
	b.skills = nil
	b.parked = nil
	b.threads = map[int]string{}
	return nil
}

var replyInstructions = map[string]string{
	"en": "[Nexora Assist · Reply language] Respond in English unless the user explicitly asks for another language.",
	"ru": "[Nexora Assist · Reply language] Respond in Russian unless the user explicitly asks for another language.",
}

func messages(page Page) []app.Message {
	return pageMessages(page, true)
}

func pageMessages(page Page, includeImages bool) []app.Message {
	list := []app.Message{}
	// Ограничиваем объём картинок на страницу размером одного полного набора вложений.
	remaining := 4 * (4<<20 + 64)
	patchBudget := maxReview
	for n := len(page.Data) - 1; n >= 0; n-- {
		first := len(list)
		var edits []string
		for _, i := range page.Data[n].Items {
			msg := app.Message{ID: i.ID, Attachments: []app.Attachment{}}
			switch i.Type {
			case "imageGeneration":
				if includeImages {
					msg.Role = "assistant"
					msg.Generated = []app.GeneratedImage{generatedImage(i, page.home, &remaining)}
					list = append(list, msg)
				}
				continue
			case "fileChange":
				if includeImages && patchBudget > 0 {
					i.eachEdit(func(text string) {
						if len(text) <= patchBudget {
							edits = append(edits, text)
							patchBudget -= len(text)
						}
					})
				}
				continue
			case "userMessage":
				msg.Role = "user"
				hasImage := false
				for _, part := range i.Content {
					switch part.Type {
					case "text":
						if msg.Text == "" && len(msg.Attachments) == 0 {
							msg.Text = part.Text
							if text, files := app.SplitAttachments(msg.Text); len(files) > 0 {
								msg.Text = text
								msg.Attachments = files
							}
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
					for _, instruction := range replyInstructions {
						if msg.Text == instruction {
							msg.Text = ""
						}
					}
					for _, lesson := range lessons {
						if lesson == msg.Text {
							msg.Text = ""
						}
					}
				}
				if hasImage && len(msg.Images) == 0 && len(msg.Attachments) == 0 && msg.Text == "" {
					msg.Text = locales.Text("Изображение без подписи")
				}
			case "agentMessage":
				msg.Role = "assistant"
				msg.Text = i.Text
				msg.Questions = i.questions()
			default:
				continue
			}
			if msg.Text != "" || len(msg.Images) > 0 || len(msg.Attachments) > 0 || len(msg.Questions) > 0 {
				list = append(list, msg)
			}
		}
		if len(edits) > 0 {
			if len(list) == first || list[len(list)-1].Role != "assistant" || len(list[len(list)-1].Questions) > 0 {
				list = append(list, app.Message{ID: page.Data[n].ID + "-edits", Role: "assistant", Attachments: []app.Attachment{}})
			}
			list[len(list)-1].Actions = edits
		}
	}
	return list
}
func (b *Bridge) Older(local int, cursor string) (State, error) {
	ctx, err := b.enter()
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

func (b *Bridge) Steer(task, text string, images []string, files []app.Attachment) error {
	t := b.turn(task)
	if t == nil {
		return ErrRequest
	}
	t.mu.Lock()
	steer := t.steer
	ok := steer != nil && t.input == nil
	t.mu.Unlock()
	if !ok || !validInput(text, images, files) {
		return ErrRequest
	}
	return steer(app.WithAttachments(text, files), images)
}
func validMessage(text string, images []string) bool {
	return validInput(text, images, nil)
}
func validInput(text string, images []string, files []app.Attachment) bool {
	return (strings.TrimSpace(text) != "" || len(images)+len(files) > 0) && len([]rune(text)) <= 4000 && app.ValidAttachments(files, len(images)) && validImages(images)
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

type activeTurn struct {
	mu                sync.Mutex
	task              string
	local             int
	cancel            context.CancelFunc
	steer             func(string, []string) error
	approval          *grant
	input             *pendingInput
	owner             *Bridge
	documents         *documentWatch
	project           bool
	dir, model, skill string
	extra             []string
}

func (b *Bridge) Start(req app.Request) error {
	if (req.FullAccess && !req.Project) || !validInput(req.Text, req.Images, req.Attachments) ||
		req.TaskID == "" || req.ThreadID < 1 || (!req.Project && req.Skill != "") {
		return ErrRequest
	}
	b.op.Lock()
	b.mu.Lock()
	fail := func(err error) error { b.mu.Unlock(); b.op.Unlock(); return err }
	if b.closed {
		return fail(ErrDisconnected)
	}
	if b.client == nil {
		return fail(ErrLogin)
	}
	if req.Project != b.profile.ProjectMode || req.FullAccess && !b.profile.FullAccess {
		return fail(ErrRequest)
	}
	for _, current := range b.turns {
		if current.task == req.TaskID || current.local == req.ThreadID {
			return fail(errBusy)
		}
	}
	if b.turns == nil {
		b.turns = make(map[string]*activeTurn)
	}
	ctx, cancel := context.WithCancel(b.life)
	t := &activeTurn{task: req.TaskID, local: req.ThreadID, cancel: cancel, owner: b, project: req.Project, dir: b.workdir(), model: b.model, skill: b.skills[req.Skill]}
	if req.Project && !b.hasProjectLocked() {
		b.reviewDir = t.dir
	}
	b.turns[t.task] = t
	b.wg.Add(1)
	b.mu.Unlock()
	c := b.client
	go func() {
		defer b.wg.Done()
		defer cancel()
		event := app.Event{ThreadID: req.ThreadID, TaskID: req.TaskID, Seq: 1, ProfileID: b.profile.ID, ConversationID: b.threads[req.ThreadID]}
		// Только подготовка и сохранение ID требуют неизменного режима профиля.
		unsubscribe, err := b.prepareTurn(ctx, t, req, &event)
		b.op.Unlock()
		if err == nil {
			err = b.run(ctx, c, t, req, &event)
			unsubscribe()
		}
		if errors.Is(err, ErrDisconnected) || errors.Is(err, context.DeadlineExceeded) {
			b.op.Lock()
			err = b.recoverTurn(ctx, c, t, &event)
			b.op.Unlock()
		}
		b.mu.Lock()
		delete(b.turns, t.task)
		if t.project && !b.hasProjectLocked() {
			b.reviewDir = ""
		}
		b.mu.Unlock()
		event.Text = ""
		switch {
		case errors.Is(err, context.Canceled):
			event.Kind = "cancelled"
		case err != nil:
			event.Kind = "failed"
			event.Error = &app.ChatError{Code: "unavailable", Message: err.Error()}
			if errors.Is(err, ErrLimit) || errors.Is(err, errRate) {
				event.Error.Code = "limit"
			}
		default:
			event.Kind = "completed"
		}
		b.emit(event)
	}()
	return nil
}
func (b *Bridge) hasProjectLocked() bool {
	for _, t := range b.turns {
		if t.project {
			return true
		}
	}
	return false
}
func (b *Bridge) prepareTurn(ctx context.Context, t *activeTurn, req app.Request, e *app.Event) (func(), error) {
	c := b.client
	if _, err := b.authorize(ctx, c, b.identity()); err != nil {
		return nil, err
	}
	if req.Model != "" {
		if !b.validModel(req.Model, req.Effort) {
			return nil, ErrModel
		}
		t.model = req.Model
	} else if req.Effort != "" {
		return nil, ErrModel
	}
	if req.Project {
		if err := ensureProject(b.profile); err != nil {
			return nil, err
		}
	}
	if !validFolder(t.dir) {
		return nil, errFolder
	}
	if req.Skill != "" && t.skill == "" {
		return nil, ErrRequest
	}
	t.extra = b.additions()
	if instruction := replyInstructions[req.ReplyLanguage]; instruction != "" {
		t.extra = append(t.extra, instruction)
	}
	if e.ConversationID != "" && c.subscribed(e.ConversationID) {
		return nil, errBusy
	}
	id, err := c.thread(ctx, t.dir, e.ConversationID, t.model, t.project)
	if err != nil {
		return nil, err
	}
	e.ConversationID = id
	b.threads[req.ThreadID] = id
	if b.profile.Last != id {
		p := b.profile
		p.Last = id
		if err = b.persist(p); err != nil {
			return nil, errSave
		}
		b.profile.Last = id
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	return c.subscribe(id)
}

func (b *Bridge) run(ctx context.Context, c *Client, t *activeTurn, req app.Request, e *app.Event) error {
	id, dir := e.ConversationID, t.dir
	var err error
	// После отправки дожидаемся ID даже при ранней отмене, чтобы прервать именно этот ход.
	var watch *discovery
	if !req.Project {
		t.documents = watchDocuments(dir, b.desktop())
	}
	if req.Project && dir == b.profile.DefaultProject {
		watch = watchProjects(req.TaskID, dir, b.desktop())
	}
	if req.GenerateImage {
		t.extra = append(t.extra, "Создай изображение по запросу пользователя с помощью встроенного инструмента image_gen. Если инструмент недоступен, сообщи об этом без запуска команд и внешних сервисов.")
	}
	e.TurnID, err = c.startTurn(b.life, id, app.WithAttachments(req.Text, req.Attachments), t.model, req.Effort, req.Images, t.extra, projectOptions{fullAccess: req.FullAccess, dir: dir, enabled: req.Project, skill: req.Skill, path: t.skill})
	if err == nil {
		turn := e.TurnID
		t.mu.Lock()
		t.steer = func(text string, images []string) error { return c.Steer(ctx, id, turn, text, images...) }
		t.mu.Unlock()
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
		err = c.stream(ctx, id, turn, t, watch, publish)
		if err == nil && ctx.Err() == nil {
			t.documents.publish(b, publish)
		}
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
					b.op.Lock()
					b.detected = watch
					if !sel.Default {
						if _, saveErr := b.attachProject(watch, sel.Folder); saveErr != nil {
							sel.Folder = dir
							sel.Default = true
							sel.Error = saveErr.Error()
						}
					}
					b.op.Unlock()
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
		t.mu.Lock()
		t.steer = nil
		t.mu.Unlock()
	}
	return err
}

// При разрыве выполняем только чтение истории. turn/start здесь не повторяется.
func (b *Bridge) recover(ctx context.Context, e *app.Event) error {
	return b.recoverTurn(ctx, b.client, &activeTurn{dir: b.workdir(), model: b.model, project: b.profile.ProjectMode}, e)
}

func (b *Bridge) recoverTurn(ctx context.Context, failed *Client, t *activeTurn, e *app.Event) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	c := b.client
	var err error
	if c == failed || c == nil {
		// Не перезапускаем исправный процесс под другими ответами из-за таймаута одной задачи.
		b.mu.Lock()
		alone := len(b.turns) <= 1
		b.mu.Unlock()
		if !alone && c != nil {
			select {
			case <-c.done:
			default:
				return ErrDisconnected
			}
		}
		b.disconnect()
		c, err = Dial(ctx, b.cfg)
		if err != nil {
			return err
		}
		if _, err = b.authorize(ctx, c, b.identity()); err != nil {
			c.Close()
			return err
		}
		b.attach(c)
	}
	if e.ConversationID == "" {
		return ErrDisconnected
	}
	if _, err = c.thread(ctx, t.dir, e.ConversationID, t.model, t.project); err != nil {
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
		recovered := newGenerations(page.home, func(u Update) {
			e.Kind, e.Text = u.Kind, u.Text
			b.emit(*e)
			e.Seq++
		})
		for _, i := range turn.Items {
			recovered.observe(i, true)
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
