package profiles

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"
)

var ErrIndex = errors.New("некорректный profiles.json")
var uuid = regexp.MustCompile("(?i)^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$")

type object = map[string]any

// Исходное дерево сохраняет неизвестные поля, в том числе в режимах Dots.
// В интерфейс передаётся только проекция профилей.
type Index struct {
	data        object
	Profiles    []Profile
	Active      string
	Notes, Dots int
}
type Profile struct {
	ID, Name string
	Paths    Paths
}

func (i Index) MarshalJSON() ([]byte, error) { return json.Marshal(i.data) }

func Read(root string) (*Index, error) {
	data, err := os.ReadFile(filepath.Join(root, "profiles.json"))
	if err != nil {
		return nil, err
	}
	return parse(root, data)
}

// Повторяющиеся ключи неоднозначны. Не теряем первое значение при импорте.
func readValue(d *json.Decoder, depth int) (any, error) {
	if depth > 128 {
		return nil, ErrIndex
	}
	token, err := d.Token()
	if err != nil {
		return nil, ErrIndex
	}
	switch token {
	case json.Delim('{'):
		m := object{}
		for d.More() {
			key, err := d.Token()
			k, ok := key.(string)
			if err != nil || !ok {
				return nil, ErrIndex
			}
			if _, exists := m[k]; exists {
				return nil, ErrIndex
			}
			value, err := readValue(d, depth+1)
			if err != nil {
				return nil, err
			}
			m[k] = value
		}
		_, err = d.Token()
		return m, err
	case json.Delim('['):
		a := []any{}
		for d.More() {
			v, err := readValue(d, depth+1)
			if err != nil {
				return nil, err
			}
			a = append(a, v)
		}
		_, err = d.Token()
		return a, err
	default:
		return token, nil
	}
}

func parse(root string, raw []byte) (*Index, error) {
	if !utf8.Valid(raw) {
		return nil, ErrIndex
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	value, err := readValue(d, 0)
	m, ok := value.(object)
	if !ok || err != nil {
		return nil, ErrIndex
	}
	if _, err = d.Token(); err != io.EOF {
		return nil, ErrIndex
	}
	list, ok := m["profiles"].([]any)
	if !ok || !optionalID(m["active"]) {
		return nil, ErrIndex
	}
	if !defaults(m, object{"font": "sans", "appearance": "system", "notes": []any{}, "mute_notifications": false, "hide_emoji": false, "show_country": false}) ||
		!oneOf(m["font"], "sans", "serif", "mono") || !oneOf(m["appearance"], "system", "dark", "light") {
		return nil, ErrIndex
	}
	notes, ok := m["notes"].([]any)
	if !ok || !texts(notes...) {
		return nil, ErrIndex
	}
	idx := &Index{data: m, Notes: len(notes)}
	active, _ := m["active"].(string)
	seen := map[string]bool{}
	for _, v := range list {
		p, ok := v.(object)
		if !ok || !validProfile(p) {
			return nil, ErrIndex
		}
		id := strings.ToLower(p["id"].(string))
		if seen[id] {
			return nil, ErrIndex
		}
		seen[id] = true
		if idx.Active == "" || strings.EqualFold(active, id) {
			idx.Active = id
		}
		name := "Новый аккаунт"
		for _, key := range []string{"label", "nexoraAccountName", "workspace", "email"} {
			if value, ok := p[key].(string); ok && value != "" {
				name = value
				break
			}
		}
		project, _ := p["project"].(string)
		idx.Profiles = append(idx.Profiles, Profile{id, name, paths(root, id, project)})
		idx.Dots += len(p["dots"].([]any))
	}
	return idx, nil
}

func texts(values ...any) bool {
	for _, v := range values {
		if _, ok := v.(string); !ok {
			return false
		}
	}
	return true
}
func oneOf(v any, allowed ...string) bool {
	for _, s := range allowed {
		if v == s {
			return true
		}
	}
	return false
}
func optionalID(v any) bool { return v == nil || validID(v) }
func validID(v any) bool    { s, ok := v.(string); return ok && uuid.MatchString(s) }

func defaults(m, values object) bool {
	for k, v := range values {
		current, ok := m[k]
		if !ok {
			m[k] = v
			continue
		}
		if current == nil && v != nil {
			return false
		}
		switch v.(type) {
		case bool:
			if _, ok := current.(bool); !ok {
				return false
			}
		case string:
			if !texts(current) {
				return false
			}
		}
	}
	return true
}
func mode(v any) bool {
	m, ok := v.(object)
	return ok && defaults(m, object{"model": nil, "thread": "", "effort": ""}) && (m["model"] == nil || texts(m["model"]))
}
func validProfile(p object) bool {
	if !validID(p["id"]) || !optionalID(p["assistant"]) || !texts(p["email"], p["label"], p["workspace"], p["plan"], p["owner"]) || p["project"] != nil && !texts(p["project"]) {
		return false
	}
	if !defaults(p, object{"assistant": nil, "project": nil, "chat": false, "study": "off", "instructions": "", "dots": []any{}, "modes": []any{object{}, object{}}, "assistant_mode": object{}}) || !oneOf(p["study"], "off", "socratic", "recall", "explain", "practice") {
		return false
	}
	modes, ok := p["modes"].([]any)
	if !ok || len(modes) != 2 || !mode(modes[0]) || !mode(modes[1]) || !mode(p["assistant_mode"]) {
		return false
	}
	dots, ok := p["dots"].([]any)
	if !ok {
		return false
	}
	ids := map[string]bool{Personal: true}
	for _, v := range dots {
		dot, ok := v.(object)
		if !ok || !validID(dot["id"]) || !texts(dot["name"], dot["role"]) || !mode(dot["mode"]) {
			return false
		}
		id := strings.ToLower(dot["id"].(string))
		if ids[id] {
			return false
		}
		ids[id] = true
	}
	return true
}
