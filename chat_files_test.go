package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestChatFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "Беседа.txt")
	for _, text := range []string{"Старый текст", "Вы\nПривет!\n"} {
		if err := writeChat(path, text); err != nil {
			t.Fatal(err)
		}
		if got, err := os.ReadFile(path); err != nil || string(got) != text {
			t.Fatal(err, string(got))
		}
	}
	if err := writeChat(dir, "текст"); err == nil {
		t.Fatal("ожидалась ошибка")
	}
	if ok, err := (&ChatFiles{}).Save("png", "bm90IGFuIGltYWdl"); ok || err == nil {
		t.Fatal("файл не является изображением")
	}
	if ok, err := (&ChatFiles{}).Save("exe", ""); ok || err == nil {
		t.Fatal("неверный формат")
	}
}
