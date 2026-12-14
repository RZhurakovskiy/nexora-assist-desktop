package profiles

import (
	"golang.org/x/sys/unix"
	"os"
)

func available(root string) (uint64, error) {
	var stat unix.Statfs_t
	err := unix.Statfs(root, &stat)
	return stat.Bavail * uint64(stat.Bsize), err
}
func syncDirectory(root string) error {
	dir, err := os.Open(root)
	if err != nil {
		return err
	}
	defer dir.Close()
	return dir.Sync()
}
