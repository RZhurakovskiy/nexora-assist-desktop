//go:build paneltest

package codex

import (
	"context"
	_ "embed"
	"encoding/json"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/profiles"
	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	wailsrt "github.com/wailsapp/wails/v2/pkg/runtime"
	"golang.org/x/sys/windows"
)

//go:embed testdata/review.js
var reviewScenario string

func TestProjectReviewWindow(t *testing.T) {
	root := t.TempDir()
	t.Setenv("LOCALAPPDATA", root)
	gate := make(chan struct{})
	resume := sync.OnceFunc(func() { close(gate) })
	defer resume()
	command := func(id, script string) func(*http.Request) params {
		return func(*http.Request) params {
			args, _ := json.Marshal(params{"cmd": script, "login": false})
			return params{"type": "function_call", "name": "exec_command", "id": "fc_" + id, "call_id": "call_" + id, "arguments": string(args)}
		}
	}
	f := offlineSequence(t, gate,
		command("site", "New-Item -ItemType Directory -Path 'Desktop/Mini Site'; Set-Content -LiteralPath 'Desktop/Mini Site/index.html' -Value '<h1>mini</h1>'; Set-Content -LiteralPath 'Desktop/Mini Site/style.css' -Value 'body { color: red }'"),
		command("next", "if ((Split-Path -Leaf $PWD.Path) -eq 'Mini Site') { Set-Content -LiteralPath 'next.txt' -Value 'ok' }"),
		command("split", `New-Item -ItemType Directory -Path 'Desktop/NextSite','pages' | Out-Null
Set-Content -LiteralPath 'Desktop/NextSite/package.json','package.json' -Value '{"name":"next-site"}'
Set-Content -LiteralPath 'pages/index.js' -Value 'export default function Home() {}'`),
		command("root", "if ((Test-Path -LiteralPath 'pages/index.js') -and (Test-Path -LiteralPath 'package.json')) { Set-Content -LiteralPath 'root.txt' -Value 'ok' }"),
		command("pair", "foreach ($name in 'First','Second') { New-Item -ItemType Directory -Path $name; Set-Content -LiteralPath ($name + '/index.html') -Value $name }"),
		command("launch", "if ((Split-Path -Leaf $PWD.Path) -eq 'Second') { Set-Content -LiteralPath 'launched.txt' -Value 'ok' }"),
		command("manual", "New-Item -ItemType Directory -Path 'Child'; Set-Content -LiteralPath 'Child/index.html' -Value 'child'"),
		siteQuestions,
		waitingQuestions,
	)
	startup := profiles.NewStartup()
	release, err := profiles.Start(startup)
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	p, err := profiles.Chat(startup)
	if err != nil {
		t.Fatal(err)
	}
	p.Owner, p.ProjectMode = "test", true
	if path, err := filepath.Rel(root, p.DefaultProject); err != nil || !filepath.IsLocal(path) || p.Project != p.DefaultProject {
		t.Fatal("Проверка должна выполняться во временной папке профиля")
	}
	if err = p.Save(); err != nil {
		t.Fatal(err)
	}
	desk := filepath.Join(p.DefaultProject, "Desktop")
	if err = os.MkdirAll(desk, 0700); err != nil {
		t.Fatal(err)
	}
	repo := t.TempDir()
	git := func(args ...string) {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = repo
		if data, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("%v %s", err, data)
		}
	}
	git("init", "-q")
	git("config", "core.autocrlf", "false")
	name := filepath.Join(repo, "test.txt")
	middle := strings.Repeat("middle\n", 12)
	original := "first\n" + middle + "last\n"
	if err = os.WriteFile(name, []byte(original), 0600); err != nil {
		t.Fatal(err)
	}
	git("add", "test.txt")
	git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "test")
	if err = os.WriteFile(name, []byte("start\n"+middle+"end\n"), 0600); err != nil {
		t.Fatal(err)
	}
	var live context.Context
	ready := make(chan struct{})
	completed := make(chan string, 9)
	accounts, shutdown := NewAccounts(startup, nil, func(e app.Event) {
		<-ready
		if e.Kind == "completed" {
			select {
			case completed <- e.ConversationID:
			default:
				t.Error("Лишний ответ")
			}
		}
		wailsrt.EventsEmit(live, "chat:stream", e)
	}, func(string) (string, error) { return repo, nil })
	defer shutdown()
	if _, err = accounts.List(); err != nil {
		t.Fatal(err)
	}
	b := accounts.sessions[p.ID]
	b.cfg = f.Config
	b.desktop = func() string { return desk }
	b.authorize = func(_ context.Context, _ *Client, want Identity) (Identity, error) { return want, nil }

	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err := windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED); err != nil {
		t.Fatal(err)
	}
	defer windows.CoUninitialize()
	result := make(chan string, 1)
	finished := make(chan struct{})
	err = wails.Run(&options.App{
		Title: "Nexora Assist · Проверка изменений", Width: 1120, Height: 760,
		AssetServer: &assetserver.Options{Assets: os.DirFS("../../frontend/dist")},
		Bind:        []interface{}{startup, accounts},
		OnStartup:   func(ctx context.Context) { live = ctx; close(ready) },
		OnDomReady: func(ctx context.Context) {
			wailsrt.EventsOn(ctx, "review-test", func(args ...interface{}) {
				msg := args[0].(string)
				if msg == "pending" {
					resume()
					return
				}
				result <- msg
			})
			go func() {
				defer wailsrt.Quit(ctx)
				wailsrt.WindowExecJS(ctx, reviewScenario)
				select {
				case msg := <-result:
					if msg != "done" {
						t.Error(msg)
					}
				case <-time.After(65 * time.Second):
					t.Error("Превышено время проверки окна")
				}
				close(finished)
			}()
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-finished:
	default:
		t.Fatal("Окно закрыто до завершения проверки")
	}
	if t.Failed() {
		return
	}
	if len(completed) != cap(completed) {
		t.Fatalf("Завершено ответов: %d из %d", len(completed), cap(completed))
	}
	if first := <-completed; first == "" || first != <-completed {
		t.Fatal("Сменилась беседа после автоподключения")
	}
	for path, want := range map[string]string{
		name: original,
		filepath.Join(desk, "Mini Site", "index.html"):            "<h1>mini</h1>\n",
		filepath.Join(desk, "Mini Site", "next.txt"):              "ok\n",
		filepath.Join(p.DefaultProject, "root.txt"):               "ok\n",
		filepath.Join(p.DefaultProject, "Second", "launched.txt"): "ok\n",
		filepath.Join(repo, "Child", "index.html"):                "child\n",
	} {
		data, err := os.ReadFile(path)
		if err != nil || strings.ReplaceAll(string(data), "\r\n", "\n") != want {
			t.Errorf("%s: %v %q", path, err, data)
		}
	}
}
