// Команда обслуживания запускается отдельно от приложения.
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"

	"github.com/RZhurakovskiy/nexora-assistant-desktop/internal/profiles"
)

func main() {
	args := os.Args[1:]
	var report any
	var err error
	switch {
	case len(args) == 2 && (args[0] == "inspect" || args[0] == "import"):
		report, err = profiles.Import(args[1], args[0] == "import")
	case len(args) == 3 && args[0] == "restore":
		var saved string
		saved, err = profiles.Restore(args[1], args[2])
		report = map[string]any{"restored": err == nil, "backup": saved}
	default:
		fmt.Fprintln(os.Stderr, "nexora-data inspect ROOT | import ROOT | restore ROOT BACKUP")
		os.Exit(2)
	}
	if err != nil {
		switch {
		case errors.Is(err, profiles.ErrBusy), errors.Is(err, profiles.ErrSpace), errors.Is(err, profiles.ErrIndex):
			fmt.Fprintln(os.Stderr, err)
		default:
			fmt.Fprintln(os.Stderr, "Не удалось обработать индекс. Проверьте каталог, права и наличие файла.")
		}
		os.Exit(1)
	}
	if err = json.NewEncoder(os.Stdout).Encode(report); err != nil {
		os.Exit(1)
	}
}
