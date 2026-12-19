package claude

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
	"github.com/zalando/go-keyring"
)

type Model struct {
	ID          string   `json:"id"`
	Kind        string   `json:"kind"`
	Tools       bool     `json:"tools"`
	Vision      bool     `json:"vision"`
	Temperature bool     `json:"temperature"`
	Fast        bool     `json:"fast"`
	Length      bool     `json:"length"`
	Efforts     []string `json:"efforts"`
	Sizes       []string `json:"sizes"`
	Seconds     []string `json:"seconds"`
	FastFactor  float64  `json:"fastFactor"`
	Rate        float64  `json:"token_multiplier"`
}
type Options struct {
	Effort      string   `json:"effort"`
	Fast        bool     `json:"fast"`
	Max         int      `json:"max"`
	Temperature *float64 `json:"temperature"`
}
type Catalog struct {
	Models []Model `json:"models"`
	Usage  Usage   `json:"usage"`
	at     time.Time
}

func (b *balance) merge(v balance) {
	if v.Remaining != nil {
		b.Remaining = v.Remaining
	}
	if v.Size > 0 {
		b.Size = v.Size
	}
	if v.Charge != nil {
		b.Charge = v.Charge
	}
	if v.Rate > 0 {
		b.Rate = v.Rate
	}
	if v.Before != nil {
		b.Before = v.Before
	}
	if v.Revision > 0 {
		b.Revision = v.Revision
	}
}
func (r *record) mergeCatalog(c Catalog) {
	r.Models = c.Models
	for _, m := range c.Models {
		if validRate(m.Rate) {
			r.setRate(m.ID, m.Rate, "api")
		}
	}
	if c.Usage.Verified {
		r.Usage.apply(0, 1, balance{Remaining: c.Usage.Remaining, Size: c.Usage.Size, Revision: c.Usage.Revision})
	}
}
func validID(id string) bool { return modelID.MatchString(id) && !strings.Contains(id, "..") }
func (p Profile) supports(id string) bool {
	return validID(id) && (p.Model == id || slices.ContainsFunc(p.Models, func(m Model) bool { return m.ID == id }))
}
func (p Profile) spec(id string) Model {
	for _, m := range p.Models {
		if m.ID == id {
			return m
		}
	}
	return defaults(id, p.Protocol)
}
func defaults(id, protocol string) Model {
	m := Model{ID: id, Kind: "text", Length: true}
	name := strings.ToLower(id)
	if protocol == "anthropic" && strings.HasPrefix(name, "claude-") {
		m.Tools = true
		m.Vision = true
	} else if protocol == "openai" {
		switch {
		case strings.HasPrefix(name, "gpt-image-"):
			m.Kind = "image"
			m.Sizes = []string{"1024x1024", "1536x1024", "1024x1536"}
		case strings.HasPrefix(name, "gpt-4"):
			m.Tools = true
			m.Vision = true
			m.Temperature = true
		case strings.HasPrefix(name, "gpt-5"):
			m.Tools = true
			m.Vision = true
			m.Efforts = []string{"low", "medium", "high"}
		}
	}
	return m
}

type listed struct {
	ID             string                     `json:"id"`
	Multiplier     float64                    `json:"multiplier"`
	FastMultiplier float64                    `json:"fast_multiplier"`
	Tools          *bool                      `json:"supports_tools"`
	Vision         *bool                      `json:"supports_vision"`
	Reasoning      *bool                      `json:"supports_reasoning"`
	Outputs        []string                   `json:"output_modalities"`
	Parameters     []string                   `json:"supported_parameters"`
	Capabilities   map[string]json.RawMessage `json:"capabilities"`
	Rate           float64                    `json:"token_multiplier"`
	Architecture   struct {
		Input  []string `json:"input_modalities"`
		Output []string `json:"output_modalities"`
	} `json:"architecture"`
}

func (item listed) model(protocol string) Model {
	m := defaults(item.ID, protocol)
	m.Rate = item.Rate
	if !validRate(m.Rate) {
		m.Rate = item.Multiplier
	}
	if item.Tools != nil {
		m.Tools = *item.Tools
	}
	if item.Vision != nil {
		m.Vision = *item.Vision
	}
	if item.Reasoning != nil {
		m.Efforts = nil
		if *item.Reasoning {
			m.Efforts = []string{"low", "medium", "high"}
		}
	}
	if item.FastMultiplier > 1 && validRate(item.FastMultiplier) {
		m.Fast = true
		m.FastFactor = item.FastMultiplier
	}
	cap := item.Capabilities
	flag := func(name string, fallback bool) bool {
		raw, ok := cap[name]
		if !ok {
			return fallback
		}
		var v struct{ Supported bool }
		if json.Unmarshal(raw, &v) == nil {
			return v.Supported
		}
		return string(raw) == "true"
	}
	if item.Parameters != nil {
		has := func(k string) bool { return slices.Contains(item.Parameters, k) }
		m.Tools = has("tools")
		m.Temperature = has("temperature")
		m.Fast = has("service_tier")
		m.Length = has("max_tokens") || has("max_completion_tokens")
		if !has("reasoning_effort") {
			m.Efforts = nil
		} else {
			m.Efforts = []string{"low", "medium", "high"}
		}
	}
	if item.Architecture.Input != nil {
		m.Vision = slices.Contains(item.Architecture.Input, "image")
	}
	m.Tools = flag("tools", m.Tools)
	m.Vision = flag("vision", flag("image_input", m.Vision))
	m.Length = flag("max_tokens", m.Length)
	m.Fast = flag("fast", m.Fast)
	m.Temperature = flag("temperature", m.Temperature)
	if protocol == "openai" {
		outputs := item.Outputs
		if outputs == nil {
			outputs = item.Architecture.Output
		}
		image := m.Kind == "image" && outputs == nil || slices.Contains(outputs, "image")
		m.Kind = "text"
		if flag("image_generation", image) {
			m.Kind = "image"
		}
		if flag("video_generation", slices.Contains(outputs, "video")) {
			m.Kind = "video"
		}
	}
	if m.Kind != "text" {
		m.Tools = false
		m.Vision = false
		m.Length = false
		m.Temperature = false
		m.Fast = false
	}
	if raw := cap["efforts"]; raw != nil {
		_ = json.Unmarshal(raw, &m.Efforts)
	}
	if raw := cap["sizes"]; raw != nil {
		_ = json.Unmarshal(raw, &m.Sizes)
	}
	if raw := cap["seconds"]; raw != nil {
		_ = json.Unmarshal(raw, &m.Seconds)
	}
	if m.Kind != "text" {
		m.Efforts = nil
	} else {
		m.Sizes = nil
	}
	if m.Kind != "video" {
		m.Seconds = nil
	}
	return m
}

// Только GET. Недоступность каталога не исключает ввод идентификатора вручную.
func (s *Service) Discover(f Form) (Catalog, error) {
	if f.Model == "" {
		f.Model = "manual"
	}
	if f.Name == "" {
		f.Name = "API"
	}
	if err := f.validate(); err != nil {
		return Catalog{}, err
	}
	s.mu.Lock()
	if s.ctx.Err() != nil {
		s.mu.Unlock()
		return Catalog{}, errBusy
	}
	var r record
	if a := s.accounts[f.ID]; a != nil {
		r = a.record
	} else if f.ID != "" {
		s.mu.Unlock()
		return Catalog{}, errProfile
	}
	s.wg.Add(1)
	defer s.wg.Done()
	s.mu.Unlock()
	key := f.Key
	if key == "" {
		if r.Offline || r.Address != f.Address {
			return Catalog{}, errKey
		}
		var err error
		key, err = s.secret(r)
		if err != nil {
			return Catalog{}, err
		}
	}
	ctx, cancel := context.WithTimeout(s.ctx, 15*time.Second)
	defer cancel()
	cat := Catalog{at: time.Now(), Models: []Model{}}
	seen := map[string]bool{}
	path := "models"
	for page := 0; page < 20; page++ {
		res, err := s.request(ctx, Profile{Address: f.Address, Protocol: f.Protocol, Bearer: f.Bearer}, key, path, nil)
		if err != nil {
			return Catalog{}, err
		}
		var data struct {
			Data []listed
			More bool   `json:"has_more"`
			Last string `json:"last_id"`
			balance
		}
		err = json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&data)
		res.Body.Close()
		if err != nil || data.Data == nil {
			return Catalog{}, errResponse
		}
		b := headerBalance(res.Header)
		b.merge(data.balance)
		cat.Usage.apply(0, 1, b)
		for _, item := range data.Data {
			if !validID(item.ID) || seen[item.ID] || strings.Contains(item.ID, key) {
				continue
			}
			seen[item.ID] = true
			cat.Models = append(cat.Models, item.model(f.Protocol))
		}
		if !data.More || !validID(data.Last) {
			break
		}
		path = "models?after_id=" + url.QueryEscape(data.Last)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.catalogs) >= 32 {
		clear(s.catalogs)
	}
	s.catalogs[f.fingerprint()] = cat
	return cat, nil
}
func (s *Service) Select(id string, local int, model string, o Options, study string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	a := s.accounts[id]
	if a == nil || a.Offline || !a.supports(model) || study != "" && study != "off" && app.Lessons[study] == "" {
		return errProfile
	}
	r := a.record
	m := r.spec(model)
	if !slices.Contains(m.Efforts, o.Effort) {
		o.Effort = ""
	}
	if !m.Fast {
		o.Fast = false
	}
	if !m.Temperature {
		o.Temperature = nil
	}
	if !m.Length {
		o.Max = 0
	}
	if o.Max < 0 || o.Max > 128000 || o.Temperature != nil && (*o.Temperature < 0 || *o.Temperature > 1) {
		return errProfile
	}
	r.Settings = maps.Clone(r.Settings)
	r.Settings[model] = o
	r.Selected = model
	if study != "" {
		r.Study = study
	}
	if cid := a.local[local]; cid != "" {
		c := r.Chats[cid]
		c.Model = model
		r.Chats = maps.Clone(r.Chats)
		r.Chats[cid] = c
		r.Last = cid
	}
	return s.commit(a, r)
}
func (s *Service) Logout(id string, confirmed bool) error {
	if !confirmed {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	a := s.accounts[id]
	if a == nil {
		return errProfile
	}
	if len(a.jobs) > 0 || a.checking {
		return errBusy
	}
	old := a.record
	r := old
	r.Offline = true
	if err := s.commit(a, r); err != nil {
		return err
	}
	if e := s.vault.remove(vaultName, old.credential()); e != nil && !errors.Is(e, keyring.ErrNotFound) {
		_ = s.commit(a, old)
		return errVault
	}
	clear(a.local)
	clear(s.catalogs)
	s.probeResult = nil
	return nil
}

// При первом открытии старого профиля загружаем только каталог. Поздний ответ
// не должен сбрасывать остаток после запроса или менять данные другого ключа.
func (s *Service) RefreshCatalog(id string) error {
	s.mu.Lock()
	a := s.accounts[id]
	if a == nil || a.Offline {
		s.mu.Unlock()
		return errProfile
	}
	before := a.record
	s.mu.Unlock()
	cat, err := s.Discover(Form{ID: id, Name: before.Name, Address: before.Address, Bearer: before.Bearer, Protocol: before.Protocol, Model: before.Model})
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if a.Offline || a.Ref != before.Ref || a.Protocol != before.Protocol || a.Bearer != before.Bearer {
		return errProfile
	}
	if len(cat.Models) == 0 {
		return errResponse
	}
	cat.Usage = Usage{}
	r := a.record
	r.mergeCatalog(cat)
	return s.commit(a, r)
}
