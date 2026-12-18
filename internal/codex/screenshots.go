package codex

import (
	"bytes"
	"encoding/base64"
	"image/jpeg"
	"image/png"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unicode"
)

const screenshotInstructions = "When providing screenshots requested by the user, capture only the requested app, site or project UI, never the entire desktop. Save up to four real screenshots in the working directory under screenshots/ with unique names like nexora-<id>.png. Verify them with view_image if available. Include each in your final reply as ![caption](screenshots/nexora-<id>.png) using its actual relative path. If capture is impossible, explain why. Never invent screenshots."

// Даже абсолютная ссылка из ответа должна вести прямо в screenshots этой рабочей папки.
func screenshotFile(dir, path string) string {
	if dir == "" || path == "" || len(path) > 4096 || strings.IndexFunc(path, unicode.IsControl) >= 0 {
		return ""
	}
	path = strings.ReplaceAll(path, "\\", "/")
	if strings.HasPrefix(path, "//") || strings.Contains("/"+path+"/", "/../") {
		return ""
	}
	path = filepath.FromSlash(path)
	if filepath.IsAbs(path) {
		rel, err := filepath.Rel(dir, path)
		if err != nil {
			return ""
		}
		path = rel
	}
	path = filepath.ToSlash(path)
	name, ok := strings.CutPrefix(strings.TrimPrefix(path, "./"), "screenshots/")
	if !ok || !filepath.IsLocal(name) || len(name) > 255 || strings.ContainsAny(name, "/:") || strings.HasPrefix(name, ".") {
		return ""
	}
	switch strings.ToLower(filepath.Ext(name)) {
	case ".jpg", ".jpeg", ".png":
		return name
	}
	return ""
}

func (b *Bridge) Screenshot(name string) string {
	b.mu.Lock()
	dir := b.screenshotDir
	b.mu.Unlock()
	name = screenshotFile(dir, name)
	if name == "" {
		return ""
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return ""
	}
	defer root.Close()
	folder, err := root.Lstat("screenshots")
	if err != nil || !folder.IsDir() || folder.Mode()&os.ModeSymlink != 0 {
		return ""
	}
	screens, err := root.OpenRoot("screenshots")
	if err != nil {
		return ""
	}
	defer screens.Close()
	const maxBytes = 8 << 20
	info, err := screens.Lstat(name)
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxBytes {
		return ""
	}
	f, err := screens.Open(name)
	if err != nil {
		return ""
	}
	defer f.Close()
	opened, err := f.Stat()
	if err != nil || !opened.Mode().IsRegular() || !os.SameFile(info, opened) || opened.Size() > maxBytes {
		return ""
	}
	data, err := io.ReadAll(io.LimitReader(f, maxBytes+1))
	if err != nil || len(data) > maxBytes {
		return ""
	}
	format, decode := "png", png.DecodeConfig
	if !strings.EqualFold(filepath.Ext(name), ".png") {
		format, decode = "jpeg", jpeg.DecodeConfig
	}
	cfg, err := decode(bytes.NewReader(data))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 8192 || cfg.Height > 8192 || cfg.Width*cfg.Height > 16<<20 {
		return ""
	}
	return "data:image/" + format + ";base64," + base64.StdEncoding.EncodeToString(data)
}
