// Package profiles работает с индексом Rust-клиента без чтения авторизации и сообщений.
package profiles

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
)

const Personal = "00000000-0000-0000-0000-000000000000"

func DefaultRoot() (string, error) {
	return resolveRoot(runtime.GOOS, os.Getenv, production)
}

func resolveRoot(platform string, env func(string) string, release bool) (string, error) {
	var base, name string
	if platform == "windows" {
		base, name = env("LOCALAPPDATA"), "nexora-code"
	} else {
		base, name = env("XDG_DATA_HOME"), "nexora-assist"
		if !filepath.IsAbs(base) && filepath.IsAbs(env("HOME")) {
			base = filepath.Join(env("HOME"), ".local", "share")
		}
	}
	if !filepath.IsAbs(base) {
		return "", errors.New("недоступен каталог данных")
	}
	if !release {
		name = "nexora-assist-desktop-test"
	}
	return filepath.Join(base, name), nil
}

type Paths struct {
	Home, Project, Conversations, Browser, DotsBrowser string
}

func (p Paths) Dot(id string) string { return filepath.Join(p.Conversations, "dots", id) }

// Путь внешнего проекта не проверяется синхронно при запуске.
func paths(root, id, project string) Paths {
	if project == "" {
		project = filepath.Join(root, "projects", id)
	}
	return Paths{filepath.Join(root, "profiles", id), project, filepath.Join(root, "conversations", id), filepath.Join(root, "browser-data", id), filepath.Join(root, "browser-data", "dots-"+id)}
}
