package codex

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestReviewChanges(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("нет Git")
	}
	dir := t.TempDir()
	git := func(args ...string) {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = dir
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("%v: %s", err, out)
		}
	}
	git("init", "-q")
	git("config", "core.autocrlf", "false")
	git("config", "commit.gpgsign", "false")
	sub := filepath.Join(dir, "project")
	if err := os.Mkdir(sub, 0700); err != nil {
		t.Fatal(err)
	}
	write := func(name, text string) {
		if err := os.WriteFile(filepath.Join(sub, name), []byte(text), 0600); err != nil {
			t.Fatal(err)
		}
	}
	read := func() string {
		data, err := os.ReadFile(filepath.Join(sub, "Тест 1.ts"))
		if err != nil {
			t.Fatal(err)
		}
		return string(data)
	}
	middle := strings.Repeat("middle\n", 12)
	original := "one\n" + middle + "end\n"
	write("Тест 1.ts", original)
	write("keep", "old")
	write("delete", "deleted\n")
	write("image.bin", "a\x00b")
	git("add", ".")
	initial, err := projectChanges(t.Context(), dir)
	if err != nil || len(initial) != 4 || initial[0].Version != "" {
		t.Fatal(initial, err)
	}
	git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "test")
	write("keep", "new")
	git("add", "project/keep")
	write("keep", "newer")
	write("image.bin", "c\x00d")
	index := func() string {
		t.Helper()
		out, err := gitReview(t.Context(), dir, "", "ls-files", "--stage", "-z")
		if err != nil || out == "" {
			t.Fatal("не удалось прочитать индекс Git", err)
		}
		return out
	}
	before := index()
	write("Тест 1.ts", "start\n"+middle+"finish\n")
	write("new", "test\n")
	if err := os.Remove(filepath.Join(sub, "delete")); err != nil {
		t.Fatal(err)
	}
	snapshot := func(root string) map[string]string {
		files, err := projectChanges(t.Context(), root)
		if err != nil {
			t.Fatal(err)
		}
		index := map[string]string{}
		for _, f := range files {
			index[f.Path] = f.Version
		}
		return index
	}
	files := snapshot(sub)
	version := files["Тест 1.ts"]
	if len(files) != 5 || version == "" || files["keep"] != "" || files["new"] != "" || files["image.bin"] != "" || files["delete"] == "" {
		t.Fatal(files)
	}
	if err := undoChange(t.Context(), sub, version, 2); !errors.Is(err, errStale) {
		t.Fatal("несуществующий участок", err)
	}
	if err := undoChange(t.Context(), sub, version, 1); err != nil {
		t.Fatal(err)
	}
	if read() != "start\n"+middle+"end\n" {
		t.Fatal(read())
	}
	if err := undoChange(t.Context(), sub, version, -1); !errors.Is(err, errStale) {
		t.Fatal(err)
	}
	root := snapshot(dir)
	if err := undoChange(t.Context(), dir, root["project/Тест 1.ts"], -1); err != nil || read() != original {
		t.Fatal(err, read())
	}
	if err := undoChange(t.Context(), dir, root["project/delete"], -1); err != nil {
		t.Fatal(err)
	}
	if len(snapshot(dir)) != 3 || before != index() {
		t.Fatal("неверный список после отката")
	}
	for path, want := range map[string]string{"new": "test\n", "keep": "newer", "image.bin": "c\x00d"} {
		data, err := os.ReadFile(filepath.Join(sub, path))
		if err != nil || string(data) != want {
			t.Fatalf("изменился файл %s: %v", path, err)
		}
	}
	if err := (&Accounts{}).UndoChange("", "x", 0, false); err != ErrRequest {
		t.Fatal(err)
	}
}
