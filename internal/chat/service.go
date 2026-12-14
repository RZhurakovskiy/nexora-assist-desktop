package chat

import (
	"errors"
	"strings"
	"unicode/utf8"
)

func reply(input string) (string, error) {
	text := strings.TrimSpace(input)
	if text == "" {
		return "", errors.New("Введите сообщение")
	}
	if utf8.RuneCountInString(text) > 4000 {
		return "", errors.New("Максимум 4000 символов")
	}
	switch text {
	case "Как работает демочат?":
		return "React передаёт сообщение в Go через Wails. Ответ формируется на этом компьютере и появляется постепенно. Можно остановить вывод, создать новую беседу и вернуться к предыдущей.", nil
	case "Что уже можно проверить?":
		return "Отправьте /delay для задержки, /duplicate для повтора фрагмента или /disconnect для обрыва связи. Пока идёт ответ, можно начать второй чат. Enter отправляет сообщение, Shift + Enter добавляет строку.", nil
	default:
		return "Сообщение получено локально через Go и Wails. Модель пока не подключена.\n\n" + text, nil
	}
}
