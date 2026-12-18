package codex

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type params = map[string]any
type notification struct {
	Method string
	Params json.RawMessage
}
type envelope struct {
	ID             json.RawMessage
	Method         string
	Params, Result json.RawMessage
	Error          *struct {
		Message string
		Code    int
	}
}

var (
	ErrLogin   = errors.New("Необходимо войти в профиль.")
	ErrModel   = errors.New("Модель недоступна. Проверьте выбор модели.")
	ErrLimit   = errors.New("Лимит запросов исчерпан. Дождитесь его обновления.")
	errRate    = errors.New("Слишком много запросов. Повторите попытку позже.")
	ErrRequest = errors.New("Codex не смог выполнить запрос.")
)

func classify(message string) error {
	m := strings.ToLower(message)
	switch {
	case strings.Contains(m, "usage limit"), strings.Contains(m, "usage_limit"), strings.Contains(m, "quota"):
		return ErrLimit
	case strings.Contains(m, "rate limit"), strings.Contains(m, "rate_limit"), strings.Contains(m, "429"):
		return errRate
	case strings.Contains(m, "unauthorized"), strings.Contains(m, "401"), strings.Contains(m, "login"), strings.Contains(m, "authentication"):
		return ErrLogin
	case strings.Contains(m, "model"):
		return ErrModel
	}
	return ErrRequest
}

// Карта ожиданий и счётчик принадлежат только этому процессу.
type Client struct {
	logins         map[string]chan bool
	home           string
	onLimits       func(Limits)
	routes         map[string]*turnInbox
	acceptRequests atomic.Bool
	requests       chan envelope
	p              *process
	mu             sync.Mutex
	serial         uint64
	pending        map[uint64]chan envelope
	outgoing       chan params
	events         chan notification
	done           chan struct{}
	once           sync.Once
	wg             sync.WaitGroup
}

// Подписываемся до turn/start: первые события могут опередить ответ RPC.
// Номер хода дополнительно проверяется в stream.
type turnInbox struct {
	events   chan notification
	requests chan envelope
}

func (c *Client) subscribed(id string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.routes[id] != nil
}

func (c *Client) subscribe(id string) (func(), error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if id == "" || c.routes[id] != nil {
		return nil, errBusy
	}
	if c.routes == nil {
		c.routes = make(map[string]*turnInbox)
	}
	c.routes[id] = &turnInbox{make(chan notification, 1024), make(chan envelope, 32)}
	return func() {
		c.mu.Lock()
		delete(c.routes, id)
		c.mu.Unlock()
	}, nil
}

func (c *Client) inbox(id string) *turnInbox {
	c.mu.Lock()
	defer c.mu.Unlock()
	if box := c.routes[id]; box != nil {
		return box
	}
	return &turnInbox{c.events, c.requests}
}

func (c *Client) deliver(msg envelope, raw []byte) bool {
	var p struct{ ThreadID string }
	var box *turnInbox
	c.mu.Lock()
	defer c.mu.Unlock()
	if msg.Method == "mcpServer/oauthLogin/completed" && len(msg.ID) == 0 {
		var login struct {
			LoginID string
			Success bool
		}
		if json.Unmarshal(msg.Params, &login) == nil {
			if ch := c.logins[login.LoginID]; ch != nil {
				select {
				case ch <- login.Success:
				default:
				}
			}
		}
		return true
	}
	if c.routes != nil {
		if msg.Method == "account/updated" && len(msg.ID) == 0 {
			for _, target := range c.routes {
				select {
				case target.events <- notification{msg.Method, msg.Params}:
				default:
					return false
				}
			}
			return true
		}
		if json.Unmarshal(msg.Params, &p) == nil {
			box = c.routes[p.ThreadID]
		}
		if box == nil && len(msg.ID) == 0 {
			return true
		}
	} else if len(msg.ID) == 0 || c.acceptRequests.Load() {
		// Вход в аккаунт и отдельные вызовы Client.Stream без Bridge.
		box = &turnInbox{c.events, c.requests}
	}
	switch {
	case len(msg.ID) == 0:
		select {
		case box.events <- notification{msg.Method, msg.Params}:
			return true
		default:
			return false
		}
	case msg.Method == requestUserInput && box != nil:
		select {
		case box.events <- notification{msg.Method, bytes.Clone(raw)}:
			return true
		default:
			return false
		}
	case msg.Method == mcpApproval || msg.Method == commandApproval || msg.Method == fileApproval:
		if box != nil {
			select {
			case box.requests <- msg:
				return true
			default:
			}
		}
		select {
		case c.outgoing <- approvalResult(msg, false):
			return true
		default:
			return false
		}
	default:
		select {
		case c.outgoing <- params{"id": msg.ID, "error": params{"code": -32601, "message": "Unsupported request"}}:
			return true
		default:
			return false
		}
	}
}

func connect(cfg Config) (*Client, error) {
	p, err := spawn(cfg)
	if err != nil {
		return nil, err
	}
	c := &Client{requests: make(chan envelope, 32), p: p, pending: make(map[uint64]chan envelope), outgoing: make(chan params, 32), events: make(chan notification, 1024), done: make(chan struct{})}
	c.home = cfg.Home
	c.wg.Add(3)
	go func() { defer c.wg.Done(); defer c.stop(); c.read() }()
	go func() { defer c.wg.Done(); defer c.stop(); c.write() }()
	go func() { defer c.wg.Done(); <-p.exited; c.stop() }()
	return c, nil
}
func (c *Client) stop()  { c.once.Do(func() { close(c.done); c.p.close() }) }
func (c *Client) Close() { c.stop(); c.wg.Wait() }
func (c *Client) write() {
	encoder := json.NewEncoder(c.p.input)
	for {
		select {
		case <-c.done:
			return
		case msg := <-c.outgoing:
			if encoder.Encode(msg) != nil {
				return
			}
		}
	}
}
func (c *Client) read() {
	scan := bufio.NewScanner(c.p.output)
	scan.Buffer(make([]byte, 64*1024), 64<<20)
	for scan.Scan() {
		var msg envelope
		if json.Unmarshal(scan.Bytes(), &msg) != nil {
			return
		}
		if msg.Method != "" {
			if msg.Method == "account/rateLimits/updated" && len(msg.ID) == 0 {
				c.updateLimits(msg.Params)
			} else if !c.deliver(msg, scan.Bytes()) {
				return
			}
			continue
		}
		var id uint64
		if json.Unmarshal(msg.ID, &id) != nil {
			continue
		}
		c.mu.Lock()
		reply := c.pending[id]
		delete(c.pending, id)
		c.mu.Unlock()
		if reply != nil {
			reply <- msg
		}
	}
}
func (c *Client) send(ctx context.Context, msg params) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-c.done:
		return ErrDisconnected
	case c.outgoing <- msg:
		return nil
	}
}
func (c *Client) call(ctx context.Context, method string, arg params, out any) error {
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	reply := make(chan envelope, 1)
	c.mu.Lock()
	c.serial++
	id := c.serial
	c.pending[id] = reply
	c.mu.Unlock()
	defer func() { c.mu.Lock(); delete(c.pending, id); c.mu.Unlock() }()
	if err := c.send(ctx, params{"id": id, "method": method, "params": arg}); err != nil {
		return err
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-c.done:
		return ErrDisconnected
	case msg := <-reply:
		if msg.Error != nil {
			return classify(msg.Error.Message)
		}
		if out != nil && json.Unmarshal(msg.Result, out) != nil {
			return ErrRequest
		}
		return nil
	}
}

// Обновления лимитов приходят и между ответами, без идентификатора беседы.
func (c *Client) updateLimits(raw json.RawMessage) {
	var p struct{ RateLimits Limits }
	if json.Unmarshal(raw, &p) != nil {
		return
	}
	l := p.RateLimits
	if (l.LimitID != "" && l.LimitID != "codex") || (l.Primary == nil && l.Secondary == nil) {
		return
	}
	c.mu.Lock()
	notify := c.onLimits
	c.mu.Unlock()
	if notify != nil {
		notify(l)
	}
}
