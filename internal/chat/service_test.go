package chat

import (
	"strings"
	"testing"
)

func TestReply(t *testing.T) {
	s := Service{}
	for _, input := range []string{" \n ", strings.Repeat("ж", 4001)} {
		if _, err := s.Reply(input); err == nil {
			t.Fatal("ожидалась ошибка ввода")
		}
	}
	for _, input := range []string{"Привет, мир!", "строка\nвторая", strings.Repeat("я", 4000)} {
		if out, err := s.Reply(input); err != nil || !strings.HasSuffix(out, input) {
			t.Fatal("текст изменился")
		}
	}
}
