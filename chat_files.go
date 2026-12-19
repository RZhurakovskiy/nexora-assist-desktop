package main

import (
	"context"
	"encoding/base64"
	"errors"
	"github.com/wailsapp/wails/v2/pkg/runtime"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type ChatFiles struct{ ctx context.Context }

func (c *ChatFiles) Save(format, data string) (bool, error) {
	title := "Скачать чат"
	if format == "mp4" || format == "webm" {
		title = "Сохранить видео"
		if len(data) > 64<<20 {
			return false, errors.New("слишком большой файл")
		}
		raw, err := base64.StdEncoding.DecodeString(data)
		if err != nil || http.DetectContentType(raw) != "video/"+format {
			return false, errors.New("неверный формат видео")
		}
		data = string(raw)
	} else if format == "png" || format == "jpeg" || format == "webp" {
		title = "Сохранить изображение"
		if len(data) > 64<<20 {
			return false, errors.New("слишком большой файл")
		}
		raw, err := base64.StdEncoding.DecodeString(data)
		if err != nil || http.DetectContentType(raw) != "image/"+format {
			return false, errors.New("неверный формат изображения")
		}
		data = string(raw)
	} else if format != "txt" && format != "json" {
		return false, errors.New("неизвестный формат")
	}
	path, err := runtime.SaveFileDialog(c.ctx, runtime.SaveDialogOptions{
		Title: title, DefaultFilename: "Nexora-" + time.Now().Format("2006-01-02-150405") + "." + format,
		Filters: []runtime.FileFilter{{DisplayName: strings.ToUpper(format), Pattern: "*." + format}},
	})
	if err != nil || path == "" {
		return false, err
	}
	if filepath.Ext(path) == "" {
		path += "." + format
		if _, err = os.Lstat(path); !os.IsNotExist(err) {
			return false, errors.New("выберите другое имя файла")
		}
	}
	if !strings.EqualFold(filepath.Ext(path), "."+format) {
		return false, errors.New("проверьте расширение файла")
	}
	err = writeChat(path, data)
	return err == nil, err
}

// Сохраняем предыдущий файл, если запись прервётся.
func writeChat(path, data string) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".nexora-chat-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.WriteString(data)
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), path)
}
