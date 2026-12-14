package profiles

import (
	"golang.org/x/sys/windows"
	"path/filepath"
)

func available(root string) (uint64, error) {
	abs, err := filepath.Abs(root)
	if err != nil {
		return 0, err
	}
	name, err := windows.UTF16PtrFromString(abs)
	if err != nil {
		return 0, err
	}
	var free uint64
	err = windows.GetDiskFreeSpaceEx(name, &free, nil, nil)
	return free, err
}

// На Windows сбрасываем буферы файла до замены.
func syncDirectory(string) error { return nil }
