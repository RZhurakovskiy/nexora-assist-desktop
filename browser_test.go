//go:build paneltest

package main

import (
	"context"
	_ "embed"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/browser"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

//go:embed scripts/panel.js
var scenario string

func TestPanel(t *testing.T) {
	preparePanel(t)
	root, err := os.MkdirTemp("", "nexora-panel-*")
	if err != nil {
		t.Fatal(err)
	}
	// WebView2 освобождает файлы метрик уже после закрытия окна.
	t.Cleanup(func() {
		deadline := time.Now().Add(5 * time.Second)
		for {
			err := os.RemoveAll(root)
			if err == nil {
				return
			}
			if !errors.Is(err, os.ErrPermission) || time.Now().After(deadline) {
				t.Error(err)
				return
			}
			time.Sleep(100 * time.Millisecond)
		}
	})
	t.Setenv("LOCALAPPDATA", root)
	t.Setenv("XDG_DATA_HOME", root)
	t.Setenv("WEBVIEW2_USER_DATA_FOLDER", filepath.Join(root, "webview"))
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	_, engineErr := os.Stat(filepath.Join(filepath.Dir(exe), "engine"))
	script := strings.ReplaceAll(scenario, "MISSING_ENGINE", fmt.Sprint(os.IsNotExist(engineErr)))
	var panel browser.Service
	reports := make(chan string, 32)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/report":
			reports <- r.URL.Query().Get("value")
		case "/file":
			w.Header().Set("Content-Disposition", "attachment; filename=nexora-panel-test.txt")
			fmt.Fprint(w, "panel test")
		case "/one", "/two", "/other":
			w.Header().Set("Content-Type", "text/html")
			fmt.Fprint(w, `<!doctype html><body style="height:2500px"><input id="field" value="abc">
  <a id="file" href="/file" download>file</a>
  <script>
  const report=value=>fetch('/report?value='+encodeURIComponent(value));
  const path=location.pathname;
  const fresh=!document.cookie.includes('panel=yes');
  if (window.go || window.runtime || window.opener || window.parent!==window) report('unexpected host');
  if(path==='/one') document.cookie="panel=yes;path=/";
  if(path==='/other'&&!fresh || path==='/two'&&fresh) report('wrong session');
  field.focus();field.select();
  setTimeout(()=>{
    scrollTo(0,350);
    if(document.activeElement!==field || field.selectionStart!==0 || field.selectionEnd!==3 || scrollY!==350) report('interaction failed');
    report((performance.getEntriesByType('navigation')[0]?.type==='reload'?'reload':path)+' '+innerWidth+' '+innerHeight);
    if(path==='/other'){
      if(window.open('/popup')) report('popup allowed');
      if(window.chrome) Notification.requestPermission().then(x=>report(x==='denied'?'denied':'permission allowed')); else navigator.geolocation.getCurrentPosition(()=>report('permission allowed'),e=>report(e.code===1?'denied':'permission allowed'));
      file.click();
    }
  },250);
  </script>`)
		case "/popup":
			reports <- "popup loaded"
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	done := make(chan string, 1)
	run(&panel, func(ctx context.Context) {
		runtime.EventsOn(ctx, "panel-test", func(args ...interface{}) {
			msg := args[0].(string)
			t.Log(msg)
			if strings.HasPrefix(msg, "screen ") {
				return
			}
			switch msg {
			case "move":
				runtime.WindowSetPosition(ctx, 1960, 60)
				runtime.WindowSetSize(ctx, 960, 640)
			case "return":
				runtime.WindowSetPosition(ctx, 60, 60)
			default:
				done <- msg
			}
		})
		go func() {
			defer runtime.Quit(ctx)
			runtime.WindowSetPosition(ctx, 60, 60)
			time.Sleep(time.Second)
			runtime.WindowExecJS(ctx, strings.ReplaceAll(script, "BASE", srv.URL))
			timeout := time.After(60 * time.Second)
			for {
				select {
				case result := <-done:
					if result != "done" {
						t.Error(result)
					}
					return
				case value := <-reports:
					t.Log(value)
					name, _, _ := strings.Cut(value, " ")
					switch name {
					case "/one", "/two", "reload", "/other", "denied":
						runtime.EventsEmit(ctx, "panel-report", name)
					default:
						t.Errorf("unexpected %s", value)
					}
				case <-timeout:
					t.Error("panel timeout")
					return
				}
			}
		}()
	})
}
