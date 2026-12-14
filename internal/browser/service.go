// Package browser hosts untrusted pages outside the Wails webview.
package browser

import (
	"errors"
	"math"
	"net/url"
	"regexp"
	"strings"
	"sync"
)

type Bounds struct {
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	Width  float64 `json:"width"`
	Height float64 `json:"height"`
	Scale  float64 `json:"scale"`
}
type Request struct {
	Action  string `json:"action"`
	URL     string `json:"url"`
	Profile string `json:"profile"`
	Bounds  Bounds `json:"bounds"`
}
type Status struct {
	DownloadBlocked bool   `json:"downloadBlocked"`
	Visible         bool   `json:"visible"`
	URL             string `json:"url"`
	Back            bool   `json:"back"`
	Forward         bool   `json:"forward"`
	Loading         bool   `json:"loading"`
	Error           string `json:"error"`
}
type Service struct {
	mu      sync.Mutex
	profile string
	native  platform
}

var idPattern = regexp.MustCompile("^[a-zA-Z0-9_-]{1,64}$")

func allowed(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Hostname() == "" || u.User != nil || strings.ContainsAny(raw, "\\\r\n\t") {
		return false
	}
	return true
}
func (b Bounds) valid() bool {
	for _, v := range []float64{b.X, b.Y, b.Width, b.Height, b.Scale} {
		if v < 0 || v > 32768 || math.IsNaN(v) {
			return false
		}
	}
	return b.Scale > 0 && b.Scale <= 10
}

func (s *Service) Command(r Request) (Status, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !idPattern.MatchString(r.Profile) || !r.Bounds.valid() {
		return Status{}, errors.New("Некорректные параметры панели")
	}
	switch r.Action {
	case "open":
		if !allowed(r.URL) {
			return Status{}, errors.New("Недопустимый адрес сайта")
		}
		if s.profile != "" && s.profile != r.Profile {
			if _, err := s.native.apply(Request{Action: "close"}); err != nil {
				return Status{}, err
			}
		}
		s.profile = r.Profile
	case "close", "status", "layout", "back", "forward", "reload":
		if r.Profile != s.profile {
			return Status{}, nil
		}
	default:
		return Status{}, errors.New("Неизвестная команда браузера")
	}
	result, err := s.native.apply(r)
	if r.Action == "close" && err == nil {
		s.profile = ""
	}
	return result, err
}
