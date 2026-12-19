package codex

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
)

const examplePNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="

func TestGenerationFiles(t *testing.T) {
	home := t.TempDir()
	dir := filepath.Join(home, "generated_images")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	raw, _ := base64.StdEncoding.DecodeString(examplePNG)
	budget := 1000
	for _, where := range []string{home, t.TempDir(), dir} {
		path := filepath.Join(where, "test.png")
		if err := os.WriteFile(path, raw, 0600); err != nil {
			t.Fatal(err)
		}
		img := generatedImage(Item{SavedPath: path}, home, &budget)
		if (img.Status == "ready") != (where == dir) {
			t.Fatal(where, img.Status)
		}
	}
	if budget != 1000-len("data:image/png;base64,")-len(examplePNG) {
		t.Fatal(budget)
	}
	budget = 1
	if generatedImage(Item{SavedPath: filepath.Join(dir, "test.png")}, home, &budget).URL != "" {
		t.Fatal("budget")
	}
}

func TestOfflineGeneration(t *testing.T) {
	f := offlineWithTool(t, nil, func(*http.Request) params {
		return params{"type": "function_call", "namespace": "image_gen", "name": "imagegen", "call_id": "ig_test", "arguments": `{"prompt":"star"}`}
	})
	// Обе конечные точки ведут на httptest, учётная запись вымышленная.
	path := filepath.Join(f.Home, "config.toml")
	config, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	settings := strings.Replace(string(config), "requires_openai_auth=false", "requires_openai_auth=true", 1)
	if err := os.WriteFile(path, []byte(settings), 0600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	c, err := Dial(ctx, f.Config)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	token := "test." + base64.RawURLEncoding.EncodeToString([]byte(`{"email":"mock@example.invalid","sub":"local"}`)) + ".test"
	if err := c.call(ctx, "account/login/start", params{"type": "chatgptAuthTokens", "accessToken": token, "chatgptAccountId": "mock", "chatgptPlanType": "plus"}, nil); err != nil {
		t.Fatal(err)
	}
	id, err := c.Thread(ctx, f.Directory, "", "gpt-5.5")
	if err != nil {
		t.Fatal(err)
	}
	turn, err := c.Begin(ctx, id, "Draw a star", "gpt-5.5")
	if err != nil {
		t.Fatal(err)
	}
	var got []app.GeneratedImage
	err = c.Stream(ctx, id, turn, func(u Update) {
		if u.Kind == "generation" {
			var img app.GeneratedImage
			if json.Unmarshal([]byte(u.Text), &img) != nil {
				t.Error("event")
			}
			got = append(got, img)
		}
	})
	if err != nil || len(got) != 2 || got[0].Status != "running" || got[1].Status != "ready" {
		t.Errorf("%+v %v", got, err)
	}
	page, err := c.History(ctx, id, "")
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range messages(page) {
		if len(m.Generated) > 0 && m.Generated[0].Status == "ready" {
			return
		}
	}
	t.Fatal("Нет результата генерации в истории")
}
