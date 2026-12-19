package codex

import (
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
)

type generations struct {
	home      string
	emit      func(Update)
	seen      map[string]bool
	remaining int
}

func newGenerations(home string, emit func(Update)) *generations {
	return &generations{home, emit, make(map[string]bool), 32 << 20}
}

func (g *generations) observe(i Item, done bool) {
	if i.Type != "imageGeneration" || i.ID == "" {
		return
	}
	if finished, ok := g.seen[i.ID]; ok && (finished || !done) {
		return
	}
	g.seen[i.ID] = done
	img := app.GeneratedImage{ID: i.ID, Status: "running"}
	if done {
		img = generatedImage(i, g.home, &g.remaining)
	}
	data, _ := json.Marshal(img)
	g.emit(Update{"generation", string(data)})
}

func generatedImage(i Item, home string, remaining *int) app.GeneratedImage {
	img := app.GeneratedImage{ID: i.ID, Status: "unavailable"}
	if i.Status == "failed" || i.Status == "cancelled" {
		img.Status = "failed"
		return img
	}
	limit := min(*remaining, 16<<20)
	if limit < 64 {
		return img
	}
	var data string
	if len(i.Result) <= limit+2 {
		_ = json.Unmarshal(i.Result, &data)
	}
	if data == "" && home != "" && i.SavedPath != "" {
		// Разрешаем только файлы из каталога генерации текущего профиля.
		rel, err := filepath.Rel(home, i.SavedPath)
		if err != nil || !filepath.IsLocal(rel) || !strings.HasPrefix(filepath.ToSlash(rel), "generated_images/") {
			return img
		}
		root, err := os.OpenRoot(home)
		if err != nil {
			return img
		}
		defer root.Close()
		images, err := root.OpenRoot("generated_images")
		if err != nil {
			return img
		}
		defer images.Close()
		file, err := images.Open(filepath.FromSlash(strings.TrimPrefix(filepath.ToSlash(rel), "generated_images/")))
		if err != nil {
			return img
		}
		defer file.Close()
		info, err := file.Stat()
		if err != nil || !info.Mode().IsRegular() || info.Size() > int64(limit/4*3) {
			return img
		}
		raw, err := io.ReadAll(io.LimitReader(file, int64(limit/4*3)+1))
		if err != nil {
			return img
		}
		data = base64.StdEncoding.EncodeToString(raw)
	}
	if len(data) > limit-32 {
		return img
	}
	raw, err := base64.StdEncoding.DecodeString(data)
	if err != nil {
		return img
	}
	mime := http.DetectContentType(raw)
	switch mime {
	case "image/png", "image/jpeg", "image/webp":
		img.URL = "data:" + mime + ";base64," + data
		img.Status = "ready"
		*remaining -= len(img.URL)
	}
	return img
}
