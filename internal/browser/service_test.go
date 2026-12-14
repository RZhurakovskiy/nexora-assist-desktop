package browser

import "testing"

func TestPanelInput(t *testing.T) {
	for _, raw := range []string{"https://example.com/", "http://localhost:5173", "http://[::1]:8080/"} {
		if !allowed(raw) {
			t.Errorf("rejected %q", raw)
		}
	}
	for _, raw := range []string{"file:///page", "data:text/plain,x", "javascript:void(0)", "https://name:password@example.com", "https://name@example.com", "https://", "https://example.com\\path", "https://example.com/\x00"} {
		if allowed(raw) {
			t.Errorf("accepted %q", raw)
		}
	}
	var s Service
	for _, profile := range []string{"", "../demo", "a/b"} {
		if _, err := s.Command(Request{Action: "status", Profile: profile, Bounds: Bounds{Scale: 1}}); err == nil {
			t.Errorf("accepted %q", profile)
		}
	}
}
