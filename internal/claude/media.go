package claude

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
	"github.com/google/uuid"
)

type pendingMedia struct {
	Job, Path, Model, Ref string
	Billed, Counted       bool
}
type mediaResult struct {
	ID, Status string
	Data       []struct {
		URL    string `json:"url"`
		Base64 string `json:"b64_json"`
	}
	Usage struct {
		Total int64 `json:"total_tokens"`
	}
	balance
}

var jobID = regexp.MustCompile("^[a-zA-Z0-9_-]{1,160}$")

const mediaLimit = 48 << 20

func (s *Service) Media(profile, file string) (string, error) {
	if uuid.Validate(file) != nil || len(file) != 36 {
		return "", errProfile
	}
	s.mu.Lock()
	a := s.accounts[profile]
	s.mu.Unlock()
	if a == nil || !strings.HasPrefix(profile, "claude-") || filepath.Base(profile) != profile {
		return "", errProfile
	}
	data, err := os.ReadFile(filepath.Join(s.dir, "media", profile, file))
	if err != nil || len(data) > mediaLimit {
		return "", errStorage
	}
	return "data:" + http.DetectContentType(data) + ";base64," + base64.StdEncoding.EncodeToString(data), nil
}
func (s *Service) media(ctx context.Context, r record, req app.Request, cid string, push func(string, string)) ([]app.GeneratedImage, error) {
	key, err := s.secret(r)
	if err != nil {
		return nil, err
	}
	m := r.spec(req.Model)
	path := "images/generations"
	if req.Media == "video" {
		path = "videos"
	}
	body := object{"model": m.ID, "prompt": req.Text}
	if req.MediaSize != "" {
		if !slices.Contains(m.Sizes, req.MediaSize) {
			return nil, errProfile
		}
		body["size"] = req.MediaSize
	}
	if req.Seconds != "" {
		if req.Media != "video" || !slices.Contains(m.Seconds, req.Seconds) {
			return nil, errProfile
		}
		body["seconds"] = req.Seconds
	}
	file := uuid.NewString()
	pending := pendingMedia{Path: path, Ref: r.Ref, Model: m.ID}
	if req.Resume != "" {
		file = req.Resume
		pending = r.Chats[cid].Pending[file]
		if pending.Ref != r.Ref || pending.Model != req.Model || pending.Path != path || !jobID.MatchString(pending.Job) {
			return nil, errHistory
		}
		body = nil
	}
	image := app.GeneratedImage{ID: file, Status: "running", Owner: r.ID, Kind: req.Media}
	emit := func(state string) {
		image.Status = state
		data, _ := json.Marshal(image)
		push("generation", string(data))
	}
	emit("running")
	ctx, cancel := context.WithTimeout(ctx, 20*time.Minute)
	defer cancel()
	var raw []byte
	for {
		endpoint := path
		if pending.Job != "" {
			endpoint += "/" + pending.Job
		}
		var payload any
		if body != nil {
			payload = body
		}
		res, err := s.request(ctx, r.Profile, key, endpoint, payload)
		if err != nil {
			return nil, err
		}
		var response mediaResult
		err = json.NewDecoder(io.LimitReader(res.Body, 68<<20)).Decode(&response)
		res.Body.Close()
		if err != nil {
			return nil, errResponse
		}
		b := headerBalance(res.Header)
		b.merge(response.balance)
		waiting := slices.Contains([]string{"queued", "pending", "processing", "in_progress", "running"}, response.Status)
		failed := slices.Contains([]string{"failed", "cancelled", "canceled"}, response.Status)
		if pending.Job == "" && (waiting || response.Status == "completed" && len(response.Data) == 0) {
			if !jobID.MatchString(response.ID) {
				return nil, errResponse
			}
			pending.Job = response.ID
		}
		if err = s.savePending(r.ID, cid, file, req, &pending, response.Usage.Total, b, failed); err != nil {
			return nil, err
		}
		if failed {
			return nil, errResponse
		}
		if waiting {
			body = nil
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-time.After(1500 * time.Millisecond):
			}
			continue
		}
		if len(response.Data) > 0 {
			value := response.Data[0]
			if value.URL != "" && value.Base64 == "" {
				// Подписанная ссылка того же шлюза. Заголовки API не передаются.
				u, e := url.Parse(value.URL)
				base, _ := url.Parse(r.Address)
				if e != nil || u.User != nil || u.Host != base.Host || u.Scheme != base.Scheme {
					return nil, errResponse
				}
				get, e := http.NewRequestWithContext(ctx, "GET", u.String(), nil)
				if e != nil {
					return nil, errResponse
				}
				content, e := s.client.Do(get)
				if e != nil {
					return nil, errNetwork
				}
				defer content.Body.Close()
				if content.StatusCode != 200 {
					return nil, errResponse
				}
				raw, err = io.ReadAll(io.LimitReader(content.Body, mediaLimit+1))
			} else {
				raw, err = base64.StdEncoding.DecodeString(value.Base64)
			}
		} else if pending.Job != "" {
			content, e := s.request(ctx, r.Profile, key, path+"/"+pending.Job+"/content", nil)
			if e != nil {
				return nil, e
			}
			raw, err = io.ReadAll(io.LimitReader(content.Body, mediaLimit+1))
			content.Body.Close()
		} else {
			return nil, errResponse
		}
		break
	}
	mime := http.DetectContentType(raw)
	if err != nil || len(raw) > mediaLimit || !strings.HasPrefix(mime, req.Media+"/") || !slices.Contains([]string{"video/mp4", "video/webm", "image/jpeg", "image/png", "image/webp"}, mime) {
		return nil, errors.New("Неподдерживаемый формат или размер медиафайла.")
	}
	dir := filepath.Join(s.dir, "media", r.ID)
	if os.MkdirAll(dir, 0700) != nil || os.WriteFile(filepath.Join(dir, file), raw, 0600) != nil {
		return nil, errStorage
	}
	emit("ready")
	return []app.GeneratedImage{image}, nil
}

// Сохраняем идентификатор задачи и её списание в одной записи.
// Повторный GET не расходует пакет повторно.
func (s *Service) savePending(id, cid, file string, req app.Request, p *pendingMedia, tokens int64, b balance, failed bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	a := s.accounts[id]
	r := a.record
	c := r.Chats[cid]
	if tokens < 0 || tokens > 1e10 {
		return errResponse
	}
	if p.Counted {
		tokens = 0
	}
	if p.Billed {
		b.Charge = nil
	}
	if tokens == 0 && b.Charge == nil && b.Remaining == nil && !failed && c.Pending[file] == *p {
		return nil
	}
	if p.Billed && tokens > 0 {
		// Число исходных токенов может появиться позже списания за задачу.
		r.countTokens(req.Model, tokens)
		r.Usage.Spent += tokens
		r.Usage.apply(0, 1, b)
	} else {
		r.accountFor(req.Model, tokens, b, r.Rates[req.Model], !a.jobs[req.TaskID].shared)
	}
	p.Counted = p.Counted || tokens > 0
	p.Billed = p.Billed || tokens > 0 || b.Charge != nil || b.Remaining != nil
	c.Pending = maps.Clone(c.Pending)
	if c.Pending == nil {
		c.Pending = map[string]pendingMedia{}
	}
	if failed {
		delete(c.Pending, file)
	} else if p.Job != "" {
		c.Pending[file] = *p
	}
	r.Chats = maps.Clone(r.Chats)
	r.Chats[cid] = c
	return s.commit(a, r)
}
