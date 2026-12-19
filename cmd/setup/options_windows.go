package main

import (
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"unicode/utf16"

	"github.com/google/uuid"
	"github.com/wailsapp/wails/v2/pkg/runtime"
	"golang.org/x/sys/windows/registry"
)

type Target struct {
	Path       string `json:"path"`
	Registered bool   `json:"registered"`
	Desktop    bool   `json:"desktop"`
	Language   string `json:"language"`
}

type Selection struct {
	Path     string `json:"path"`
	AllUsers bool   `json:"allUsers"`
	Desktop  bool   `json:"desktop"`
	Language string `json:"language"`
	ticket   string
}

func installedTarget(all bool, key, fallback string) Target {
	t := Target{Path: fallback, Language: "ru"}
	root := registry.CURRENT_USER
	if all {
		root = registry.LOCAL_MACHINE
	}
	k, err := registry.OpenKey(root, key, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return t
	}
	defer k.Close()
	if dir, _, err := k.GetStringValue("InstallLocation"); err == nil && dir != "" {
		t.Path, t.Registered = dir, true
		desktop, _, _ := k.GetIntegerValue("DesktopShortcut")
		t.Desktop = desktop == 1
		if lang, _, _ := k.GetIntegerValue("InstallerLanguage"); lang == 1033 {
			t.Language = "en"
		}
	}
	return t
}

// Повышенный процесс сообщает о ходе работы через HKLM. Он не пишет
// в каталог временных файлов, указанный процессом с обычными правами.
func machineProgress(key, ticket string) int {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, key, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return 0
	}
	defer k.Close()
	status, _, _ := k.GetStringValue("SetupProgress")
	id, step, _ := strings.Cut(status, ":")
	if id != ticket || id == "" {
		return 0
	}
	n, _ := strconv.Atoi(step)
	if n > 0 && n < 100 {
		return n
	}
	return 0
}

func (s *Setup) Browse(path, lang string) (string, error) {
	if s.initial.Portable || s.active.Load() {
		return "", nil
	}
	title := "Выберите папку установки"
	if lang == "en" {
		title = "Choose installation folder"
	}
	dir := ""
	if p, err := localFolder(path); err == nil {
		for ; ; p = filepath.Dir(p) {
			if info, err := os.Stat(p); err == nil && info.IsDir() {
				dir = p
				break
			}
			if filepath.Dir(p) == p {
				break
			}
		}
	}
	pick, err := runtime.OpenDirectoryDialog(s.ctx, runtime.OpenDialogOptions{Title: title, DefaultDirectory: dir, CanCreateDirectories: true})
	if err != nil || pick == "" {
		return "", err
	}
	// При выборе родительской папки показываем итоговый путь до установки.
	if !strings.EqualFold(filepath.Base(pick), "Nexora Assistant Desktop") && (filepath.Dir(pick) == pick || !emptyFolder(pick)) {
		pick = filepath.Join(pick, "Nexora Assistant Desktop")
	}
	return pick, nil
}

func emptyFolder(path string) bool {
	dir, err := os.Open(path)
	if err != nil {
		return os.IsNotExist(err)
	}
	defer dir.Close()
	names, err := dir.Readdirnames(1)
	return len(names) == 0 && errors.Is(err, io.EOF)
}

func localFolder(input string) (string, error) {
	path := filepath.Clean(strings.TrimSpace(input))
	// Учитываем вложенные библиотеки Codex и ограничение длины пути NSIS.
	if !filepath.IsAbs(path) || len(filepath.VolumeName(path)) != 2 || len(path) <= 3 ||
		len(utf16.Encode([]rune(path))) > 200 || !filepath.IsLocal(path[3:]) ||
		strings.ContainsAny(path[3:], `<>:"|?*`) || strings.IndexFunc(path, func(r rune) bool { return r < 32 }) >= 0 {
		return "", errors.New("path")
	}
	for _, part := range strings.Split(path[3:], `\`) {
		if strings.HasSuffix(part, ".") || strings.HasSuffix(part, " ") {
			return "", errors.New("path")
		}
	}
	return path, nil
}

func (s *Setup) configure(c *Selection) error {
	path, err := localFolder(c.Path)
	if err != nil {
		return err
	}
	t, other := s.initial.Current, s.initial.Common
	if c.AllUsers {
		t, other = other, t
	}
	if t.Registered && !strings.EqualFold(t.Path, path) {
		return errors.New("registered")
	}
	if (other.Registered && strings.EqualFold(other.Path, path)) || (!t.Registered && !emptyFolder(path)) {
		return errors.New("occupied")
	}
	lang := 1049
	if c.Language == "en" {
		lang = 1033
	} else if c.Language != "ru" {
		return errors.New("language")
	}
	c.Path, c.ticket = path, uuid.NewString()
	flag := func(v bool) int {
		if v {
			return 1
		}
		return 0
	}
	// ReadINIStr распознаёт UTF-16LE с BOM. Сигнал begin создаётся после записи.
	ini := fmt.Sprintf("\ufeff[Setup]\r\nPath=%s\r\nAllUsers=%d\r\nDesktop=%d\r\nLanguage=%d\r\nTicket=%s\r\n",
		path, flag(c.AllUsers), flag(c.Desktop), lang, c.ticket)
	data, err := binary.Append(nil, binary.LittleEndian, utf16.Encode([]rune(ini)))
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(s.dir, "options.ini"), data, 0600)
}

func (s *Setup) Start(c Selection) error {
	if !s.active.CompareAndSwap(false, true) {
		return errors.New("busy")
	}
	if !s.initial.Portable {
		if err := s.configure(&c); err != nil {
			s.active.Store(false)
			return err
		}
		s.install.Store(&c)
	}
	if err := s.signal("begin"); err != nil {
		s.install.Store(nil)
		s.active.Store(false)
		return err
	}
	return nil
}
