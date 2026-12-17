package codex

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/google/uuid"
)

const maxDocumentBytes = 1 << 20

var (
	errDocument     = errors.New("Файл недоступен или заменён. Выберите его заново.")
	errDocumentType = errors.New("Выберите файл Markdown или TXT в кодировке UTF-8.")
	errDocumentSize = errors.New("Для просмотра в Nexora выберите файл до 1 МБ.")
	errEditor       = errors.New("Не удалось открыть окно выбора приложения.")
)

// Клиент может предъявить только ID файла, выданный в этом профиле.
type Document struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Path string `json:"path"`
}
type documentFile struct {
	Document
	info os.FileInfo
}

func textName(name string) bool {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".md", ".markdown", ".txt":
		return true
	}
	return false
}

func (b *Bridge) rememberDocument(path string, info os.FileInfo) Document {
	b.mu.Lock()
	defer b.mu.Unlock()
	for _, f := range b.documents {
		if f.Path == path && os.SameFile(info, f.info) {
			return f.Document
		}
	}
	doc := Document{ID: uuid.NewString(), Name: filepath.Base(path), Path: path}
	// Храним только ссылки на последние документы, без содержимого и открытых дескрипторов.
	if len(b.documents) >= 128 {
		copy(b.documents, b.documents[1:])
		b.documents = b.documents[:127]
	}
	b.documents = append(b.documents, documentFile{doc, info})
	return doc
}
func (a *Accounts) PickDocument(owner string) (*Document, error) {
	b, err := a.session(owner)
	if err != nil || a.pick == nil {
		return nil, errDocument
	}
	path, err := a.pick("document")
	if err != nil {
		return nil, errDocument
	}
	if path == "" {
		return nil, nil
	}
	if !textName(path) || !filepath.IsAbs(path) {
		return nil, errDocumentType
	}
	info, err := os.Lstat(path)
	// В Windows SameFile получает идентификатор лениво. Запоминаем его до выдачи ID.
	if err != nil || !info.Mode().IsRegular() || !os.SameFile(info, info) {
		return nil, errDocument
	}
	doc := b.rememberDocument(path, info)
	return &doc, nil
}

func (a *Accounts) openDocument(owner, id string) (*os.File, error) {
	b, err := a.session(owner)
	if err != nil || id == "" {
		return nil, errDocument
	}
	var ref documentFile
	b.mu.Lock()
	for _, f := range b.documents {
		if f.ID == id {
			ref = f
			break
		}
	}
	b.mu.Unlock()
	if ref.info == nil {
		return nil, errDocument
	}
	info, err := os.Lstat(ref.Path)
	if err != nil || !info.Mode().IsRegular() || !os.SameFile(info, ref.info) {
		return nil, errDocument
	}
	file, err := os.Open(ref.Path)
	if err != nil {
		return nil, errDocument
	}
	opened, err := file.Stat()
	if err != nil || !opened.Mode().IsRegular() || !os.SameFile(opened, ref.info) {
		file.Close()
		return nil, errDocument
	}
	return file, nil
}

func (a *Accounts) ReadDocument(owner, id string) (string, error) {
	file, err := a.openDocument(owner, id)
	if err != nil {
		return "", err
	}
	defer file.Close()
	raw, err := io.ReadAll(io.LimitReader(file, maxDocumentBytes+1))
	if err != nil {
		return "", errDocument
	}
	if len(raw) > maxDocumentBytes {
		return "", errDocumentSize
	}
	// Windows PowerShell перенаправляет вывод в UTF-16 с меткой порядка байтов.
	if len(raw) >= 2 && len(raw)%2 == 0 && (binary.LittleEndian.Uint16(raw) == 0xFEFF || binary.BigEndian.Uint16(raw) == 0xFEFF) {
		var order binary.ByteOrder = binary.LittleEndian
		if raw[0] == 0xFE {
			order = binary.BigEndian
		}
		units := make([]uint16, len(raw)/2-1)
		for i := range units {
			units[i] = order.Uint16(raw[2+2*i:])
		}
		raw = []byte(string(utf16.Decode(units)))
	}
	if !utf8.Valid(raw) || bytes.IndexByte(raw, 0) >= 0 {
		return "", errDocumentType
	}
	return strings.TrimPrefix(string(raw), "\uFEFF"), nil
}

func (a *Accounts) OpenDocumentWith(owner, id string) error {
	file, err := a.openDocument(owner, id)
	if err != nil {
		return err
	}
	defer file.Close()
	return chooseEditor(file)
}

type documentFolder struct {
	dir    string
	info   os.FileInfo
	before map[string]os.FileInfo
}
type documentWatch struct {
	folders []documentFolder
	hints   discovery
	changed map[string]bool
}

// Просматриваем только имена и метаданные документов на верхнем уровне.
// Не обходим чужие каталоги на рабочем столе и не читаем содержимое до клика.
func documentEntries(dir string) map[string]os.FileInfo {
	d, err := os.Open(dir)
	if err != nil {
		return nil
	}
	defer d.Close()
	entries, err := d.ReadDir(2049)
	if (err != nil && !errors.Is(err, io.EOF)) || len(entries) > 2048 {
		return nil
	}
	out := map[string]os.FileInfo{}
	for _, entry := range entries {
		if textName(entry.Name()) && entry.Type().IsRegular() {
			if info, err := entry.Info(); err == nil && info.Mode().IsRegular() {
				out[entry.Name()] = info
			}
		}
	}
	return out
}
func watchDocuments(dirs ...string) *documentWatch {
	w := &documentWatch{changed: map[string]bool{}}
	for _, dir := range dirs {
		if !validFolder(dir) {
			continue
		}
		info, err := os.Lstat(dir)
		if err == nil && info.IsDir() && info.Mode()&os.ModeSymlink == 0 && os.SameFile(info, info) {
			w.folders = append(w.folders, documentFolder{dir, info, documentEntries(dir)})
		}
	}
	return w
}
func (w *documentWatch) observe(item Item) {
	if w == nil || (item.Status != "" && item.Status != "completed") {
		return
	}
	if item.Type == "commandExecution" {
		w.hints.observe(item)
		return
	}
	if item.Type != "fileChange" {
		return
	}
	for _, change := range item.Changes {
		if len(w.changed) >= 64 || !textName(change.Path) {
			continue
		}
		path := change.Path
		if !filepath.IsAbs(path) && len(w.folders) > 0 {
			path = filepath.Join(w.folders[0].dir, path)
		}
		w.changed[filepath.Clean(path)] = true
	}
}
func (w *documentWatch) publish(b *Bridge, emit func(Update)) {
	if w == nil || len(w.hints.hints) == 0 && len(w.changed) == 0 {
		return
	}
	seen := map[string]bool{}
	for _, folder := range w.folders {
		if !sameDirectory(folder.dir, folder.info) {
			continue
		}
		if len(w.hints.hints) > 0 && folder.before != nil {
			for name, info := range documentEntries(folder.dir) {
				old := folder.before[name]
				if old != nil && os.SameFile(old, info) && old.Size() == info.Size() && old.ModTime().Equal(info.ModTime()) {
					continue
				}
				if w.hints.mentioned(name) {
					w.changed[filepath.Join(folder.dir, name)] = true
				}
			}
		}
		root, err := os.OpenRoot(folder.dir)
		if err != nil {
			continue
		}
		for path := range w.changed {
			if seen[path] || len(seen) >= 16 {
				continue
			}
			rel, err := filepath.Rel(folder.dir, path)
			if err != nil || !filepath.IsLocal(rel) {
				continue
			}
			info, err := root.Lstat(rel)
			if err != nil || !info.Mode().IsRegular() || !os.SameFile(info, info) {
				continue
			}
			seen[path] = true
			data, _ := json.Marshal(b.rememberDocument(path, info))
			emit(Update{"document", string(data)})
		}
		root.Close()
	}
}
