// Команда устанавливает движок из поставки Rust a4757e4 рядом с бинарником Wails.
package main

import (
	"crypto/sha512"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"
)

const version = "0.177.4"

type bundle struct{ platform, target, sum string }

var packages = map[string]bundle{
	"windows": {"win32-x64", "x86_64-pc-windows-msvc", "0d8b300c6fffe45e84d7f6b9835eb2999579971e7fcdd862634b48306aa3da660e0f6fcb3b7ff29ae6ea8cffc715d31f62fdcbc77d2662bcfc171fd8b1c2fe76"},
	"linux":   {"linux-x64", "x86_64-unknown-linux-musl", "0d1bc20aa46de24ac3013cb17046151c79e20ac846912943380c995e9d003ded72f45dd91650e734a6529c656d41550f86347f879b7819e4fc8c2a7f9149df17"},
}

func main() {
	if err := install(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func install() error {
	b, ok := packages[runtime.GOOS]
	if !ok || runtime.GOARCH != "amd64" {
		return errors.New("поддерживаются Windows и Linux x64")
	}
	dir := filepath.Join("build", "bin")
	dest := filepath.Join(dir, "engine")
	if _, err := os.Lstat(dest); !errors.Is(err, os.ErrNotExist) {
		return errors.New("проверьте существующий каталог build/bin/engine")
	}
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	tmp, err := os.MkdirTemp(dir, ".codex-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	archive := filepath.Join(tmp, "codex.tgz")
	if err := download(b, archive); err != nil {
		return err
	}
	stage := filepath.Join(tmp, "engine")
	if err = os.Mkdir(stage, 0755); err != nil {
		return err
	}
	tar := exec.Command("tar", "-xzf", archive, "-C", stage, "--strip-components", "3", "package/vendor/"+b.target)
	tar.Stderr = os.Stderr
	if err = tar.Run(); err != nil {
		return err
	}
	binary := filepath.Join(stage, "bin", "codex")
	if runtime.GOOS == "windows" {
		binary += ".exe"
	} else {
		paths, err := filepath.Glob(filepath.Join(stage, "bin", "*"))
		if err != nil {
			return err
		}
		for _, path := range append(paths, filepath.Join(stage, "codex-path", "rg"), filepath.Join(stage, "codex-resources", "bwrap")) {
			if err = os.Chmod(path, 0755); err != nil {
				return err
			}
		}
	}
	check := exec.Command(binary, "--version")
	check.Stdout = os.Stdout
	if err = check.Run(); err != nil {
		return err
	}
	// После проверки версии Windows может ненадолго удерживать файл codex.exe.
	for attempt := 0; ; attempt++ {
		err = os.Rename(stage, dest)
		if runtime.GOOS != "windows" || !errors.Is(err, os.ErrPermission) || attempt >= 5 {
			return err
		}
		time.Sleep(100 * time.Millisecond << attempt)
	}
}
func download(b bundle, path string) error {
	client := http.Client{Timeout: 5 * time.Minute}
	r, err := client.Get("https://registry.npmjs.org/@openai/codex/-/codex-" + version + "-" + b.platform + ".tgz")
	if err != nil {
		return err
	}
	defer r.Body.Close()
	if r.StatusCode != http.StatusOK {
		return errors.New(r.Status)
	}
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	sum := sha512.New()
	_, err = io.Copy(io.MultiWriter(sum, f), io.LimitReader(r.Body, 512<<20))
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if fmt.Sprintf("%x", sum.Sum(nil)) != b.sum {
		return errors.New("контрольная сумма Codex не совпала")
	}
	return nil
}
