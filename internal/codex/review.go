package codex

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"
)

const maxReview = 4 << 20

var errReview = errors.New("Не удалось прочитать изменения. Проверьте, что Git установлен и в выбранной папке есть репозиторий.")
var errNoRepository = errors.New("Не найден рабочий каталог Git.")
var errLargeReview = errors.New("Слишком много изменений для просмотра. Выберите меньшую папку проекта.")
var errStale = errors.New("Изменения устарели или недоступны для отката. Обновите список.")

type ReviewFile struct {
	Local   bool   `json:"local,omitempty"`
	Path    string `json:"path"`
	Patch   string `json:"patch"`
	Version string `json:"version"`
	Note    string `json:"note"`
}

func newFilePatch(data []byte) string {
	body := strings.TrimSuffix(string(data), "\n")
	return fmt.Sprintf("@@ -0,0 +1,%d @@\n+", strings.Count(body, "\n")+1) + strings.ReplaceAll(body, "\n", "\n+")
}

func gitReview(ctx context.Context, dir, input string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, "git", append([]string{"--no-pager", "--literal-pathspecs", "-c", "core.quotePath=false", "-c", "core.fsmonitor=false"}, args...)...)
	hideGit(cmd)
	cmd.Dir = dir
	cmd.Stdin = strings.NewReader(input)
	out, err := cmd.StdoutPipe()
	if err != nil || cmd.Start() != nil {
		return "", errReview
	}
	data, err := io.ReadAll(io.LimitReader(out, maxReview+1))
	out.Close()
	done := cmd.Wait()
	if len(data) > maxReview {
		return "", errLargeReview
	}
	if err != nil || done != nil {
		return "", errReview
	}
	return string(data), nil
}

func projectChanges(ctx context.Context, dir string) ([]ReviewFile, error) {
	files := []ReviewFile{}
	args := []string{"diff", "--raw", "-z", "--patch", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--relative", "--src-prefix=a/", "--dst-prefix=b/", "--unified=3"}
	raw, err := gitReview(ctx, dir, "", append(args, "HEAD", "--", ".")...)
	if errors.Is(err, errReview) {
		if ctx.Err() != nil {
			return nil, errReview
		}
		if _, gitErr := gitReview(ctx, dir, "", "rev-parse", "--is-inside-work-tree"); gitErr != nil && ctx.Err() == nil {
			return nil, errNoRepository
		}
		// В новом репозитории до первого коммита сравниваем с пустым деревом.
		if _, headErr := gitReview(ctx, dir, "", "rev-parse", "--verify", "HEAD"); headErr != nil {
			empty, hashErr := gitReview(ctx, dir, "", "hash-object", "-t", "tree", "--stdin")
			if hashErr != nil {
				return nil, hashErr
			}
			raw, err = gitReview(ctx, dir, "", append(args, strings.TrimSpace(empty), "--", ".")...)
		}
	}
	if err != nil {
		return nil, err
	}
	staged, err := gitReview(ctx, dir, "", "diff", "--cached", "--name-only", "--no-renames", "--relative", "-z", "--", ".")
	if err != nil {
		return nil, err
	}
	locked := map[string]bool{}
	for _, name := range strings.Split(staged, "\x00") {
		locked[name] = true
	}
	if raw != "" {
		meta, patches, ok := strings.Cut(raw, "\x00\x00")
		names := strings.Split(meta, "\x00")
		chunks := strings.Split(patches, "\ndiff --git ")
		if !ok || len(names) != 2*len(chunks) {
			return nil, errors.New("Не удалось разделить изменения по файлам. Проверьте конфликты Git.")
		}
		if len(chunks) > 1000 {
			return nil, errLargeReview
		}
		for i, patch := range chunks {
			name := names[2*i+1]
			if i > 0 {
				patch = "diff --git " + patch
			}
			if i+1 < len(chunks) {
				patch += "\n"
			}
			f := ReviewFile{Path: name, Patch: patch}
			switch {
			case !utf8.ValidString(patch) || !strings.Contains(patch, "\n@@ "):
				f.Note = "Двоичный файл или изменение свойств"
				f.Patch = ""
			case locked[name]:
				f.Note = "Есть изменения в индексе Git"
			case !strings.HasPrefix(names[2*i], ":100") || strings.Contains(patch, "\nold mode "):
				f.Note = "Изменены свойства файла"
			default:
				f.Version = fmt.Sprintf("%x", sha256.Sum256([]byte(dir+"\x00"+name+"\x00"+patch)))
			}
			files = append(files, f)
		}
	}
	paths, err := gitReview(ctx, dir, "", "ls-files", "--others", "--exclude-standard", "-z", "--", ".")
	if err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, errFolder
	}
	defer root.Close()
	total := len(raw)
	for _, path := range strings.Split(paths, "\x00") {
		if path == "" || locked[path] {
			continue
		}
		if len(files) >= 1000 {
			return nil, errLargeReview
		}
		if ctx.Err() != nil {
			return nil, errReview
		}
		f := ReviewFile{Path: path, Note: "Новый файл вне индекса Git"}
		info, err := root.Lstat(path)
		if err != nil || !info.Mode().IsRegular() || info.Size() > 256<<10 {
			f.Note = "Новый файл без предпросмотра"
		} else {
			file, err := root.Open(path)
			if err != nil {
				return nil, errReview
			}
			data, err := io.ReadAll(io.LimitReader(file, (256<<10)+1))
			file.Close()
			if err != nil || !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0 || len(data) > 256<<10 {
				f.Note = "Новый файл без предпросмотра"
			} else if len(data) > 0 {
				f.Patch = newFilePatch(data)
				total += len(f.Patch)
				if total > maxReview {
					return nil, errLargeReview
				}
			}
		}
		files = append(files, f)
	}
	return files, nil
}

// Чтение снимка не занимает очередь запросов и доступно во время ответа.
func (a *Accounts) ProjectChanges(owner string) ([]ReviewFile, error) {
	b, err := a.session(owner)
	if err != nil {
		return nil, err
	}
	b.mu.Lock()
	dir := b.reviewDir
	if b.cancel == nil && !b.hasProjectLocked() && b.client != nil && b.profile.ProjectMode {
		dir = b.profile.Project
	}
	b.mu.Unlock()
	if !validFolder(dir) {
		return nil, errFolder
	}
	ctx, cancel := context.WithTimeout(b.life, 10*time.Second)
	defer cancel()
	files, err := projectChanges(ctx, dir)
	if errors.Is(err, errNoRepository) {
		return localChanges(ctx, dir, nil)
	}
	return files, err
}

// Клиент передаёт только отпечаток и номер участка. Сам патч строится повторно из Git.
func (a *Accounts) UndoChange(owner, version string, hunk int, confirmed bool) error {
	if !confirmed || version == "" || hunk < -1 {
		return ErrRequest
	}
	b, err := a.session(owner)
	if err != nil {
		return err
	}
	ctx, err := b.enter()
	if err != nil {
		return err
	}
	defer b.release()
	if !b.profile.ProjectMode || b.client == nil || !validFolder(b.profile.Project) {
		return ErrRequest
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	return undoChange(ctx, b.profile.Project, version, hunk)
}
func undoChange(ctx context.Context, dir, version string, hunk int) error {
	files, err := projectChanges(ctx, dir)
	if err != nil {
		return err
	}
	for _, f := range files {
		if version == "" || f.Version != version {
			continue
		}
		patch := f.Patch
		if hunk >= 0 {
			parts := strings.Split(patch, "\n@@ ")
			if hunk >= len(parts)-1 {
				return errStale
			}
			patch = parts[0] + "\n@@ " + parts[hunk+1]
			if !strings.HasSuffix(patch, "\n") {
				patch += "\n"
			}
		}
		prefix, err := gitReview(ctx, dir, "", "rev-parse", "--show-prefix")
		if err != nil {
			return err
		}
		args := []string{"apply", "--reverse", "--whitespace=nowarn"}
		if prefix = strings.TrimSuffix(prefix, "\n"); prefix != "" {
			if !filepath.IsLocal(prefix) {
				return errStale
			}
			args = append(args, "--directory="+strings.TrimSuffix(prefix, "/"))
		}
		if _, err = gitReview(ctx, dir, patch, args...); err != nil {
			return errStale
		}
		return nil
	}
	return errStale
}
