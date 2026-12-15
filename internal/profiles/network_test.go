package profiles

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestMeasurements(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/trace":
			w.Write([]byte("ip=127.0.0.1\nloc=FR\n"))
		case "/speed":
			w.Write(make([]byte, speedBytes))
		default:
			w.Write([]byte("loc=XX"))
		}
	}))
	defer srv.Close()
	if code, err := readCountry(srv.URL + "/trace"); err != nil || code != "FR" {
		t.Fatal(code, err)
	}
	if _, err := readCountry(srv.URL); err == nil {
		t.Fatal("неизвестная страна")
	}
	if speed, err := measureSpeed(srv.URL + "/speed"); err != nil || speed <= 0 {
		t.Fatal(speed, err)
	}
	if _, err := measureSpeed(srv.URL); err == nil {
		t.Fatal("неполный ответ")
	}
}
