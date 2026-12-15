package profiles

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

const speedBytes = 4 << 20
const speedHost = "https://speed.cloudflare.com"

var errMeasurement = errors.New("не удалось выполнить измерение")
var measurementClient = &http.Client{Timeout: 12 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func (s *Startup) CountryEnabled() bool {
	<-s.ready
	if s.session == nil {
		return false
	}
	s.session.chatMu.Lock()
	defer s.session.chatMu.Unlock()
	return s.session.index.data["show_country"] == true
}

func (s *Startup) SetCountry(enabled bool) error { return s.saveField("show_country", enabled) }

func (s *Startup) Country() (string, error) {
	if !s.CountryEnabled() {
		return "", nil
	}
	return readCountry(speedHost + "/cdn-cgi/trace")
}

func readCountry(url string) (string, error) {
	r, err := measurementClient.Get(url)
	if err != nil {
		return "", errMeasurement
	}
	defer r.Body.Close()
	if r.StatusCode != http.StatusOK {
		return "", errMeasurement
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, 4096))
	if err == nil {
		for _, line := range strings.Split(string(data), "\n") {
			code, ok := strings.CutPrefix(strings.TrimSpace(line), "loc=")
			if ok && len(code) == 2 && code != "XX" && code[0] >= 'A' && code[0] <= 'Z' && code[1] >= 'A' && code[1] <= 'Z' {
				return code, nil
			}
		}
	}
	return "", errMeasurement
}

func (s *Startup) TestSpeed() (float64, error) {
	return measureSpeed(fmt.Sprintf("%s/__down?bytes=%d", speedHost, speedBytes))
}

func measureSpeed(url string) (float64, error) {
	r, err := measurementClient.Get(url)
	if err != nil {
		return 0, errMeasurement
	}
	defer r.Body.Close()
	if r.StatusCode != http.StatusOK {
		return 0, errMeasurement
	}
	start := time.Now()
	n, err := io.Copy(io.Discard, io.LimitReader(r.Body, speedBytes+1))
	seconds := time.Since(start).Seconds()
	if err != nil || n != speedBytes || seconds <= 0 {
		return 0, errMeasurement
	}
	return float64(n) * 8 / 1e6 / seconds, nil
}
