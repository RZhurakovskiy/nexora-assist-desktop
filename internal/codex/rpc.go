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
	ErrRequest = errors.New("Codex не смог выполнить запрос.")
)

func classify(message string) error {
	m := strings.ToLower(message)
	switch {
	case strings.Contains(m, "limit"), strings.Contains(m, "quota"), strings.Contains(m, "429"):
		return ErrLimit
	case strings.Contains(m, "unauthorized"), strings.Contains(m, "401"), strings.Contains(m, "login"), strings.Contains(m, "authentication"):
		return ErrLogin
	case strings.Contains(m, "model"):
		return ErrModel
	}
	return ErrRequest
}

// Карта ожиданий и счётчик принадлежат только этому процессу.
type Client struct {
	onLimits       func(Limits)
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

func connect(cfg Config) (*Client, error) {
	p, err := spawn(cfg)
	if err != nil {
		return nil, err
	}
	c := &Client{requests: make(chan envelope, 32), p: p, pending: make(map[uint64]chan envelope), outgoing: make(chan params, 32), events: make(chan notification, 1024), done: make(chan struct{})}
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
			if len(msg.ID) > 0 {
				// Вопрос должен прийти после предшествующего текста и до serverRequest/resolved.
				if msg.Method == requestUserInput && c.acceptRequests.Load() {
					select {
					case c.events <- notification{msg.Method, bytes.Clone(scan.Bytes())}:
						continue
					default:
						return
					}
				}
				if msg.Method == commandApproval || msg.Method == fileApproval {
					if c.acceptRequests.Load() {
						select {
						case c.requests <- msg:
							continue
						default:
						}
					}
					select {
					case c.outgoing <- decision(msg.ID, false):
						continue
					default:
						return
					}
				}
				select {
				case c.outgoing <- params{"id": msg.ID, "error": params{"code": -32601, "message": "Unsupported request"}}:
				default:
					return
				}
				continue
			}
			if msg.Method == "account/rateLimits/updated" {
				c.updateLimits(msg.Params)
				continue
			}
			select {
			case c.events <- notification{msg.Method, msg.Params}:
			default:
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
