package codex

import (
	"context"
	"errors"
	"testing"
)

func TestSwitchEngineStartup(t *testing.T) {
	a := &Accounts{}
	cfg := config(t)
	saved := 0
	apply := func() error { saved++; return nil }
	if ok, e := SwitchEngine(context.Background(), a, t.TempDir(), apply); ok || e == nil || saved != 0 {
		t.Fatal("invalid engine activated")
	}
	if ok, e := SwitchEngine(context.Background(), a, cfg.Engine, func() error { return errors.New("disk error") }); ok || e == nil || a.engine != "" {
		t.Fatal("failed commit")
	}
	if ok, e := SwitchEngine(context.Background(), a, cfg.Engine, apply); !ok || e != nil || saved != 1 || a.engine != cfg.Engine {
		t.Fatal(ok, e)
	}
}
