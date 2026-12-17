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
	Task      string   `json:"task"`
	Options   []string `json:"options"`
	Folder    string   `json:"folder"`
	Default   bool     `json:"defaultFolder"`
	InProfile bool     `json:"inProfile,omitempty"`
	Pending   bool     `json:"pending"`
	Error     string   `json:"error,omitempty"`
}

type discovery struct {
	task, base   string
	parents      []string
	existed      map[string]bool
	hints        []string
	choices      map[string]os.FileInfo
	last         []string
	profileFiles map[string]bool
}

func watchProjects(task, base string, parents ...string) *discovery {
	w := &discovery{task: task, base: base, existed: map[string]bool{}, choices: map[string]os.FileInfo{}}
	for _, parent := range append([]string{base}, parents...) {
		if !validFolder(parent) || slices.Contains(w.parents, parent) {
			continue
		}
		if parent == base {
			w.choices[base], _ = os.Lstat(base)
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
	case ".css", ".scss", ".less", ".xml", ".toml", ".json", ".md", ".yaml", ".yml", ".svg", ".txt", ".mod":
		return true
	}
	return codeFile(path)
}

func ignoredDir(name string) bool {
	if strings.HasPrefix(name, ".") {
		return true
	}
	switch strings.ToLower(name) {
	case "node_modules", "vendor", "target", "dist", "build", "out", "__pycache__":
		return true
	}
	return false
}

// Не следуем по ссылкам, не читаем скрытые файлы, зависимости и результаты сборки.
func walkSources(ctx context.Context, dir string, include map[string]bool, visit func(*os.Root, string) error) error {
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
		if include != nil && !strings.Contains(path, "/") && !include[path] {
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			if ignoredDir(d.Name()) || strings.Count(path, "/") > 12 {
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

func projectManifest(name string) bool {
	switch strings.ToLower(name) {
	case "package.json", "go.mod", "cargo.toml", "pyproject.toml", "composer.json", "pom.xml":
		return true
	}
	return false
}

func moduleDir(name string) bool {
	switch strings.ToLower(name) {
	case "pages", "src", "components", "app", "lib", "hooks", "utils", "styles", "assets", "public", "static", "routes", "tests", "cmd", "internal":
		return true
	}
	return false
}

func codeFile(path string) bool {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".html", ".htm", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".vue", ".svelte", ".astro", ".py", ".go", ".rs", ".php", ".java", ".kt", ".swift", ".cpp", ".c", ".h", ".cs", ".rb", ".dart", ".sql", ".sh", ".ps1":
		return true
	}
	return false
}

// Одних зависимостей, настроек сборки и деклараций типов недостаточно.
func projectCode(path string) bool {
	name := strings.ToLower(filepath.Base(path))
	return codeFile(name) && !strings.Contains(name, ".config.") && !strings.HasSuffix(name, ".d.ts")
}

func containsSource(ctx context.Context, dir string) bool {
	found := false
	_ = walkSources(ctx, dir, nil, func(_ *os.Root, path string) error {
		if projectCode(path) {
			found = true
			return fs.SkipAll
		}
		return nil
	})
	return found
}

// Внутренняя папка становится самостоятельным проектом только при наличии
// собственного корня. Вложенные манифесты не учитываем.
func independentProject(dir string, parentProject bool) bool {
	module := moduleDir(filepath.Base(dir))
	if !parentProject && !module {
		return true
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return false
	}
	for _, entry := range entries {
		if !entry.Type().IsRegular() {
			continue
		}
		name := strings.ToLower(entry.Name())
		if projectManifest(name) || (!module && (name == "index.html" || name == "index.htm")) {
			return true
		}
	}
	return false
}

func localChanges(ctx context.Context, dir string, include map[string]bool) ([]ReviewFile, error) {
	files := []ReviewFile{}
	total := 0
	err := walkSources(ctx, dir, include, func(root *os.Root, path string) error {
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
		if p == w.base && !sameDirectory(p, w.choices[p]) {
			continue
		}
		entries, _ := os.ReadDir(p)
		// В папке профиля код может появиться прямо в корне, без отдельной папки.
		var hasManifest, newManifest, newCode bool
		if p == w.base {
			w.profileFiles = make(map[string]bool)
			for _, entry := range entries {
				if ctx.Err() != nil {
					return nil
				}
				name := entry.Name()
				if !entry.Type().IsRegular() || strings.HasPrefix(name, ".") {
					continue
				}
				marker := projectManifest(name)
				hasManifest = hasManifest || marker
				if w.existed[filepath.Join(p, name)] || !sourcePath(name) || (!marker && !w.mentioned(name)) {
					continue
				}
				w.profileFiles[name] = true
				newManifest = newManifest || marker
				newCode = newCode || projectCode(name)
			}
		}
		for _, e := range entries {
			if ctx.Err() != nil {
				return nil
			}
			path := filepath.Join(p, e.Name())
			if w.existed[path] || !e.IsDir() || ignoredDir(e.Name()) || !w.mentioned(e.Name()) {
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
			if p == w.base && !independentProject(path, hasManifest) {
				if hasManifest {
					newCode = true
					w.profileFiles[e.Name()] = true
				}
				continue
			}
			w.choices[path] = info
			result = append(result, path)
		}
		if newManifest && newCode {
			result = append(result, w.base)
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
		sel.Default = sel.Folder == w.base
		sel.InProfile = sel.Default
	}
	return sel
}
func (s ProjectSelection) send(emit func(Update)) {
	data, _ := json.Marshal(s)
	emit(Update{"project", string(data)})
}

func (b *Bridge) attachProject(w *discovery, path string) (ProjectSelection, error) {
	inProfile := path == w.base
	if path == "" {
		path = w.base
	} else if !slices.Contains(w.last, path) {
		return ProjectSelection{}, errFolder
	}
	if !sameDirectory(path, w.choices[path]) {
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
		if b.profile.ProjectMode {
			b.screenshotDir = path
		}
		b.reviewDir = path
		b.mu.Unlock()
		b.skills = nil
	}
	sel := w.selection()
	sel.Default = path == w.base
	sel.InProfile = inProfile
	sel.Folder = path
	return sel, nil
}

func (a *Accounts) SelectDetectedProject(owner, task, path string) (ProjectSelection, error) {
	b, err := a.session(owner)
	if err != nil {
		return ProjectSelection{}, err
	}
	_, err = b.enter()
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
