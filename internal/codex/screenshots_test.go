package codex

import (
	"context"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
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
	path := filepath.Join(dir, "снимок экрана_01.JPG")
	j, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	if err = jpeg.Encode(j, image.NewRGBA(image.Rect(0, 0, 3, 2)), nil); err != nil {
		t.Fatal(err)
	}
	j.Close()
	for _, name := range []string{path, "./screenshots/снимок экрана_01.JPG", `screenshots\снимок экрана_01.JPG`} {
		if !strings.HasPrefix(b.Screenshot(name), "data:image/jpeg;base64,") {
			t.Fatal(name)
		}
	}
	if err = os.WriteFile(filepath.Join(dir, "broken.png"), []byte("not an image"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"screenshots/broken.png", "../screenshots/check.png", "screenshots/../screenshots/check.png", "https://site.test/screenshots/check.png", filepath.Join(t.TempDir(), "screenshots", "check.png"), "screenshots/subdir/check.png", "screenshots/file:check.png"} {
		if b.Screenshot(name) != "" || (name != "screenshots/broken.png" && screenshotFile(b.screenshotDir, name) != "") {
			t.Fatal(name)
		}
	}
	if err = os.Symlink(filepath.Join(dir, "check.png"), filepath.Join(dir, "link.png")); err == nil && b.Screenshot("screenshots/link.png") != "" {
		t.Fatal("symlink")
	}
}

func TestOfflineScreenshots(t *testing.T) {
	for _, mode := range []string{"chat", "codex"} {
		t.Run(mode, func(t *testing.T) {
			const path = "screenshots/nexora-ui.png"
			const markdown = "![Окно](" + path + ")"
			f := offlineReply(t, nil, func(r *http.Request) string {
				body, err := io.ReadAll(r.Body)
				if err != nil || !strings.Contains(string(body), "screenshots/nexora-") {
					t.Error("движок не получил инструкцию для снимков", err)
				}
				return markdown
			})
			ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
			defer cancel()
			c, err := Dial(ctx, f.Config)
			if err != nil {
				t.Fatal(err)
			}
			defer c.Close()
			if err = os.MkdirAll(filepath.Join(f.Directory, "screenshots"), 0700); err != nil {
				t.Fatal(err)
			}
			file, err := os.Create(filepath.Join(f.Directory, path))
			if err != nil {
				t.Fatal(err)
			}
			if err = png.Encode(file, image.NewRGBA(image.Rect(0, 0, 32, 20))); err != nil {
				t.Fatal(err)
			}
			file.Close()
			api := Accounts{sessions: map[string]*Bridge{"p": {screenshotDir: f.Directory}}}
			id := ""
			for range 2 {
				id, err = c.thread(ctx, f.Directory, id, "test", mode == "codex")
				if err != nil {
					t.Fatal(err)
				}
				turn, err := c.startTurn(ctx, id, "Пришли скриншот", "test", "", nil, nil, projectOptions{dir: f.Directory, enabled: mode == "codex"})
				if err != nil {
					t.Fatal(err)
				}
				var shown string
				err = c.Stream(ctx, id, turn, func(u Update) {
					if u.Kind == "delta" {
						shown += u.Text
					} else if u.Kind == "replace" {
						shown = u.Text
					}
				})
				if err != nil || !strings.Contains(shown, markdown) || api.Screenshot("p", path) == "" {
					t.Fatal(shown, err)
				}
				page, err := c.History(ctx, id, "")
				if err != nil {
					t.Fatal(err)
				}
				history := messages(page)
				if len(history) == 0 || !strings.Contains(history[len(history)-1].Text, markdown) {
					t.Fatal("скриншот не сохранился в истории")
				}
			}
		})
	}
}
