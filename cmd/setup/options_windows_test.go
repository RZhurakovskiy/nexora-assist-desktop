package main

import (
	"encoding/binary"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf16"
)

func TestLocalFolder(t *testing.T) {
	for _, path := range []string{
		"", `C:\`, `D:relative`, `\\server\share\Nexora`, `\\?\C:\Apps`,
		`C:\App:Nexora`, `C:\Apps\NUL`, `C:\bad \Nexora`, `C:\Apps\bad.`,
		"C:\\Apps\\line\nDesktop=1", `C:\Apps\bad"folder`, `C:\` + strings.Repeat("я", 198),
	} {
		if _, err := localFolder(path); err == nil {
			t.Errorf("accepted %q", path)
		}
	}
	got, err := localFolder(`D:\Программы\Nexora Assistant Desktop\`)
	if err != nil || got != `D:\Программы\Nexora Assistant Desktop` {
		t.Fatal(got, err)
	}
}

func TestSetupOptions(t *testing.T) {
	for _, all := range []bool{false, true} {
		s := &Setup{dir: t.TempDir()}
		target := filepath.Join(t.TempDir(), "Тест с пробелами")
		c := Selection{Path: target, Language: "ru", AllUsers: all, Desktop: !all}
		values := "AllUsers=0\r\nDesktop=1\r\nLanguage=1049"
		if all {
			c.Language = "en"
			values = "AllUsers=1\r\nDesktop=0\r\nLanguage=1033"
		}
		if err := s.Start(c); err != nil {
			t.Fatal(err)
		}
		data, err := os.ReadFile(filepath.Join(s.dir, "options.ini"))
		if err != nil {
			t.Fatal(err)
		}
		buf := make([]uint16, len(data)/2)
		if _, err = binary.Decode(data, binary.LittleEndian, buf); err != nil {
			t.Fatal(err)
		}
		want := "\ufeff[Setup]\r\nPath=" + target + "\r\n" + values + "\r\nTicket="
		if !strings.HasPrefix(string(utf16.Decode(buf)), want) || s.install.Load().ticket == "" {
			t.Fatal("invalid Unicode settings")
		}
		if _, err = os.Stat(filepath.Join(s.dir, "begin")); err != nil || s.Start(c) == nil {
			t.Fatal("missing or duplicate start")
		}
		if err = os.WriteFile(filepath.Join(s.dir, "step"), []byte("100"), 0600); err != nil {
			t.Fatal(err)
		}
		if v := s.State(); v.Path != target || v.Percent != 100 || s.active.Load() {
			t.Fatal(v)
		}
	}
}

func TestSetupExistingFolders(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "keep.txt"), []byte("keep"), 0600); err != nil {
		t.Fatal(err)
	}
	s := &Setup{dir: t.TempDir()}
	c := Selection{Path: dir, Language: "ru"}
	if err := s.Start(c); err == nil || err.Error() != "occupied" {
		t.Fatal("accepted a non-empty folder")
	}
	s.initial.Current = Target{Path: dir, Registered: true}
	for _, req := range []Selection{
		{Path: dir, Language: "ru", AllUsers: true},
		{Path: t.TempDir(), Language: "ru"},
		{Path: dir, Language: "fr"},
	} {
		if s.Start(req) == nil {
			t.Fatal("accepted an invalid update", req)
		}
	}
	if _, err := os.Stat(filepath.Join(s.dir, "begin")); !os.IsNotExist(err) || s.active.Load() {
		t.Fatal("failed validation must not start setup")
	}
	if err := s.Start(c); err != nil {
		t.Fatal("failed to reuse registered path", err)
	}
}

func TestPortableIgnoresSetupOptions(t *testing.T) {
	s := &Setup{dir: t.TempDir(), initial: State{Portable: true, Path: "temporary"}}
	if err := s.Start(Selection{AllUsers: true, Desktop: true}); err != nil {
		t.Fatal(err)
	}
	if s.State().Path != "temporary" || s.install.Load() != nil {
		t.Fatal("portable path changed")
	}
	if _, err := os.Stat(filepath.Join(s.dir, "options.ini")); !os.IsNotExist(err) {
		t.Fatal("portable should not write setup options")
	}
}
