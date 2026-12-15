package codex

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

type ProjectSelection struct {
	Task    string   `json:"task"`
	Options []string `json:"options"`
	Folder  string   `json:"folder"`
	Default bool     `json:"defaultFolder"`
	Pending bool     `json:"pending"`
	Error   string   `json:"error,omitempty"`
}

type discovery struct {
	task, base string
	parents    []string
	existed    map[string]bool
	hints      []string
	choices    map[string]os.FileInfo
	last       []string
}

func watchProjects(task, base string, parents ...string) *discovery {
	w := &discovery{task: task, base: base, existed: map[string]bool{}, choices: map[string]os.FileInfo{}}
	for _, parent := range append([]string{base}, parents...) {
		if !validFolder(parent) || slices.Contains(w.parents, parent) {
			continue
		}
		entries, err := os.ReadDir(parent)
		if err != nil {
			continue
		}
		w.parents = append(w.parents, parent)
		for _, entry := range entries {
			w.existed[filepath.Join(parent, entry.Name())] = true
		}
	}
	return w
}

func sourcePath(path string) bool {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".html", ".htm", ".css", ".scss", ".less", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".vue", ".svelte", ".astro", ".py", ".go", ".rs", ".php", ".java", ".kt", ".swift", ".cpp", ".c", ".h", ".cs", ".rb", ".dart", ".sql", ".xml", ".toml", ".json", ".md", ".yaml", ".yml", ".svg", ".txt", ".sh", ".ps1", ".mod":
		return true
	}
	return false
}

// Не следуем по ссылкам, не читаем скрытые файлы, зависимости и результаты сборки.
func walkSources(ctx context.Context, dir string, visit func(*os.Root, string) error) error {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return errFolder
	}
	defer root.Close()
	count := 0
	return fs.WalkDir(root.FS(), ".", func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return errFolder
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		count++
		if count > 5000 {
			return errLargeReview
		}
		if path == "." {
			return nil
		}
		if d.IsDir() {
			switch d.Name() {
			case "node_modules", "vendor", "target", "dist", "build", "out", "__pycache__":
				return fs.SkipDir
			}
			if strings.HasPrefix(d.Name(), ".") || strings.Count(path, "/") > 12 {
				return fs.SkipDir
			}
			return nil
		}
		if !strings.HasPrefix(d.Name(), ".") && d.Type().IsRegular() && sourcePath(path) {
			return visit(root, path)
		}
		return nil
	})
}

func containsSource(ctx context.Context, dir string) bool {
	found := false
	_ = walkSources(ctx, dir, func(_ *os.Root, path string) error {
		switch strings.ToLower(filepath.Ext(path)) {
		case ".txt", ".md", ".svg", ".yaml", ".yml":
			return nil
		case ".json":
			if filepath.Base(path) != "package.json" {
				return nil
			}
		}
		found = true
		return fs.SkipAll
	})
	return found
}

func localChanges(ctx context.Context, dir string) ([]ReviewFile, error) {
	files := []ReviewFile{}
	total := 0
	err := walkSources(ctx, dir, func(root *os.Root, path string) error {
		if len(files) >= 500 {
			return errLargeReview
		}
		f := ReviewFile{Path: path, Note: "Снимок папки без Git", Local: true}
		file, err := root.Open(path)
		if err != nil {
			return errFolder
		}
		data, err := io.ReadAll(io.LimitReader(file, 256<<10+1))
		file.Close()
		if err != nil {
			return errFolder
		}
		if len(data) > 256<<10 || !utf8.Valid(data) || slices.Contains(data, byte(0)) {
			f.Note = "Нет предпросмотра"
		} else if len(data) > 0 {
			f.Patch = newFilePatch(data)
			total += len(f.Patch)
			if total > maxReview {
				return errLargeReview
			}
		}
		files = append(files, f)
		return nil
	})
	return files, err
}

func (w *discovery) observe(item Item) {
	if item.Type != "commandExecution" && item.Type != "fileChange" {
		return
	}
	const limit = 64 << 10
	var text strings.Builder
	add := func(s string) {
		text.WriteString(s[:min(len(s), limit-text.Len())])
		if text.Len() < limit {
			text.WriteByte('\n')
		}
	}
	add(item.Command)
	add(item.Cwd)
	for _, c := range item.Changes {
		if text.Len() == limit {
			break
		}
		add(c.Path)
	}
	hint := strings.ToLower(strings.ReplaceAll(text.String(), "\\", "/"))
	if len(w.hints) > 0 && w.hints[len(w.hints)-1] == hint {
		return
	}
	w.hints = append(w.hints, hint)
	if len(w.hints) > 32 {
		w.hints = slices.Delete(w.hints, 0, 1)
	}
}

func (w *discovery) mentioned(name string) bool {
	name = strings.ToLower(name)
	for _, hint := range w.hints {
		for part := range strings.FieldsFuncSeq(hint, func(r rune) bool {
			return !unicode.IsLetter(r) && !unicode.IsNumber(r) && !strings.ContainsRune("._-", r)
		}) {
			if part == name {
				return true
			}
		}
		if strings.Contains(hint, "/"+name+"/") {
			return true
		}
		for _, quote := range []string{"'", "\""} {
			if strings.Contains(hint, quote+name+quote) || strings.Contains(hint, "/"+name+quote) {
				return true
			}
		}
	}
	return false
}

func sameDirectory(path string, info os.FileInfo) bool {
	now, err := os.Lstat(path)
	return err == nil && info != nil && now.IsDir() && now.Mode()&os.ModeSymlink == 0 && os.SameFile(info, now)
}

func (w *discovery) scan(ctx context.Context) []string {
	if len(w.hints) == 0 {
		return nil
	}
	var result []string
	for _, p := range w.parents {
		entries, _ := os.ReadDir(p)
		for _, e := range entries {
			if ctx.Err() != nil {
				return nil
			}
			path := filepath.Join(p, e.Name())
			if w.existed[path] || !e.IsDir() || strings.HasPrefix(e.Name(), ".") || e.Name() == "node_modules" || !w.mentioned(e.Name()) {
				continue
			}
			// Привязываем выбор к первой найденной папке, даже если путь использовали повторно.
			info := w.choices[path]
			if info == nil {
				info, _ = e.Info()
			}
			if !sameDirectory(path, info) || !containsSource(ctx, path) {
				continue
			}
			w.choices[path] = info
			result = append(result, path)
		}
	}
	return result
}

func (w *discovery) refresh(ctx context.Context, b *Bridge, emit func(Update)) {
	opts := w.scan(ctx)
	if slices.Equal(opts, w.last) {
		return
	}
	w.last = opts
	sel := w.selection()
	sel.Pending = true
	b.mu.Lock()
	b.reviewDir = sel.Folder
	b.mu.Unlock()
	sel.send(emit)
}
func (w *discovery) selection() ProjectSelection {
	sel := ProjectSelection{Task: w.task, Options: w.last, Folder: w.base, Default: true}
	if len(w.last) == 1 {
		sel.Folder = w.last[0]
		sel.Default = false
	}
	return sel
}
func (s ProjectSelection) send(emit func(Update)) {
	data, _ := json.Marshal(s)
	emit(Update{"project", string(data)})
}

func (b *Bridge) attachProject(w *discovery, path string) (ProjectSelection, error) {
	if path == "" {
		path = w.base
	}
	if path != w.base && (!slices.Contains(w.last, path) || !sameDirectory(path, w.choices[path])) {
		return ProjectSelection{}, errFolder
	}
	p := b.profile
	if p.Project != path {
		p.Project = path
		if err := b.persist(p); err != nil {
			return ProjectSelection{}, errSave
		}
		b.historyMu.Lock()
		b.profile.Project = path
		b.listed = nil
		b.historyMu.Unlock()
		b.mu.Lock()
		b.screenshotDir = path
		b.reviewDir = path
		b.mu.Unlock()
		b.skills = nil
	}
	sel := w.selection()
	sel.Default = path == w.base
	sel.Folder = path
	return sel, nil
}

func (a *Accounts) SelectDetectedProject(owner, task, path string) (ProjectSelection, error) {
	b, err := a.session(owner)
	if err != nil {
		return ProjectSelection{}, err
	}
	_, err = b.enter("")
	if err != nil {
		return ProjectSelection{}, err
	}
	defer b.release()
	w := b.detected
	if w == nil || w.task != task || !b.profile.ProjectMode || b.client == nil {
		return ProjectSelection{}, errors.New("Выберите папку проекта вручную.")
	}
	sel, err := b.attachProject(w, path)
	if err == nil && path == "" {
		b.detected = nil
		sel.Options = nil
	}
	return sel, err
}
