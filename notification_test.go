package main

import (
	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/app"
	"testing"
)

func TestProfileNotifications(t *testing.T) {
	names := map[string]string{"a": "Первый", "b": "Второй"}
	label := func(id string) string { return names[id] }
	for id, name := range names {
		e := app.Event{ProfileID: id, TaskID: "same", Kind: "completed", Text: "private"}
		notice, ok := notification(e, label)
		if !ok || notice.Body != "Ответ готов · "+name || notice.ID != id+"-same" {
			t.Fatal("неверный адресат", notice)
		}
		e.Kind = "approval"
		e.Text = ""
		if _, ok = notification(e, label); ok {
			t.Fatal("запрос уже закрыт")
		}
	}
}
