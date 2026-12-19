package claude

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
)

var (
	errAuth     = errors.New("Ключ отклонён. Проверьте доступ к модели.")
	errLimit    = errors.New("Проверьте баланс и лимиты API.")
	errRate     = errors.New("Слишком много запросов. Повторите позже.")
	errNetwork  = errors.New("Связь с API прервана. Проверьте адрес и сеть.")
	errResponse = errors.New("Проверьте модель и выбранный протокол API.")
	errRedirect = errors.New("API запросил перенаправление. Укажите конечный адрес вручную.")
)

func apiError(status int, kind string) error {
	switch {
	case status == 401 || status == 403 || kind == "authentication_error" || kind == "permission_error":
		return errAuth
	case status == 402 || kind == "billing_error" || kind == "insufficient_quota":
		return errLimit
	case status == 429 || kind == "rate_limit_error":
		return errRate
	case status >= 500 || kind == "overloaded_error" || kind == "api_error":
		return errNetwork
	case status >= 300 && status < 400:
		return errRedirect
	default:
		return errResponse
	}
}

type failure struct {
	Type    string `json:"type"`
	Message string `json:"message"`
}

// Текст сервера может содержать ключ. В интерфейс передаём только известную ошибку.
func (f failure) classify(status int) error {
	if status == http.StatusBadRequest || f.Type == "invalid_request_error" {
		message := strings.ToLower(f.Message)
		if strings.Contains(message, "credit balance is too low") || strings.Contains(message, "insufficient balance") {
			return errLimit
		}
	}
	return apiError(status, f.Type)
}

func (s *Service) request(ctx context.Context, r Profile, key, path string, payload any) (*http.Response, error) {
	method := http.MethodGet
	var data bytes.Buffer
	if payload != nil {
		method = http.MethodPost
		if json.NewEncoder(&data).Encode(payload) != nil {
			return nil, errResponse
		}
	}
	req, err := http.NewRequestWithContext(ctx, method, r.Address+"/v1/"+path, &data)
	if err != nil {
		return nil, errAddress
	}
	if r.Bearer {
		req.Header.Set("Authorization", "Bearer "+key)
	} else {
		req.Header.Set("x-api-key", key)
	}
	if r.Protocol != "openai" {
		req.Header.Set("anthropic-version", "2023-06-01")
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, errNetwork
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		defer resp.Body.Close()
		var body struct {
			Error failure `json:"error"`
		}
		json.NewDecoder(io.LimitReader(resp.Body, 65536)).Decode(&body)
		return resp, body.Error.classify(resp.StatusCode)
	}
	return resp, nil
}

// Проверка не генерирует ответ и не передаёт переписку.
func (s *Service) probe(ctx context.Context, p Profile, key string) (balance, error) {
	resp, err := s.request(ctx, p, key, "models", nil)
	if p.Protocol != "openai" && resp != nil && (resp.StatusCode == 404 || resp.StatusCode == 405) {
		resp, err = s.request(ctx, p, key, "messages/count_tokens", map[string]any{"model": p.Model, "messages": []map[string]string{{"role": "user", "content": "Hi"}}})
	}
	if err != nil {
		return balance{}, err
	}
	defer resp.Body.Close()
	var result struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
		Input *int `json:"input_tokens"`
		balance
	}
	if json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&result) != nil || result.Data == nil && result.Input == nil {
		return balance{}, errResponse
	}
	b := headerBalance(resp.Header)
	b.merge(result.balance)
	return b, nil
}
func (s *Service) Check(f Form) (Usage, error) {
	if err := f.validate(); err != nil {
		return Usage{}, err
	}
	s.mu.Lock()
	a := s.accounts[f.ID]
	if a == nil && f.ID != "" {
		s.mu.Unlock()
		return Usage{}, errProfile
	}
	var r record
	if a != nil {
		if len(a.jobs) > 0 || a.checking {
			s.mu.Unlock()
			return Usage{}, errBusy
		}
		r = a.record
		a.checking = true
		defer func() { s.mu.Lock(); a.checking = false; s.mu.Unlock() }()
	}
	if s.ctx.Err() != nil {
		s.mu.Unlock()
		return Usage{}, errBusy
	}
	s.wg.Add(1)
	defer s.wg.Done()
	s.mu.Unlock()
	key := f.Key
	if key == "" {
		if r.Address != f.Address {
			return Usage{}, errKey
		}
		var err error
		key, err = s.secret(r)
		if err != nil {
			return Usage{}, err
		}
	}
	ctx, cancel := context.WithTimeout(s.ctx, 15*time.Second)
	defer cancel()
	b, err := s.probe(ctx, Profile{Protocol: f.Protocol, Address: f.Address, Model: f.Model, Bearer: f.Bearer}, key)
	if err != nil {
		return Usage{}, err
	}
	if b.Remaining == nil || !validAmount(*b.Remaining) {
		return Usage{}, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	// Не меняем баланс сохранённого профиля при проверке нового ключа.
	if a != nil && f.Key == "" {
		next := a.record
		next.Usage.apply(0, 1, b)
		if err = s.commit(a, next); err != nil {
			return Usage{}, err
		}
		return next.Usage, nil
	}
	s.probeResult = &checkedBalance{f.fingerprint(), b, time.Now()}
	var u Usage
	u.apply(0, 1, b)
	return u, nil
}

type block struct {
	Type   string            `json:"type"`
	Text   string            `json:"text,omitempty"`
	Source map[string]string `json:"source,omitempty"`
}
type message struct {
	Role    string  `json:"role"`
	Content []block `json:"content"`
}

func payload(model, language string, history []app.Message) (map[string]any, error) {
	messages := []message{}
	for i, m := range history {
		// После сбоя или отмены до первого фрагмента прошлый запрос
		// остаётся в истории на устройстве. Повторно его не отправляем.
		if m.Role == "user" && i+1 < len(history) && history[i+1].Role == "user" {
			continue
		}
		parts := []block{}
		for _, image := range m.Images {
			prefix, data, ok := strings.Cut(image, ";base64,")
			if !ok || (prefix != "data:image/png" && prefix != "data:image/jpeg" && prefix != "data:image/webp") || len(data) > 4<<20 {
				return nil, errResponse
			}
			parts = append(parts, block{Type: "image", Source: map[string]string{"type": "base64", "media_type": strings.TrimPrefix(prefix, "data:"), "data": data}})
		}
		if m.Role == "assistant" && len(m.Generated) > 0 {
			continue
		}
		if text := app.WithAttachments(m.Text, m.Attachments); text != "" {
			parts = append(parts, block{Type: "text", Text: text})
		}
		if len(parts) > 0 {
			messages = append(messages, message{m.Role, parts})
		}
	}
	body := map[string]any{"model": model, "max_tokens": 8192, "stream": true, "messages": messages}
	switch language {
	case "ru":
		body["system"] = "Отвечай на русском языке."
	case "en":
		body["system"] = "Reply in English."
	}
	return body, nil
}

type result struct {
	usage   counts
	balance balance
	text    strings.Builder
}
type chunk struct {
	Type    string `json:"type"`
	Message struct {
		Usage json.RawMessage `json:"usage"`
	} `json:"message"`
	Delta block           `json:"delta"`
	Block block           `json:"content_block"`
	Usage json.RawMessage `json:"usage"`
	Error failure         `json:"error"`
	balance
}

func readStream(body io.Reader, out *result, emit func(string)) error {
	scanner := bufio.NewScanner(body)
	scanner.Buffer(make([]byte, 8192), 4<<20)
	for scanner.Scan() {
		data, ok := strings.CutPrefix(scanner.Text(), "data:")
		if !ok {
			continue
		}
		var e chunk
		if json.Unmarshal([]byte(data), &e) != nil {
			return errResponse
		}
		out.balance.merge(e.balance)
		u := e.Usage
		if e.Type == "message_start" {
			u = e.Message.Usage
		}
		if len(u) > 0 && json.Unmarshal(u, &out.usage) != nil {
			return errResponse
		}
		var text string
		switch e.Type {
		case "error":
			return e.Error.classify(0)
		case "content_block_start":
			if e.Block.Type == "text" {
				text = e.Block.Text
			}
		case "content_block_delta":
			if e.Delta.Type == "text_delta" {
				text = e.Delta.Text
			}
		case "message_stop":
			if out.text.Len() == 0 {
				return errResponse
			}
			return nil
		}
		if text != "" {
			if out.text.Len()+len(text) > 8<<20 {
				return errResponse
			}
			out.text.WriteString(text)
			emit(text)
		}
	}
	return errNetwork
}
