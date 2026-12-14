package profiles

import (
	"errors"
	"testing"
)

func TestLock(t *testing.T) {
	root := interrupted(t)
	first, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Open(root); !errors.Is(err, ErrBusy) {
		t.Fatal("second open", err)
	}
	first.Close()
	next, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	next.Close()
	put(t, root, "profiles.json", fixture(t, "broken.txt"))
	if _, err := Open(root); !errors.Is(err, ErrIndex) {
		t.Fatal(err)
	}
	f, err := acquire(root)
	if err != nil {
		t.Fatal(err)
	}
	f.Close()
}
