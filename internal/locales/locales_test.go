package locales

import (
	"encoding/json"
	"os"
	"testing"
)

func TestLanguages(t *testing.T) {
	data, err := os.ReadFile("ru.json")
	var ru map[string]string
	if err != nil || json.Unmarshal(data, &ru) != nil || len(ru) != len(english) {
		t.Fatal("dictionary mismatch")
	}
	for key, v := range ru {
		if key != v || english[key] == "" {
			t.Fatal(key)
		}
	}
	defer Set("ru")
	Set("en")
	if Text("Ответ готов") != "Response ready" || Text("custom") != "custom" {
		t.Fatal("English notification")
	}
	Set("ru")
	if Text("Ответ готов") != "Ответ готов" {
		t.Fatal("Russian notification")
	}
}
