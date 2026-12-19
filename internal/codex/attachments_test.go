package codex

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
)

func TestOfflineFiles(t *testing.T) {
	file := app.Attachment{ID: "one", Name: "заметки.md", Text: "value-from-attached-file", Size: 24, MIMEType: "text/markdown"}
	for _, mode := range []string{"chat", "project"} {
		t.Run(mode, func(t *testing.T) {
			project := mode == "project"
			f := offlineReply(t, nil, func(r *http.Request) string {
				body, e := io.ReadAll(r.Body)
				if e != nil || !strings.Contains(string(body), file.Text) {
					t.Error("missing attachment data", e)
				}
				return "ok"
			})
			ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
			defer cancel()
			c, e := Dial(ctx, f.Config)
			if e != nil {
				t.Fatal(e)
			}
			defer c.Close()
			id, e := c.thread(ctx, f.Directory, "", "test", project)
			if e != nil {
				t.Fatal(e)
			}
			text := ""
			if project {
				text = "Проверь"
			}
			files := []app.Attachment{file}
			if !validInput(text, nil, files) {
				t.Fatal("valid document rejected")
			}
			turn, e := c.startTurn(ctx, id, app.WithAttachments(text, files), "test", "", nil, []string{"internal note"}, projectOptions{dir: f.Directory, enabled: project})
			if e != nil {
				t.Fatal(e)
			}
			if e = c.Stream(ctx, id, turn, func(Update) {}); e != nil {
				t.Fatal(e)
			}
			page, e := c.History(ctx, id, "")
			if e != nil {
				t.Fatal(e)
			}
			h := messages(page)
			if len(h) < 2 || h[0].Text != text || len(h[0].Attachments) != 1 || h[0].Attachments[0] != file {
				t.Fatalf("unexpected restored messages %#v", h)
			}
		})
	}
}
