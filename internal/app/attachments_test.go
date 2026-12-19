package app

import (
	"strings"
	"testing"
)

func TestAttachmentBoundary(t *testing.T) {
	f := Attachment{ID: "id", Name: "draft.txt", Size: 100, Text: "line\n\n" + attachmentsPrefix + "[]"}
	files := []Attachment{f}
	raw := WithAttachments("test", files)
	text, result := SplitAttachments(raw)
	if text != "test" || len(result) != 1 || result[0] != f || !ValidAttachments(files, 3) || ValidAttachments(files, 4) {
		t.Fatal("wrong file round trip")
	}
	for _, name := range []string{"../../notes", "C:\\test", "bad\nname", "  "} {
		f.Name = name
		if ValidAttachments([]Attachment{f}, 0) {
			t.Fatal(name)
		}
	}
	f.Name = "code.txt"
	f.Text = strings.Repeat("x", (128<<10)+1)
	if ValidAttachments([]Attachment{f}, 0) {
		t.Fatal("oversized attachment")
	}
	if original, parts := SplitAttachments(raw + "x"); original != raw+"x" || parts != nil {
		t.Fatal("lost original text")
	}
}
