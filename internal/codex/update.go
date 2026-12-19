package codex

import (
	"context"
	"os"
	"path/filepath"
	"time"
)

// Вызывается до создания первого профиля. Путь нельзя задать через Wails.
func ConfigureEngine(a *Accounts, dir string) { a.engine = dir }

// Все новые процессы должны пройти initialize и проверку владельца до смены версии.
// Если запрос ещё идёт, оставляем его процесс и все остальные профили в покое.
func SwitchEngine(ctx context.Context, a *Accounts, dir string, commit func() error) (bool, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.closed {
		return false, ErrDisconnected
	}
	if a.adding != nil {
		return false, nil
	}
	for _, b := range a.sessions {
		if !b.op.TryLock() {
			return false, nil
		}
		defer b.op.Unlock()
		b.mu.Lock()
		busy := b.closed || len(b.turns) != 0 || b.prepared != nil
		b.mu.Unlock()
		if busy {
			return false, nil
		}
	}
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	type candidate struct {
		c      *Client
		models []Model
	}
	next := make(map[*Bridge]candidate)
	defer func() {
		for _, n := range next {
			n.c.Close()
		}
	}()
	for _, b := range a.sessions {
		if b.client == nil {
			continue
		}
		cfg := b.cfg
		cfg.Engine = dir
		c, err := Dial(ctx, cfg)
		if err != nil {
			return false, err
		}
		next[b] = candidate{c: c}
		if _, err = b.authorize(ctx, c, b.identity()); err != nil {
			return false, err
		}
		models, err := c.Models(ctx)
		if err != nil {
			return false, err
		}
		if !supports(models, b.model, b.profile.Effort) {
			return false, ErrModel
		}
		next[b] = candidate{c, models}
	}
	if len(next) == 0 {
		tmp, err := os.MkdirTemp("", "nexora-engine-")
		if err != nil {
			return false, err
		}
		defer os.RemoveAll(tmp)
		c, err := Dial(ctx, Config{Engine: dir, Directory: tmp, Home: filepath.Join(tmp, "home")})
		if err != nil {
			return false, err
		}
		c.Close()
	}
	if err := ctx.Err(); err != nil {
		return false, err
	}
	if err := commit(); err != nil {
		return false, err
	}
	a.engine = dir
	for _, b := range a.sessions {
		if n, ok := next[b]; ok {
			b.disconnect()
			b.cfg.Engine = dir
			b.models = n.models
			b.attach(n.c)
			delete(next, b)
		} else {
			b.cfg.Engine = dir
		}
	}
	return true, nil
}

func (a *Accounts) RefreshModels(owner string) ([]Model, error) {
	b, err := a.session(owner)
	if err != nil {
		return nil, err
	}
	ctx, err := b.control(true)
	if err != nil {
		return nil, err
	}
	defer b.release()
	if b.client == nil {
		return nil, ErrLogin
	}
	models, err := b.client.Models(ctx)
	if err != nil {
		return nil, err
	}
	b.models = models
	return models, nil
}
