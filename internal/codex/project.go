package codex

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/profiles"
)

var errFolder = errors.New("Выберите доступную папку проекта.")
var errSkill = errors.New("Проверьте папку навыка и SKILL.md. Существующий навык не заменяется.")

type ProjectInfo struct {
	DefaultFolder bool     `json:"defaultFolder"`
	Folder        string   `json:"folder"`
	Skills        []string `json:"skills"`
	Changed       bool     `json:"changed"`
}

// Создаём только каталог Nexora. Исчезнувшая внешняя папка может быть на отключённом диске.
func ensureProject(p profiles.ChatProfile) error {
	if p.Project != "" && p.Project == p.DefaultProject && os.MkdirAll(p.Project, 0700) != nil {
		return errors.New("Не удалось создать рабочую папку профиля. Проверьте права на запись.")
	}
	return nil
}
func (s *State) projectFolder(p profiles.ChatProfile) error {
	if !p.ProjectMode {
		return nil
	}
	s.Folder = p.Project
	s.DefaultFolder = p.Project == p.DefaultProject
	return ensureProject(p)
}
func validFolder(dir string) bool {
	if !filepath.IsAbs(dir) || filepath.Dir(dir) == dir {
		return false
	}
	stat, err := os.Stat(dir)
	return err == nil && stat.IsDir()
}
func installSkill(home, src string) error {
	if !validFolder(src) {
		return errSkill
	}
	folder := filepath.Join(home, "skills")
	if err := os.MkdirAll(folder, 0700); err != nil {
		return errSkill
	}
	dest := filepath.Join(folder, filepath.Base(src))
	if _, err := os.Lstat(dest); !os.IsNotExist(err) {
		return errSkill
	}
	root, err := os.OpenRoot(src)
	if err != nil {
		return errSkill
	}
	defer root.Close()
	if info, err := root.Lstat("SKILL.md"); err != nil || !info.Mode().IsRegular() {
		return errSkill
	}
	var size int64
	count := 0
	if err = fs.WalkDir(root.FS(), ".", func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.Type()&os.ModeSymlink != 0 {
			return errSkill
		}
		if d.IsDir() {
			return nil
		}
		info, err := d.Info()
		if err != nil || !info.Mode().IsRegular() {
			return errSkill
		}
		size += info.Size()
		count++
		if size > 32<<20 || count > 1000 {
			return errSkill
		}
		return nil
	}); err != nil {
		return errSkill
	}
	tmp, err := os.MkdirTemp(folder, ".install-")
	if err != nil {
		return errSkill
	}
	defer os.RemoveAll(tmp)
	if rel, err := filepath.Rel(src, tmp); err == nil && filepath.IsLocal(rel) {
		return errSkill
	}
	if err = os.CopyFS(tmp, root.FS()); err != nil {
		return errSkill
	}
	if err = os.Rename(tmp, dest); err != nil {
		return errSkill
	}
	return nil
}
func (a *Accounts) Project(owner, action string) (ProjectInfo, error) {
	var info ProjectInfo
	b, err := a.session(owner)
	if err != nil {
		return info, err
	}
	ctx, err := b.control(true)
	if err != nil {
		return info, err
	}
	defer b.release()
	b.mu.Lock()
	busy := b.hasProjectLocked()
	b.mu.Unlock()
	if busy && action != "list" {
		return info, errBusy
	}
	if !b.profile.ProjectMode || b.client == nil {
		return info, ErrRequest
	}
	if _, err = b.authorize(ctx, b.client, b.identity()); err != nil {
		return info, err
	}
	switch action {
	case "choose", "install":
		if a.pick == nil {
			return info, errFolder
		}
		dir, err := a.pick(action)
		if err != nil {
			return info, errFolder
		}
		if dir != "" {
			dir, err = filepath.EvalSymlinks(dir)
			if err != nil || !validFolder(dir) {
				return info, errFolder
			}
			if action == "install" {
				if err = installSkill(b.profile.Home, dir); err != nil {
					return info, err
				}
			} else if dir != b.profile.Project {
				p := b.profile
				p.Project = dir
				p.Last = ""
				if err = b.persist(p); err != nil {
					return info, errSave
				}
				b.historyMu.Lock()
				b.profile.Project = dir
				b.profile.Last = ""
				b.threads = map[int]string{}
				b.listed = nil
				b.historyMu.Unlock()
				b.mu.Lock()
				b.screenshotDir = dir
				b.mu.Unlock()
				b.skills = nil
				b.detected = nil
				info.Changed = true
			}
		}
	case "list":
	default:
		return info, ErrRequest
	}
	if err = ensureProject(b.profile); err != nil {
		return info, err
	}
	info.DefaultFolder = b.profile.Project == b.profile.DefaultProject
	info.Folder = b.profile.Project
	info.Skills = []string{}
	if !validFolder(info.Folder) {
		return info, errFolder
	}
	var listing struct {
		Data []struct {
			Cwd    string
			Skills []struct {
				Name, Path string
				Enabled    bool
			}
		}
	}
	if err = b.client.call(ctx, "skills/list", params{"cwds": []string{info.Folder}, "forceReload": true}, &listing); err != nil {
		if info.Changed {
			return info, nil
		}
		return info, err
	}
	b.skills = map[string]string{}
	for _, group := range listing.Data {
		if !strings.EqualFold(filepath.Clean(group.Cwd), filepath.Clean(info.Folder)) {
			continue
		}
		for _, s := range group.Skills {
			if s.Enabled && s.Name != "" && filepath.IsAbs(s.Path) && b.skills[s.Name] == "" {
				b.skills[s.Name] = s.Path
				info.Skills = append(info.Skills, s.Name)
			}
		}
	}
	sort.Strings(info.Skills)
	return info, nil
}
