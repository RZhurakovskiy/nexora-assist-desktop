package codex

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestEnvironment(t *testing.T) {
	for _, key := range []string{"CODEX_HOME", "OpenAI_Test", "ChatGPT_Test"} {
		t.Setenv(key, "invalid-test-value")
	}
	env := environment("engine", "profile")
	if strings.Contains(strings.Join(env, "\n"), "invalid-test-value") || !slices.Contains(env, "CODEX_HOME=profile") {
		t.Fatal("environment")
	}
}
func config(t *testing.T) Config {
	t.Helper()
	dir := os.Getenv("NEXORA_ENGINE")
	if dir == "" {
		t.Skip("set NEXORA_ENGINE for offline integration tests")
	}
	root := t.TempDir()
	return Config{dir, filepath.Join(root, "home"), filepath.Join(root, "chat")}
}
func TestSeparateProcesses(t *testing.T) {
	if _, err := spawn(Config{Engine: t.TempDir()}); err != ErrEngine {
		t.Fatal(err)
	}
	a, b := config(t), config(t)
	p, err := spawn(a)
	if err != nil {
		t.Fatal(err)
	}
	defer p.close()
	q, err := spawn(b)
	if err != nil {
		t.Fatal(err)
	}
	defer q.close()
	if p.cmd.Process.Pid == q.cmd.Process.Pid || a.Home == b.Home {
		t.Fatal("shared process")
	}
	p.close()
	q.close()
	if p.cmd.ProcessState == nil || q.cmd.ProcessState == nil {
		t.Fatal("not reaped")
	}
}
