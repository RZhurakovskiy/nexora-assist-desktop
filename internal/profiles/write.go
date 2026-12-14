package profiles

import (
	"bytes"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
)

const filename = "profiles.json"

var backupPattern = regexp.MustCompile("^profiles-[0-9a-f]{64}\\.bak$")
var ErrSpace = errors.New("недостаточно места для резервной копии и записи")

func backupName(data []byte) string { return fmt.Sprintf("profiles-%x.bak", sha256.Sum256(data)) }

func regular(path string) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, ErrIndex
	}
	return os.ReadFile(path)
}

// Сначала сбрасываем и перечитываем файл. Временный файл и цель на одном томе.
func publish(root, name string, data []byte, verify func([]byte) error) error {
	tmp, err := os.CreateTemp(root, ".nexora-*.tmp")
	if err != nil {
		return err
	}
	path := tmp.Name()
	defer os.Remove(path)
	_, err = tmp.Write(data)
	if err == nil {
		err = tmp.Sync()
	}
	if closeErr := tmp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	got, err := regular(path)
	if err != nil {
		return err
	}
	if !bytes.Equal(got, data) {
		return ErrIndex
	}
	if err := verify(got); err != nil {
		return err
	}
	if err := os.Rename(path, filepath.Join(root, name)); err != nil {
		return err
	}
	return syncDirectory(root)
}

type transaction struct {
	root string
	free func(string) (uint64, error)
}

func (tx transaction) replace(previous, next []byte) (string, error) {
	if bytes.Equal(previous, next) {
		return "", nil
	}
	if _, err := parse(tx.root, next); err != nil {
		return "", err
	}
	space, err := tx.free(tx.root)
	if err != nil {
		return "", err
	}
	if space < uint64(len(previous))+uint64(len(next))+65536 {
		return "", ErrSpace
	}
	backup := ""
	if previous != nil {
		backup = backupName(previous)
		existing, err := regular(filepath.Join(tx.root, backup))
		switch {
		case errors.Is(err, os.ErrNotExist):
			err = publish(tx.root, backup, previous, func(b []byte) error {
				if backupName(b) != backup {
					return ErrIndex
				}
				return nil
			})
			if err != nil {
				return "", err
			}
		case err != nil:
			return "", err
		case !bytes.Equal(existing, previous):
			return "", ErrIndex
		}
	}
	err = publish(tx.root, filename, next, func(data []byte) error {
		_, err := parse(tx.root, data)
		return err
	})
	return backup, err
}

// Restore принимает только имя локальной копии и сохраняет даже повреждённый оригинал.
func Restore(root, name string) (string, error) {
	if !backupPattern.MatchString(name) {
		return "", ErrIndex
	}
	f, err := acquire(root)
	if err != nil {
		return "", err
	}
	defer f.Close()
	data, err := regular(filepath.Join(root, name))
	if err != nil || backupName(data) != name {
		return "", ErrIndex
	}
	old, err := regular(filepath.Join(root, filename))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return "", err
	}
	return (transaction{root, available}).replace(old, data)
}
