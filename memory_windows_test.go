//go:build paneltest

package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"runtime"
	"testing"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/browser"
	wails "github.com/wailsapp/wails/v2/pkg/runtime"
)

func TestPanelLifetime(t *testing.T) {
	preparePanel(t)
	t.Setenv("LOCALAPPDATA", t.TempDir())
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("<title>Panel</title>")) }))
	defer server.Close()
	var panel browser.Service
	done := make(chan struct{})
	run(&panel, func(ctx context.Context) {
		go func() {
			defer wails.Quit(ctx)
			wails.WindowShow(ctx)
			time.Sleep(time.Second)
			req := browser.Request{Profile: "lifetime", URL: server.URL, Bounds: browser.Bounds{Width: 360, Height: 240, Scale: 1}}
			var base int
			for i := 1; i <= 12; i++ {
				req.Action = "open"
				state, err := panel.Command(req)
				if err != nil || state.Error != "" || !state.Visible {
					t.Errorf("open %d: %v %+v", i, err, state)
					return
				}
				time.Sleep(350 * time.Millisecond)
				req.Action = "close"
				if _, err = panel.Command(req); err != nil {
					t.Error(err)
					return
				}
				time.Sleep(500 * time.Millisecond)
				runtime.GC()
				var mem runtime.MemStats
				runtime.ReadMemStats(&mem)
				count := runtime.NumGoroutine()
				t.Logf("cycle %d heap %d KiB goroutines %d", i, mem.HeapAlloc/1024, count)
				if i == 3 {
					base = count
				}
				if i == 12 && count > base+5 {
					t.Errorf("goroutines: %d -> %d", base, count)
				}
			}
			close(done)
		}()
	})
	select {
	case <-done:
	default:
		t.Error("panel cycles did not finish")
	}
}
