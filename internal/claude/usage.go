package claude

import (
	"errors"
	"maps"
	"math"
	"net/http"
	"strconv"
	"time"
)

// Поля usage в message_delta накопительные. Декодируем дельты в ту же
// структуру, сохраняя отсутствующие поля из message_start.
type counts struct {
	Input  int64 `json:"input_tokens"`
	Output int64 `json:"output_tokens"`
	Read   int64 `json:"cache_read_input_tokens"`
	Write  int64 `json:"cache_creation_input_tokens"`
}

func (c counts) total() int64 {
	for _, n := range []int64{c.Input, c.Output, c.Read, c.Write} {
		if n < 0 || n > 1e10 {
			return 0
		}
	}
	return c.Input + c.Output + c.Read + c.Write
}

type Usage struct {
	Charged   float64          `json:"charged"`
	Estimated bool             `json:"estimated"`
	ByModel   map[string]int64 `json:"byModel,omitempty"`
	Revision  int64            `json:"revision,omitempty"`
	Spent     int64            `json:"spent"`
	Size      int64            `json:"size"`
	Remaining *float64         `json:"remaining"`
	Verified  bool             `json:"verified"`
	Updated   int64            `json:"updated"`
}
type balance struct {
	Charge    *float64 `json:"token_charge"`
	Rate      float64  `json:"token_multiplier"`
	Before    *float64 `json:"token_balance_before"`
	Revision  int64    `json:"balance_revision"`
	Remaining *float64 `json:"token_balance"`
	Size      int64    `json:"token_package_size"`
}

func headerBalance(h http.Header) balance {
	var b balance
	b.Rate, _ = strconv.ParseFloat(h.Get("X-Token-Multiplier"), 64)
	b.Revision, _ = strconv.ParseInt(h.Get("X-Balance-Revision"), 10, 64)
	if v, e := strconv.ParseFloat(h.Get("X-Token-Charge"), 64); e == nil {
		b.Charge = &v
	}
	if v, e := strconv.ParseFloat(h.Get("X-Token-Balance-Before"), 64); e == nil {
		b.Before = &v
	}
	if v, err := strconv.ParseFloat(h.Get("X-Token-Balance"), 64); err == nil {
		b.Remaining = &v
	}
	b.Size, _ = strconv.ParseInt(h.Get("X-Token-Package-Size"), 10, 64)
	return b
}
func (u *Usage) clearBalance()   { *u = Usage{Spent: u.Spent, ByModel: u.ByModel} }
func validAmount(n float64) bool { return n >= 0 && n <= 1e15 }
func round(n float64) float64    { return math.Round(n*1e4) / 1e4 }
func validRate(n float64) bool   { return n >= 0.0001 && n <= 10000 }
func (u *Usage) migrate() {
	u.Charged = float64(u.Spent)
	if u.Size > 0 && u.Remaining != nil {
		u.Charged = math.Max(0, float64(u.Size)-*u.Remaining)
	}
	u.Estimated = !u.Verified
}
func (u *Usage) apply(tokens int64, rate float64, b balance) {
	u.Spent += tokens
	if b.Revision > 0 && b.Revision < u.Revision {
		return
	}
	if b.Size > 0 && b.Size <= 1e15 {
		u.Size = b.Size
	}
	if !validRate(rate) {
		rate = 1
	}
	charge := round(float64(tokens) * rate)
	reported := b.Charge != nil && validAmount(*b.Charge)
	if reported {
		charge = *b.Charge
	}
	if b.Remaining != nil && validAmount(*b.Remaining) {
		u.Remaining = b.Remaining
		u.Verified = true
		u.Revision = b.Revision
		if u.Size > 0 {
			u.Charged = round(math.Max(0, float64(u.Size)-*b.Remaining))
			u.Estimated = false
		} else if tokens > 0 || reported {
			u.Charged = round(u.Charged + charge)
			u.Estimated = u.Estimated || !reported
		}
	} else if tokens > 0 || reported {
		u.Charged = round(u.Charged + charge)
		u.Estimated = u.Estimated || !reported
		if u.Remaining != nil {
			left := math.Max(0, round(*u.Remaining-charge))
			u.Remaining = &left
		}
		u.Verified = false
	} else {
		return
	}
	u.Updated = time.Now().Unix()
}
func (p *Profile) setRate(model string, rate float64, source string) {
	p.Rates = maps.Clone(p.Rates)
	p.Sources = maps.Clone(p.Sources)
	p.Rates[model] = rate
	p.Sources[model] = source
}
func (p *Profile) requestRate(id string) float64 {
	rate := p.Rates[id]
	if !validRate(rate) {
		rate = 1
	}
	if model := p.spec(id); model.Fast && p.Settings[id].Fast && model.FastFactor > 1 {
		rate *= model.FastFactor
	}
	return rate
}
func (p *Profile) accountFor(model string, tokens int64, b balance, rate float64, exclusive bool) {
	if validRate(b.Rate) {
		rate = b.Rate
		p.setRate(model, rate, "api")
	} else if exclusive && tokens > 0 && b.Before != nil && b.Remaining != nil && validAmount(*b.Before) && validAmount(*b.Remaining) && p.Sources[model] != "api" {
		// Атомарный остаток до и после одной операции. Две произвольные сверки не подходят.
		if inferred := round((*b.Before - *b.Remaining) / float64(tokens)); validRate(inferred) {
			rate = inferred
			p.setRate(model, rate, "inferred")
		}
	}
	p.countTokens(model, tokens)
	p.Usage.apply(tokens, rate, b)
}
func (p *Profile) countTokens(model string, tokens int64) {
	if tokens > 0 {
		by := maps.Clone(p.Usage.ByModel)
		if by == nil {
			by = map[string]int64{}
		}
		by[model] += tokens
		p.Usage.ByModel = by
	}
}

type Adjustment struct {
	Model     string   `json:"model"`
	Size      int64    `json:"size"`
	Remaining *float64 `json:"remaining"`
	Rate      float64  `json:"rate"`
	Reset     bool     `json:"reset"`
}

func (s *Service) Adjust(id string, v Adjustment) (Profile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	a := s.accounts[id]
	if a == nil {
		return Profile{}, errProfile
	}
	if len(a.jobs) > 0 || a.checking {
		return Profile{}, errBusy
	}
	if v.Size < 0 || v.Size > 1e15 || !validRate(v.Rate) ||
		v.Remaining == nil && v.Size > 0 && a.Usage.Remaining != nil && *a.Usage.Remaining > float64(v.Size) ||
		v.Remaining != nil && (!validAmount(*v.Remaining) || v.Size > 0 && *v.Remaining > float64(v.Size)) {
		return Profile{}, errors.New("Проверьте размер пакета, остаток и коэффициент.")
	}
	r := a.record
	if v.Model == "" {
		v.Model = r.Model
	}
	if !r.supports(v.Model) {
		return Profile{}, errProfile
	}
	if r.Sources[v.Model] != "api" && r.Rates[v.Model] != v.Rate {
		r.setRate(v.Model, v.Rate, "manual")
	}
	if v.Reset {
		r.Usage.clearBalance()
	} else {
		prevSize := r.Usage.Size
		r.Usage.Size = v.Size
		if v.Remaining != nil {
			r.Usage.Remaining = v.Remaining
			r.Usage.Verified = false
			r.Usage.Updated = time.Now().Unix()
		} else if r.Usage.Remaining == nil && v.Size > 0 {
			left := float64(v.Size)
			r.Usage.Remaining = &left
			r.Usage.Updated = time.Now().Unix()
		}
		if (prevSize != v.Size || v.Remaining != nil) && r.Usage.Remaining != nil && v.Size > 0 {
			r.Usage.Charged = round(float64(v.Size) - *r.Usage.Remaining)
			r.Usage.Estimated = true
		}
	}
	return r.Profile, s.commit(a, r)
}
