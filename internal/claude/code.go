package claude

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
	"github.com/google/uuid"
)

type permission struct {
	owner, task string
	answer      chan bool
}

func WithFolderPicker(s *Service, pick func() (string, error)) { s.folder = pick }
func (s *Service) Folder(id string, local int) (string, error) {
	if s.folder == nil || local <= 0 {
		return "", errProfile
	}
	path, err := s.folder()
	if err != nil || path == "" {
		return "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	a := s.accounts[id]
	if a == nil || a.Offline || a.local[local] != "" || !filepath.IsAbs(path) {
		return "", errProfile
	}
	a.folders[local] = path
	return path, nil
}
func (s *Service) Decide(owner, task, token string, allow bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, ok := s.permissions[token]
	if !ok || p.owner != owner || p.task != task {
		return errProfile
	}
	delete(s.permissions, token)
	p.answer <- allow
	return nil
}

type toolCall struct {
	ID       string                           `json:"id"`
	Name     string                           `json:"name"`
	Input    json.RawMessage                  `json:"input"`
	Function struct{ Name, Arguments string } `json:"function"`
}

func tools(open bool) []object {
	var list []object
	for _, spec := range [][]string{{"read_file", "Read UTF-8 project file", "path"}, {"write_file", "Replace UTF-8 project file", "path", "content"}, {"run_command", "Run program with argv, including git. No implicit shell.", "argv"}} {
		props := object{}
		for _, field := range spec[2:] {
			props[field] = object{"type": "string"}
		}
		if spec[0] == "run_command" {
			props["argv"] = object{"type": "array", "items": object{"type": "string"}}
		}
		schema := object{"type": "object", "properties": props, "required": spec[2:], "additionalProperties": false}
		def := object{"name": spec[0], "description": spec[1]}
		if open {
			def["parameters"] = schema
			def = object{"type": "function", "function": def}
		} else {
			def["input_schema"] = schema
		}
		list = append(list, def)
	}
	return list
}

type output struct{ strings.Builder }

func (o *output) Write(p []byte) (int, error) {
	n := min(len(p), 65536-o.Len())
	o.Builder.Write(p[:n])
	return len(p), nil
}

type arguments struct {
	Path    string   `json:"path,omitempty"`
	Content *string  `json:"content,omitempty"`
	Argv    []string `json:"argv,omitempty"`
}

func execute(ctx context.Context, dir, name string, args arguments) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if name == "run_command" {
		if len(args.Argv) == 0 || args.Argv[0] == "" {
			return "", errResponse
		}
		ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
		defer cancel()
		cmd := exec.CommandContext(ctx, args.Argv[0], args.Argv[1:]...)
		cmd.Dir = dir
		cmd.WaitDelay = time.Second
		// Не передавать переменные с ключами и настройками текущей сессии.
		for _, key := range []string{"PATH", "SystemRoot", "TEMP", "TMP", "HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "LANG", "PATHEXT", "COMSPEC"} {
			if val := os.Getenv(key); val != "" {
				cmd.Env = append(cmd.Env, key+"="+val)
			}
		}
		cmd.Env = append(cmd.Env, "GIT_TERMINAL_PROMPT=0")
		var buf output
		cmd.Stdout = &buf
		cmd.Stderr = &buf
		err := cmd.Run()
		return buf.String(), err
	}
	if !filepath.IsLocal(args.Path) || strings.Contains(args.Path, ":") {
		return "", errResponse
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return "", err
	}
	defer root.Close()
	switch name {
	case "read_file":
		f, err := root.Open(args.Path)
		if err != nil {
			return "", err
		}
		defer f.Close()
		st, err := f.Stat()
		if err != nil || !st.Mode().IsRegular() || st.Size() > 256<<10 {
			return "", errResponse
		}
		data, err := io.ReadAll(io.LimitReader(f, 256<<10))
		return string(data), err
	case "write_file":
		if args.Content == nil {
			return "", errResponse
		}
		tmp := filepath.Join(filepath.Dir(args.Path), ".nexora-"+uuid.NewString())
		mode := os.FileMode(0600)
		if st, e := root.Lstat(args.Path); e == nil {
			if !st.Mode().IsRegular() {
				return "", errResponse
			}
			mode = st.Mode().Perm()
		}
		f, err := root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
		if err != nil {
			return "", err
		}
		defer root.Remove(tmp)
		_, err = f.WriteString(*args.Content)
		closed := f.Close()
		if err != nil {
			return "", err
		}
		if closed != nil {
			return "", closed
		}
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		return "OK", root.Rename(tmp, args.Path)
	}
	return "", errResponse
}
func (s *Service) invoke(ctx context.Context, id, task, dir string, call toolCall, push func(string, string)) (string, error) {
	var args arguments
	if json.Unmarshal(call.Input, &args) != nil {
		return "", errResponse
	}
	token := uuid.NewString()
	grant := permission{id, task, make(chan bool, 1)}
	s.mu.Lock()
	s.permissions[token] = grant
	s.mu.Unlock()
	defer func() { s.mu.Lock(); delete(s.permissions, token); s.mu.Unlock() }()
	details, _ := json.Marshal(args)
	prompt, _ := json.Marshal(object{"label": call.Name, "reason": dir + "\n" + string(details), "token": token})
	push("approval", string(prompt))
	select {
	case <-ctx.Done():
		return "", ctx.Err()
	case allow := <-grant.answer:
		push("approval", "")
		if !allow {
			return "", errors.New("Действие отклонено.")
		}
	}
	push("action", call.Name+" "+args.Path)
	result, err := execute(ctx, dir, call.Name, args)
	if err != nil {
		return "Failed: " + result, nil
	}
	return result, nil
}
func (s *Service) code(ctx context.Context, r record, req app.Request, dir string, body object, out *result, push func(string, string)) error {
	key, err := s.secret(r)
	if err != nil {
		return err
	}
	open := r.Protocol == "openai"
	path := "messages"
	if open {
		path = "chat/completions"
	}
	body["stream"] = false
	body["tools"] = tools(open)
	var messages []object
	raw, _ := json.Marshal(body["messages"])
	if json.Unmarshal(raw, &messages) != nil {
		return errResponse
	}
	for step := 0; step < 24; step++ {
		body["messages"] = messages
		res, err := s.request(ctx, r.Profile, key, path, body)
		if err != nil {
			return err
		}
		var data struct {
			Content []json.RawMessage
			Choices []struct{ Message json.RawMessage }
			Usage   json.RawMessage
			balance
		}
		err = json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&data)
		res.Body.Close()
		if err != nil {
			return errResponse
		}
		b := headerBalance(res.Header)
		b.merge(data.balance)
		var calls []toolCall
		var tok counts
		var text string
		if open {
			var usage openUsage
			_ = json.Unmarshal(data.Usage, &usage)
			tok = usage.counts()
			var msg struct {
				Content string
				Calls   []toolCall `json:"tool_calls"`
			}
			if len(data.Choices) == 0 || json.Unmarshal(data.Choices[0].Message, &msg) != nil {
				return errResponse
			}
			text = msg.Content
			calls = msg.Calls
			var original object
			_ = json.Unmarshal(data.Choices[0].Message, &original)
			messages = append(messages, original)
			for i, c := range calls {
				calls[i].Name = c.Function.Name
				calls[i].Input = json.RawMessage(c.Function.Arguments)
			}
		} else {
			_ = json.Unmarshal(data.Usage, &tok)
			for _, part := range data.Content {
				var item struct {
					Type, Text string
					toolCall
				}
				if json.Unmarshal(part, &item) != nil {
					return errResponse
				}
				if item.Type == "text" {
					text += item.Text
				} else if item.Type == "tool_use" {
					calls = append(calls, item.toolCall)
				}
			}
			messages = append(messages, object{"role": "assistant", "content": data.Content})
		}
		// Один ответ инструмента может потребовать следующего оплачиваемого вызова.
		if err := s.settle(r.ID, req, tok.total(), b); err != nil {
			return err
		}
		if text != "" {
			if out.text.Len() > 0 {
				text = "\n" + text
			}
			push("delta", text)
			out.text.WriteString(text)
		}
		if len(calls) == 0 {
			if text == "" {
				return errResponse
			}
			return nil
		}
		var results []object
		for _, c := range calls {
			result, err := s.invoke(ctx, r.ID, req.TaskID, dir, c, push)
			if err != nil {
				return err
			}
			if open {
				messages = append(messages, object{"role": "tool", "tool_call_id": c.ID, "content": result})
			} else {
				results = append(results, object{"type": "tool_result", "tool_use_id": c.ID, "content": result})
			}
		}
		if !open {
			messages = append(messages, object{"role": "user", "content": results})
		}
	}
	return errors.New("Достигнут предел действий. Продолжите новым запросом.")
}
func (s *Service) settle(id string, req app.Request, tokens int64, b balance) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	a := s.accounts[id]
	r := a.record
	r.accountFor(req.Model, tokens, b, r.requestRate(req.Model), !a.jobs[req.TaskID].shared)
	return s.commit(a, r)
}
