package main

import (
	"context"
	"embed"
	"errors"
	"log"
	"os"
	"path/filepath"
	"sync"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/browser"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/claude"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/codex"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/locales"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/profiles"
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/updates"
	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/linux"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

//go:embed all:frontend/dist
var assets embed.FS

//go:embed build/appicon.png
var appIcon []byte

func main() {
	run(&browser.Service{}, nil)
}

func startupMessage(err error) string {
	switch {
	case errors.Is(err, profiles.ErrBusy):
		return "Не удалось получить доступ к профилям. Если другая версия Nexora уже открыта, закройте её и повторите запуск. Если других окон нет, проверьте права на запись в папку данных."
	case errors.Is(err, profiles.ErrIndex):
		return "Не удалось прочитать список профилей. Проверьте доступ к файлу profiles.json и его содержимое."
	default:
		return "Не удалось открыть папку данных Nexora. Проверьте права на чтение и запись."
	}
}

func run(panel *browser.Service, readyDOM func(context.Context)) {
	files := &ChatFiles{}
	startup := profiles.NewStartup()
	release, startupErr := profiles.Start(startup)
	var runtimeCtx context.Context
	ready := make(chan struct{})
	emit := func(event app.Event) {
		<-ready
		runtime.EventsEmit(runtimeCtx, "chat:stream", event)
		if event.ProfileID != "" && startup.NotificationsEnabled() {
			if notice, ok := notification(event, startup.ProfileName); ok {
				_ = runtime.SendNotification(runtimeCtx, notice)
			}
		}
	}
	provider, closeClaude := claude.New(emit)
	claude.WithFolderPicker(provider, func() (string, error) {
		<-ready
		return runtime.OpenDirectoryDialog(runtimeCtx, runtime.OpenDialogOptions{Title: locales.Text("Выберите папку проекта")})
	})
	bridge, closeBridge := codex.NewAccounts(startup, func(url string) error {
		<-ready
		runtime.BrowserOpenURL(runtimeCtx, url)
		return nil
	}, emit, func(action string) (string, error) {
		<-ready
		if action == "document" {
			return runtime.OpenFileDialog(runtimeCtx, runtime.OpenDialogOptions{
				Title:   locales.Text("Открыть текстовый файл"),
				Filters: []runtime.FileFilter{{DisplayName: locales.Text("Markdown и текст"), Pattern: "*.md;*.markdown;*.txt"}},
			})
		}
		title := locales.Text("Выберите папку проекта")
		if action == "install" {
			title = locales.Text("Выберите папку проверенного навыка с SKILL.md")
		}
		return runtime.OpenDirectoryDialog(runtimeCtx, runtime.OpenDialogOptions{Title: title})
	})
	root, _ := profiles.DefaultRoot()
	exe, _ := os.Executable()
	updater := updates.New(filepath.Join(root, "updates-v1"), filepath.Join(filepath.Dir(exe), "engine"),
		func(ctx context.Context, dir string, save func() error) (bool, error) {
			return codex.SwitchEngine(ctx, bridge, dir, save)
		},
		func(url string) { <-ready; runtime.BrowserOpenURL(runtimeCtx, url) })
	updates.SetAppHandler(updater, func() { <-ready; runtime.Quit(runtimeCtx) })
	if startupErr == nil {
		codex.ConfigureEngine(bridge, updates.Initial(updater))
		codex.PrepareActive(bridge)
		updates.Start(updater)
	}
	closeData := sync.OnceFunc(func() {
		updates.Close(updater)
		closeClaude()
		closeBridge()
		if release != nil {
			release()
		}
	})
	err := wails.Run(&options.App{
		Linux: &linux.Options{Icon: appIcon},
		OnDomReady: func(ctx context.Context) {
			<-ready
			if startupErr != nil {
				runtime.MessageDialog(ctx, runtime.MessageDialogOptions{
					Type: runtime.ErrorDialog, Title: "Nexora Assistant",
					Message: locales.Text(startupMessage(startupErr)),
				})
				runtime.Quit(ctx)
				return
			}
			_ = runtime.InitializeNotifications(ctx)
			if readyDOM != nil {
				readyDOM(ctx)
			}
		},
		OnStartup: func(ctx context.Context) {
			runtimeCtx = ctx
			files.ctx = ctx
			close(ready)
		},
		OnBeforeClose: func(ctx context.Context) bool {
			busy := bridge.HasActiveTask() || provider.HasActiveTask()
			if updates.BlockClose(updater, busy) {
				return true
			}
			return preventClose(busy, func() (string, error) {
				return runtime.MessageDialog(ctx, runtime.MessageDialogOptions{Type: runtime.QuestionDialog, Title: "Nexora Assistant", Message: locales.Text("Запущенная задача прервётся. Закрыть Nexora Assistant?"), DefaultButton: "No", CancelButton: "No"})
			})
		},
		OnShutdown: func(context.Context) {
			<-ready
			closeData()
			runtime.CleanupNotifications(runtimeCtx)
		},
		Frameless: true,
		Title:     "Nexora Assistant Desktop", Width: 1120, Height: 760,
		MinWidth: 840, MinHeight: 540,
		BackgroundColour: options.NewRGB(22, 22, 25),
		AssetServer:      &assetserver.Options{Assets: assets},
		Bind:             []interface{}{panel, startup, bridge, files, provider, updater},
	})
	closeData()
	if err == nil {
		err = updates.StartInstaller(updater)
	}
	if err != nil {
		log.Fatal(err)
	}
}

func notification(event app.Event, name func(string) string) (runtime.NotificationOptions, bool) {
	var body string
	switch event.Kind {
	case "completed":
		body = "Ответ готов"
	case "failed":
		body = "Задача завершилась с ошибкой"
	case "approval":
		if event.Text != "" {
			body = "Требуется разрешение"
		}
	}
	if body == "" || event.ProfileID == "" {
		return runtime.NotificationOptions{}, false
	}
	return runtime.NotificationOptions{ID: event.ProfileID + "-" + event.TaskID, Title: "Nexora Assistant", Body: locales.Text(body) + " · " + name(event.ProfileID)}, true
}

func preventClose(active bool, ask func() (string, error)) bool {
	if !active {
		return false
	}
	answer, err := ask()
	return err != nil || answer != "Yes"
}
