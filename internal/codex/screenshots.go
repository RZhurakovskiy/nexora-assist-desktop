package codex

import (
	"bytes"
	"encoding/base64"
	"image/png"
	"io"
	"os"
	"regexp"
)

var screenshotName = regexp.MustCompile("^screenshots/[a-zA-Z0-9-]{1,128}[.]png$")

func (b *Bridge) Screenshot(name string) string {
	b.mu.Lock()
	dir := b.screenshotDir
	b.mu.Unlock()
	if dir == "" || !screenshotName.MatchString(name) {
		return ""
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return ""
	}
	defer root.Close()
	f, err := root.Open(name)
	if err != nil {
		return ""
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() > 5<<20 {
		return ""
	}
	data, err := io.ReadAll(io.LimitReader(f, 5<<20))
	if err != nil {
		return ""
	}
	cfg, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width > 8192 || cfg.Height > 8192 {
		return ""
	}
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(data)
}
