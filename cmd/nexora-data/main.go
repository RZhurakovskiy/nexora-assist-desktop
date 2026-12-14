package main

import (
	"fmt"
	"github.com/RZhurakovskiy/nexora-assist-desktop/internal/profiles"
	"os"
)

func main() {
	if len(os.Args) != 3 || os.Args[1] != "inspect" {
		fmt.Fprintln(os.Stderr, "nexora-data inspect ROOT")
		os.Exit(2)
	}
	if err := inspect(os.Args[2]); err != nil {
		fmt.Fprintln(os.Stderr, "Не удалось проверить данные. Проверьте блокировку и целостность индекса.")
		os.Exit(1)
	}
}
func inspect(root string) error {
	if _, err := os.Stat(root); err != nil {
		return err
	}
	s, err := profiles.Open(root)
	if err != nil {
		return err
	}
	defer s.Close()
	fmt.Println("Индекс доступен")
	return nil
}
