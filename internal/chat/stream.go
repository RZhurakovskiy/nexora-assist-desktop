package chat

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
)

// Service владеет задачами. В Wails доступны только Start и Cancel.
type Service struct {
	mu      sync.Mutex
	running map[int]run
	closed  bool
	wg      sync.WaitGroup
	emit    func(app.Event)
}

type run struct {
	id     string
	cancel context.CancelFunc
}

func New(emit func(app.Event)) (*Service, func()) {
	s := &Service{emit: emit, running: make(map[int]run)}
	return s, s.close
}

func (s *Service) close() {
	s.mu.Lock()
	s.closed = true
	for _, job := range s.running {
		job.cancel()
	}
	s.mu.Unlock()
	s.wg.Wait()
}

func (s *Service) Start(req app.Request) error {
	if req.ThreadID < 1 || req.TaskID == "" {
		return errors.New("Не указана задача или беседа")
	}
	answer, err := reply(req.Text)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return errors.New("Приложение закрывается")
	}
	if _, ok := s.running[req.ThreadID]; ok {
		return errors.New("В беседе уже выполняется задача")
	}
	ctx, cancel := context.WithCancel(context.Background())
	s.running[req.ThreadID] = run{req.TaskID, cancel}
	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		defer cancel()
		terminal := produce(ctx, req, answer, s.emit)
		s.mu.Lock()
		delete(s.running, req.ThreadID)
		if ctx.Err() != nil {
			terminal.Kind = "cancelled"
			terminal.Error = nil
		}
		s.mu.Unlock()
		s.emit(terminal)
	}()
	return nil
}

func (s *Service) Cancel(threadID int, taskID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if job, ok := s.running[threadID]; ok && job.id == taskID {
		job.cancel()
	}
}

// Сценарий и время ожидания остаются внутри локального источника.
func produce(ctx context.Context, req app.Request, answer string, emit func(app.Event)) app.Event {
	mode := strings.TrimSpace(req.Text)
	event := app.Event{ThreadID: req.ThreadID, TaskID: req.TaskID, Seq: 1}
	chars := []rune(answer)
	step := max(4, (len(chars)+79)/80)
	for len(chars) > 0 {
		delay := 30 * time.Millisecond
		if mode == "/delay" && event.Seq == 1 {
			delay = 2 * time.Second
		}
		select {
		case <-ctx.Done():
			event.Kind = "cancelled"
			return event
		case <-time.After(delay):
		}
		if mode == "/disconnect" && event.Seq == 7 {
			event.Kind = "failed"
			event.Error = &app.ChatError{Code: "disconnected", Message: "Соединение прервано. Отправьте сообщение ещё раз."}
			return event
		}
		n := min(step, len(chars))
		part := event
		part.Kind = "delta"
		part.Text = string(chars[:n])
		chars = chars[n:]
		emit(part)
		if mode == "/duplicate" && event.Seq == 2 {
			emit(part)
		}
		event.Seq++
	}
	event.Kind = "completed"
	return event
}
