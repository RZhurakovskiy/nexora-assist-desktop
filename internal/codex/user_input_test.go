package codex

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"reflect"
	"testing"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
)

func waitingQuestions(*http.Request) params {
	return params{"type": "function_call", "name": "request_user_input", "id": "fc_wait", "call_id": "call_wait", "arguments": `{"questions":[
		{"id":"palette","header":"Палитра","question":"Какие цвета использовать?","options":[{"label":"Светлые","description":"Белый фон"},{"label":"Тёмные","description":"Чёрный фон"}]},
		{"id":"page","header":"Страница","question":"С чего начать?","options":[{"label":"Главная","description":"О проекте"},{"label":"Контакты","description":"Форма связи"}]}
	]}`}
}

func TestWaitingInputScope(t *testing.T) {
	b := &activeTurn{task: "task"}
	a := Accounts{sessions: map[string]*Bridge{"one": {turns: map[string]*activeTurn{b.task: b}}, "two": {turns: map[string]*activeTurn{b.task: {}}}}}
	r := envelope{ID: json.RawMessage("0"), Params: json.RawMessage(`{"threadId":"thread","turnId":"turn","questions":[{"id":"first","question":"Выбор?"},{"id":"last","question":"Название?"}]}`)}
	if w, _ := b.openInput(r, "thread", "other"); w != nil {
		t.Fatal("Принят вопрос другой задачи")
	}
	private := envelope{ID: r.ID, Params: json.RawMessage(`{"threadId":"thread","turnId":"turn","questions":[{"id":"key","question":"Ключ?","isSecret":true}]}`)}
	if w, _ := b.openInput(private, "thread", "turn"); w != nil {
		t.Fatal("Секрет запрошен в открытом чате")
	}
	w, _ := b.openInput(r, "thread", "turn")
	if w == nil {
		t.Fatal("Нет вопроса")
	}
	values := [][]string{{"Да", "С уточнением"}, {"Свой ответ"}}
	answer := func(owner, task, token string, v [][]string) error { return a.AnswerQuestions(owner, task, token, v) }
	if answer("one", "old", w.token, values) == nil || answer("two", b.task, w.token, values) == nil ||
		answer("one", b.task, "old", values) == nil || answer("one", b.task, w.token, values[:1]) == nil ||
		answer("one", b.task, w.token, [][]string{{"Да"}, {" "}}) == nil {
		t.Fatal("Принят чужой или неполный ответ")
	}
	if answer("one", b.task, w.token, values) != nil || answer("one", b.task, w.token, values) == nil {
		t.Fatal("Ожидался ровно один ответ")
	}
	got := w.response(<-w.answers)
	want := params{"id": r.ID, "result": params{"answers": params{
		"first": params{"answers": values[0]}, "last": params{"answers": values[1]},
	}}}
	if !reflect.DeepEqual(got, want) {
		t.Fatal(got)
	}
}

func TestWaitingInputWithdrawn(t *testing.T) {
	c := &Client{events: make(chan notification, 4)}
	c.events <- notification{requestUserInput, json.RawMessage(`{"id":0,"params":{"threadId":"thread","turnId":"turn","questions":[{"id":"q","question":"Цвет?"}]}}`)}
	c.events <- notification{"serverRequest/resolved", json.RawMessage(`{"threadId":"thread","requestId":1}`)}
	c.events <- notification{"serverRequest/resolved", json.RawMessage(`{"threadId":"thread","requestId":0}`)}
	c.events <- notification{"turn/completed", json.RawMessage(`{"threadId":"thread","turn":{"id":"turn","status":"completed"}}`)}
	b := &activeTurn{task: "task"}
	var kinds []string
	err := c.stream(t.Context(), "thread", "turn", b, nil, func(u Update) {
		kinds = append(kinds, u.Kind)
		if u.Kind == "inputClosed" && len(c.events) != 1 {
			t.Error("Вопрос закрыт чужим событием или остался до конца хода")
		}
	})
	if err != nil || b.input != nil || !reflect.DeepEqual(kinds, []string{"input", "inputClosed"}) {
		t.Fatal(kinds, err)
	}
}

func TestOfflineWaitingQuestions(t *testing.T) {
	for _, interrupt := range []bool{false, true} {
		f := offlineWithTool(t, nil, waitingQuestions)
		ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
		defer cancel()
		c, id := f.open(t, ctx, "")
		c.acceptRequests.Store(true)
		turn, err := c.Begin(ctx, id, "test", "test")
		if err != nil {
			t.Fatal(err)
		}
		b := &activeTurn{task: "task"}
		a := Accounts{sessions: map[string]*Bridge{"owner": {turns: map[string]*activeTurn{b.task: b}}}}
		var token, text string
		var closed int
		work, stop := context.WithCancel(ctx)
		err = c.stream(work, id, turn, b, nil, func(u Update) {
			switch u.Kind {
			case "input":
				var q app.Message
				if json.Unmarshal([]byte(u.Text), &q) != nil || q.ID == "" || len(q.Questions) != 2 || q.Questions[0].Descriptions[0] != "Белый фон" {
					t.Fatal(u)
				}
				token = q.ID
				if interrupt {
					stop()
					return
				}
				if f.hits.Load() != 1 || a.AnswerQuestions("owner", b.task, token, [][]string{{"Светлые", "Без теней"}, {"Галерея"}}) != nil {
					t.Fatal("Нарушена последовательность вопроса и ответа")
				}
			case "inputClosed":
				closed++
			case "delta":
				text += u.Text
			}
		})
		stop()
		if token == "" || closed != 1 || b.input != nil || a.AnswerQuestions("owner", b.task, token, [][]string{{"А"}, {"Б"}}) == nil {
			t.Fatal("Вопрос не появился или остался открытым", err)
		}
		if interrupt {
			if !errors.Is(err, context.Canceled) || f.hits.Load() != 1 {
				t.Fatal("Запрос продолжился после отмены", err)
			}
		} else if err != nil || text != "local answer" || f.hits.Load() != 2 {
			t.Fatal("Запрос не продолжился после выбора", text, err)
		}
	}
}
