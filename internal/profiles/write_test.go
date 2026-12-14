package profiles

import (
	"bytes"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestInterruptedProcess(t *testing.T) {
	if root := os.Getenv("NEXORA_TEST_INTERRUPT"); root != "" {
		publish(root, filename, fixture(t, "rust.json"), func([]byte) error {
			os.Exit(42)
			return nil
		})
		t.Fatal("expected interruption")
	}
	root := interrupted(t)
	cmd := exec.Command(os.Args[0], "-test.run=^TestInterruptedProcess$")
	cmd.Env = append(os.Environ(), "NEXORA_TEST_INTERRUPT="+root)
	var stopped *exec.ExitError
	if !errors.As(cmd.Run(), &stopped) || stopped.ExitCode() != 42 {
		t.Fatal("child did not reach replacement")
	}
	expectFile(t, root, filename, fixture(t, "current.json"))
	s, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	s.Close()
}

func expectFile(t *testing.T, root, name string, want []byte) {
	t.Helper()
	got, err := regular(filepath.Join(root, name))
	if err != nil || !bytes.Equal(got, want) {
		t.Fatal(name, err)
	}
}
func TestRecovery(t *testing.T) {
	root := interrupted(t)
	old, next := fixture(t, "current.json"), fixture(t, "rust.json")
	tx := transaction{root, func(string) (uint64, error) { return 1, nil }}
	if _, err := tx.replace(old, next); !errors.Is(err, ErrSpace) {
		t.Fatal(err)
	}
	expectFile(t, root, filename, old)
	err := publish(root, filename, next, func([]byte) error { return errors.New("stop") })
	if err == nil {
		t.Fatal("interruption")
	}
	expectFile(t, root, filename, old)
	tx.free = available
	name, err := tx.replace(old, next)
	if err != nil {
		t.Fatal(err)
	}
	expectFile(t, root, name, old)
	expectFile(t, root, filename, next)
	broken := fixture(t, "broken.txt")
	put(t, root, filename, broken)
	saved, err := Restore(root, name)
	if err != nil {
		t.Fatal(err)
	}
	expectFile(t, root, saved, broken)
	expectFile(t, root, filename, old)
	if err := os.Remove(filepath.Join(root, filename)); err != nil {
		t.Fatal(err)
	}
	if _, err := Restore(root, name); err != nil {
		t.Fatal(err)
	}
	expectFile(t, root, filename, old)
	put(t, root, name, next)
	if _, err := Restore(root, name); err == nil {
		t.Fatal("checksum")
	}
	expectFile(t, root, filename, old)
	expectFile(t, root, "profiles.new", broken)
}
