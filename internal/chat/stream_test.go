package chat

import (
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/app"
)

func TestIndependentStreams(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		events := make(chan app.Event, 200)
		s, closeService := New(func(e app.Event) { events <- e })
		defer closeService()
		slow := app.Request{ThreadID: 1, TaskID: "a", Text: "/delay"}
		fast := app.Request{ThreadID: 2, TaskID: "b", Text: "/duplicate"}
		for _, req := range []app.Request{slow, fast} {
			if err := s.Start(req); err != nil {
				t.Fatal(err)
			}
		}
		if s.Start(slow) == nil {
			t.Fatal("двойной запуск")
		}
		s.Cancel(2, "stale")
		time.Sleep(time.Second)
		synctest.Wait()
		var replyText strings.Builder
		next, duplicates := 1, 0
		done := false
		for len(events) > 0 {
			e := <-events
			if e.ThreadID != 2 || e.TaskID != "b" || done {
				t.Fatal(e)
			}
			if e.Seq == 2 && next == 3 {
				duplicates++
				continue
			}
			if e.Seq != next {
				t.Fatal(e)
			}
			next++
			if e.Kind == "completed" {
				done = true
				continue
			}
			if e.Kind != "delta" || e.Text == "" {
				t.Fatal(e)
			}
			replyText.WriteString(e.Text)
		}
		want, _ := reply(fast.Text)
		if !done || replyText.String() != want || duplicates != 1 {
			t.Fatal("неверный поток")
		}
		s.Cancel(1, "a")
		synctest.Wait()
		if len(events) != 1 {
			t.Fatal("нет подтверждения отмены")
		}
		if e := <-events; e.Kind != "cancelled" || e.TaskID != "a" || e.Seq != 1 {
			t.Fatal(e)
		}
	})
}

func TestDisconnectRetryAndShutdown(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		events := make(chan app.Event, 100)
		s, closeService := New(func(e app.Event) { events <- e })
		req := app.Request{ThreadID: 1, TaskID: "first", Text: "/disconnect"}
		if err := s.Start(req); err != nil {
			t.Fatal(err)
		}
		for i := 1; i <= 6; i++ {
			if e := <-events; e.Kind != "delta" || e.Seq != i {
				t.Fatal(e)
			}
		}
		if e := <-events; e.Kind != "failed" || e.Error == nil || e.Error.Code != "disconnected" {
			t.Fatal(e)
		}
		req.TaskID = "second"
		req.Text = "/delay"
		if err := s.Start(req); err != nil {
			t.Fatal(err)
		}
		time.Sleep(2*time.Second + time.Millisecond)
		if e := <-events; e.Kind != "delta" || e.TaskID != req.TaskID {
			t.Fatal(e)
		}
		closeService()
		if len(events) != 1 || (<-events).Kind != "cancelled" || s.Start(req) == nil {
			t.Fatal("задача после закрытия")
		}
	})
}
