package codex

import "testing"

func TestReplyLanguageNotShownAsImageCaption(t *testing.T) {
	for _, code := range []string{"en", "ru"} {
		prompt := replyInstructions[code]
		if prompt == "" {
			t.Fatal(code)
		}
		item := Item{ID: "img", Type: "userMessage", Content: []struct{ Type, Text, URL string }{
			{Type: "text", Text: prompt}, {Type: "image", URL: tinyPNG},
		}}
		got := messages(Page{Data: []Turn{{Items: []Item{item}}}})
		if len(got) != 1 || got[0].Text != "" || len(got[0].Images) != 1 {
			t.Fatal("language instruction exposed", code)
		}
	}
}
