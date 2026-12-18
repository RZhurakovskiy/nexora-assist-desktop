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
	Spent     int64    `json:"spent"`
	Size      int64    `json:"size"`
	Remaining *float64 `json:"remaining"`
	Verified  bool     `json:"verified"`
	Updated   int64    `json:"updated"`
}
type balance struct {
	Remaining *float64 `json:"token_balance"`
	Size      int64    `json:"token_package_size"`
}

func headerBalance(h http.Header) balance {
	var b balance
	if v, err := strconv.ParseFloat(h.Get("X-Token-Balance"), 64); err == nil {
		b.Remaining = &v
	}
	b.Size, _ = strconv.ParseInt(h.Get("X-Token-Package-Size"), 10, 64)
	return b
}
func (u *Usage) clearBalance()   { *u = Usage{Spent: u.Spent} }
func validAmount(n float64) bool { return n >= 0 && n <= 1e15 }
func (u *Usage) apply(tokens int64, rate float64, b balance) {
	u.Spent += tokens
	if b.Size > 0 && b.Size <= 1e15 {
		u.Size = b.Size
	}
	if b.Remaining != nil && validAmount(*b.Remaining) {
		u.Remaining = b.Remaining
		u.Verified = true
		u.Updated = time.Now().Unix()
	} else if tokens > 0 && u.Remaining != nil {
		if rate == 0 {
			rate = 1
		}
		left := math.Max(0, math.Round((*u.Remaining-float64(tokens)*rate)*1e4)/1e4)
		u.Remaining = &left
		u.Verified = false
		u.Updated = time.Now().Unix()
	}
}

type Adjustment struct {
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
	if v.Size < 0 || v.Size > 1e15 || v.Rate < 0.0001 || v.Rate > 10000 ||
		v.Remaining == nil && v.Size > 0 && a.Usage.Remaining != nil && *a.Usage.Remaining > float64(v.Size) ||
		v.Remaining != nil && (!validAmount(*v.Remaining) || v.Size > 0 && *v.Remaining > float64(v.Size)) {
		return Profile{}, errors.New("Проверьте размер пакета, остаток и коэффициент.")
	}
	r := a.record
	r.Rates = maps.Clone(r.Rates)
	r.Rates[r.Model] = v.Rate
	if v.Reset {
		r.Usage.clearBalance()
	} else {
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
	}
	return r.Profile, s.commit(a, r)
}
