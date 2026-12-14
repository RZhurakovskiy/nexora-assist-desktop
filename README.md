# Nexora Assist Desktop

Новая реализация клиента Nexora Assist на Go, Wails и React. [План разработки](ROADMAP.md) · [Правила для агентов](AGENTS.md)

## Что работает

Локальный демочат проверяет обмен сообщениями между React и Go через Wails. Выберите подсказку или введите текст. Для произвольного запроса Go возвращает эхо. Вывод можно остановить. Черновики и история разделены по беседам и хранятся в памяти до выхода. При первом запуске тема следует настройке системы. В настройках можно выбрать светлую или тёмную тему и вернуться к системной. Выбор сохраняется локально.

Движок ИИ, авторизация, исходные профили и Dots пока не подключены. Демо не требует ключей и не отправляет сообщения в сеть.

## Проверка потока в приложении Wails

В демочате Go отправляет события `chat:stream` с идентификаторами беседы и задачи, номером фрагмента и видом события. Интерфейс принимает только события текущей задачи. Для проверки отправьте команду отдельным сообщением.

| Действие | Ожидаемый результат |
|---|---|
| Выбрать «Как работает демочат?» и отправить | Ответ появляется частями. Кнопка остановки сохраняет уже полученный текст |
| Отправить `/delay` | До первого фрагмента проходит две секунды. Задачу можно отменить сразу |
| Отправить `/duplicate` | Go дважды присылает второй фрагмент, текст отображается один раз |
| Отправить `/disconnect` | После шести фрагментов остаётся текст с сообщением об обрыве. Можно сделать новый запрос |
| Во время `/delay` создать другую беседу и отправить сообщение | Обе задачи выполняются независимо. Остановка одной не меняет другую |

При пропуске номера или отсутствии событий в течение 10 секунд интерфейс завершает задачу с ошибкой. В браузерном просмотре без Wails выводится только локальная подсказка. Команды не вызывают реальную модель.

## Среда

- Go 1.26.x, Node.js 24 и npm. Проверены Go 1.26.5, Node.js 24.18.1 и npm 11.16.0.
- Wails CLI 2.17.2. Каталог с установленным CLI должен быть в PATH.
- Windows x64 с WebView2 либо Ubuntu 24.04 x64 с GTK 3 и WebKitGTK 4.1.

Версии прямых зависимостей зафиксированы в [go.mod](go.mod) и [package.json](frontend/package.json), контрольные суммы и дерево npm в [go.sum](go.sum) и [package-lock.json](frontend/package-lock.json). В проверенной сборке используются React 19.3.1, TypeScript 7.0.2, Vite 8.4.2 и Tailwind CSS 4.3.5.

Для Ubuntu перед сборкой установите зависимости.

```sh
sudo apt-get update
sudo apt-get install -y build-essential pkg-config libgtk-3-dev libwebkit2gtk-4.1-dev
```

Команды выполняются из корня репозитория.

```sh
go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.2
go mod download
npm --prefix frontend ci
npm --prefix frontend run build
```

После установки Wails проверьте `wails version`. Если команда недоступна, добавьте каталог из `go env GOBIN` в PATH. При пустом GOBIN используйте подкаталог bin в `go env GOPATH`.

В Windows запустите `wails dev`, в Linux используйте `wails dev -tags webkit2_41`. Для просмотра только интерфейса выполните `npm --prefix frontend run dev`. В обычном браузере вместо вызова Go появится пояснение.

## Тесты и сборка

Сначала соберите интерфейс. Go встраивает файлы из `frontend/dist` в приложение.

```sh
npm --prefix frontend run format:check
npm --prefix frontend test
npm --prefix frontend run build
go mod verify
```

В Windows выполните следующие команды.

```powershell
go vet ./...
go test ./...
wails build -clean -s
```

Для Linux укажите версию WebKitGTK.

```sh
go vet -tags webkit2_41 ./...
go test -tags webkit2_41 ./...
wails build -clean -s -tags webkit2_41
```

Флаг `-s` использует собранный интерфейс. После правок в React повторите `npm --prefix frontend run build` или уберите `-s`. Готовый файл находится в `build/bin/`. В Linux при распаковке артефакта GitHub Actions может потребоваться `chmod +x nexora-assist-desktop`.

## Структура

| Путь | Назначение |
|---|---|
| `main.go`, `wails.json` | Окно приложения, подключение Go и параметры Wails |
| `internal/app/contracts.go`, `frontend/src/shared/contracts.ts` | Данные интерфейса без путей профиля, секретов и полей транспорта |
| `internal/chat` | Локальный сервис ответов и тесты |
| `frontend/src/main.tsx` | Компоненты React, диалог Radix UI, иконки Lucide, анимация Motion |
| `frontend/src/stream.ts` | Подписка на события Wails, фильтрация повторов и отмена |
| `frontend/src/store.ts` | Состояние чатов на Zustand и остановка вывода |
| `frontend/src/styles.css` | Tailwind CSS и переменные тем |
| `.github/workflows/build.yml` | Проверки и сборки Windows и Linux |

Значок перенесён из [Nexora Assist](https://github.com/RZhurakovskiy/nexora-assist). Сохранена [лицензия Apache 2.0](LICENSE).
