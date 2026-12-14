package codex

import (
	"context"
	"errors"
	"fmt"
	"io"
	"testing"
	"time"
)

func TestRouting(t *testing.T) {
	for range 2 {
		r, w := io.Pipe()
		c := &Client{p: &process{output: r}, outgoing: make(chan params), events: make(chan notification, 1), pending: make(map[uint64]chan envelope), done: make(chan struct{})}
		done := make(chan struct{})
		go func() { defer close(done); c.read() }()
		ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
		defer cancel()
		result := make(chan error, 2)
		for _, method := range []string{"one", "two"} {
			go func() {
				var got string
				err := c.call(ctx, method, params{}, &got)
				if err == nil && got != method {
					err = errors.New("routing")
				}
				result <- err
			}()
		}
		a, b := <-c.outgoing, <-c.outgoing
		fmt.Fprintln(w, `{"method":"turn/started","params":{}}`)
		for _, m := range []params{b, a} {
			fmt.Fprintf(w, "{\"id\":%d,\"result\":%q}\n", m["id"], m["method"])
		}
		w.Close()
		<-done
		for range 2 {
			if err := <-result; err != nil {
				t.Fatal(err)
			}
		}
		if len(c.events) != 1 || len(c.pending) != 0 {
			t.Fatal("routing")
		}
	}
}
func TestExit(t *testing.T) {
	c, err := connect(config(t))
	if err != nil {
		t.Fatal(err)
	}
	c.Close()
	if err = c.call(t.Context(), "account/read", params{}, nil); !errors.Is(err, ErrDisconnected) {
		t.Fatal(err)
	}
}
