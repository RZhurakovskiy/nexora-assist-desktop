// Окно запускается из временного каталога NSIS. Установкой файлов управляет NSIS.
package main

import (
	"context"
	"embed"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/runtime"
	"golang.org/x/sys/windows"
)

//go:embed index.html
var assets embed.FS

type Setup struct {
	ctx      context.Context
	dir, key string
	initial  State
	active   atomic.Bool
	install  atomic.Pointer[Selection]
}
type State struct {
	Portable bool   `json:"portable"`
	Path     string `json:"path"`
	Percent  int    `json:"percent"`
	Current  Target `json:"current"`
	Common   Target `json:"common"`
}

func (s *Setup) signal(name string) error { return os.WriteFile(filepath.Join(s.dir, name), nil, 0600) }
func (s *Setup) State() State {
	data, _ := os.ReadFile(filepath.Join(s.dir, "step"))
	n, _ := strconv.Atoi(strings.TrimSpace(string(data)))
	v := s.initial
	if choice := s.install.Load(); choice != nil {
		v.Path = choice.Path
		if choice.AllUsers && n == 0 {
			n = machineProgress(s.key, choice.ticket)
		}
	}
	if n < 0 || n == 100 {
		s.active.Store(false)
	}
	v.Percent = n
	return v
}
func (s *Setup) Finish(launch bool) error {
	if s.active.Load() {
		return nil
	}
	if launch && s.State().Percent == 100 {
		return s.signal("launch")
	}
	return nil
}
func main() {
	if len(os.Args) != 6 {
		return
	}
	exe, err := os.Executable()
	if err != nil {
		return
	}
	dir := filepath.Dir(exe)
	s := &Setup{dir: dir, key: os.Args[5]}
	s.initial = State{Portable: os.Args[1] == "Portable", Path: os.Args[2]}
	height := 454
	if !s.initial.Portable {
		height = 534
		s.initial.Current = installedTarget(false, s.key, os.Args[2])
		s.initial.Common = installedTarget(true, s.key, os.Args[4])
	}
	defer s.signal("closed")
	pid, _ := strconv.Atoi(os.Args[3])
	parent, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		return
	}
	defer windows.CloseHandle(parent)
	err = wails.Run(&options.App{Title: "Nexora Assistant Desktop · " + os.Args[1], Width: 560, Height: height, MinWidth: 400, MinHeight: 320, Frameless: true,
		BackgroundColour: options.NewRGB(22, 21, 29), AssetServer: &assetserver.Options{Assets: assets}, Bind: []interface{}{s},
		OnStartup: func(ctx context.Context) {
			s.ctx = ctx
			go func() {
				for {
					if _, e := os.Stat(filepath.Join(s.dir, "alive")); os.IsNotExist(e) {
						_ = s.signal("alive")
					}
					if status, _ := windows.WaitForSingleObject(parent, 1000); status == windows.WAIT_OBJECT_0 {
						s.active.Store(false)
						runtime.Quit(ctx)
						return
					}
					select {
					case <-ctx.Done():
						return
					case <-time.After(time.Second):
					}
				}
			}()
		},
		OnBeforeClose: func(context.Context) bool { return s.active.Load() },
	})
	if err != nil {
		_ = s.signal("error")
	}
}
