package chat

import (
	"errors"
	"strings"
	"unicode/utf8"
)

// Service обслуживает локальный демочат без сетевых запросов.
type Service struct{}

func (*Service) Reply(input string) (string, error) {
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
		return "Попробуйте переключить тему, свернуть боковую панель и отправить несколько сообщений. Enter отправляет сообщение, Shift + Enter добавляет строку. История хранится до закрытия приложения.", nil
	default:
		return "Сообщение получено локально через Go и Wails. Модель пока не подключена.\n\n" + text, nil
	}
}
