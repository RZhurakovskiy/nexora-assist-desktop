package app

import (
	"encoding/json"
	"testing"
)

// Фиксируем границу Wails. Новые поля должны добавляться в контракт явно.
func TestPublicJSON(t *testing.T) {
	for _, tc := range []struct {
		value any
		want  string
	}{
		{Profile{ID: "demo", Name: "Демо"}, `{"id":"demo","name":"Демо"}`},
		{Conversation{ID: 1, ProfileID: "demo", Messages: []Message{{ID: "m", Role: "user", Text: "Тест", Attachments: []Attachment{{ID: "a", Name: "a.png", MIMEType: "image/png", Size: 12}}}}}, `{"id":1,"profileId":"demo","messages":[{"id":"m","role":"user","text":"Тест","attachments":[{"id":"a","name":"a.png","mimeType":"image/png","size":12}]}]}`},
		{Task{ID: "t", ThreadID: 1, Status: "running"}, `{"id":"t","threadId":1,"status":"running"}`},
		{Task{ID: "t", ThreadID: 1, Status: "failed", Error: &ChatError{Code: "disconnected", Message: "Обрыв"}}, `{"id":"t","threadId":1,"status":"failed","error":{"code":"disconnected","message":"Обрыв"}}`},
		{Permission{ID: "p", TaskID: "t", Description: "Проверка", Decision: "pending"}, `{"id":"p","taskId":"t","description":"Проверка","decision":"pending"}`},
	} {
		got, err := json.Marshal(tc.value)
		if err != nil || string(got) != tc.want {
			t.Errorf("%T: %s (%v)", tc.value, got, err)
		}
	}
}
