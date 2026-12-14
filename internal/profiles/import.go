package profiles

import (
	"bytes"
	"encoding/json"
	"path/filepath"
)

// Report не содержит путей, имён, текста заметок или содержимого полей.
type Report struct {
	Profiles      int    `json:"profiles"`
	Dots          int    `json:"dots"`
	Notes         int    `json:"notes"`
	DefaultsAdded int    `json:"defaultsAdded"`
	Changed       bool   `json:"changed"`
	Backup        string `json:"backup,omitempty"`
}

func fields(value any) int {
	count := 0
	switch v := value.(type) {
	case object:
		count = len(v)
		for _, child := range v {
			count += fields(child)
		}
	case []any:
		for _, child := range v {
			count += fields(child)
		}
	}
	return count
}

// Import дополняет существующий индекс на месте. История и авторизация остаются в своих каталогах.
func Import(root string, apply bool) (Report, error) {
	var report Report
	f, err := acquire(root)
	if err != nil {
		return report, err
	}
	defer f.Close()
	raw, err := regular(filepath.Join(root, filename))
	if err != nil {
		return report, err
	}
	idx, err := parse(root, raw)
	if err != nil {
		return report, err
	}
	report.Profiles = len(idx.Profiles)
	report.Dots = idx.Dots
	report.Notes = idx.Notes
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	original, err := readValue(decoder, 0)
	if err != nil {
		return report, err
	}
	report.DefaultsAdded = fields(idx.data) - fields(original)
	report.Changed = report.DefaultsAdded > 0
	if !apply || !report.Changed {
		return report, nil
	}
	next, err := json.MarshalIndent(idx, "", "  ")
	if err != nil {
		return report, err
	}
	report.Backup, err = (transaction{root, available}).replace(raw, next)
	return report, err
}
