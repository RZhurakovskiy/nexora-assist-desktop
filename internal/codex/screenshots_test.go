package codex

import (
	"image"
	"image/png"
	"os"
	"path/filepath"
	"testing"
)

func TestScreenshot(t *testing.T) {
	b := Bridge{screenshotDir: t.TempDir()}
	dir := filepath.Join(b.screenshotDir, "screenshots")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	f, err := os.Create(filepath.Join(dir, "check.png"))
	if err != nil {
		t.Fatal(err)
	}
	if err = png.Encode(f, image.NewRGBA(image.Rect(0, 0, 1, 1))); err != nil {
		t.Fatal(err)
	}
	f.Close()
	if b.Screenshot("screenshots/check.png") == "" || b.Screenshot("screenshots/../screenshots/check.png") != "" {
		t.Fatal("ошибка проверки пути")
	}
}
