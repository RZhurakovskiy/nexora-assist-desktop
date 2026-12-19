package main

import (
	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
	"os"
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

func TestPreventClose(t *testing.T) {
	if preventClose(false, nil) {
		t.Fatal("нет задачи")
	}
	for _, answer := range []string{"Yes", "No", ""} {
		if preventClose(true, func() (string, error) { return answer, nil }) != (answer != "Yes") {
			t.Fatal(answer)
		}
	}
	if !preventClose(true, func() (string, error) { return "Yes", os.ErrInvalid }) {
		t.Fatal("ошибка диалога")
	}
}
