// Package engine устанавливает один и тот же пакет Codex в CI и в клиенте.
package engine

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/sha512"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const Bundled = "0.177.4"

type bundle struct{ platform, target, sum string }

var packages = map[string]bundle{
	"windows": {"win32-x64", "x86_64-pc-windows-msvc", "0d8b300c6fffe45e84d7f6b9835eb2999579971e7fcdd862634b48306aa3da660e0f6fcb3b7ff29ae6ea8cffc715d31f62fdcbc77d2662bcfc171fd8b1c2fe76"},
	"linux":   {"linux-x64", "x86_64-unknown-linux-musl", "0d1bc20aa46de24ac3013cb17046151c79e20ac846912943380c995e9d003ded72f45dd91650e734a6529c656d41550f86347f879b7819e4fc8c2a7f9149df17"},
}

const registry = "https://registry.npmjs.org/@openai/codex/"

var stable = regexp.MustCompile(`^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$`)

func Valid(s string) bool { return stable.MatchString(s) }
func Newer(a, b string) bool {
	if !Valid(a) || !Valid(b) {
		return false
	}
	left, right := strings.Split(a, "."), strings.Split(b, ".")
	for i, s := range left {
		x, _ := strconv.Atoi(s)
		y, _ := strconv.Atoi(right[i])
		if x != y {
			return x > y
		}
	}
	return false
}
func BundledSum() string { return packages[runtime.GOOS].sum }
func Client() *http.Client {
	return &http.Client{Timeout: 8 * time.Minute, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}
func get(ctx context.Context, c *http.Client, url string) (io.ReadCloser, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Nexora-Assist-Updates")
	resp, err := c.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	return resp.Body, nil
}
func ReadJSON(ctx context.Context, c *http.Client, url string, v any) error {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	r, err := get(ctx, c, url)
	if err != nil {
		return err
	}
	defer r.Close()
	const max = 4 << 20
	data, err := io.ReadAll(io.LimitReader(r, max+1))
	if err != nil {
		return err
	}
	if len(data) > max {
		return errors.New("слишком большой ответ")
	}
	return json.Unmarshal(data, v)
}
func Latest(ctx context.Context, c *http.Client) (string, error) {
	var p struct{ Version string }
	if err := ReadJSON(ctx, c, registry+"latest", &p); err != nil {
		return "", err
	}
	if !Valid(p.Version) {
		return "", errors.New("неверная версия Codex")
	}
	return p.Version, nil
}

// Только для подготовки кандидата в CI. Клиент сверяется с опубликованной суммой.
func CandidateSum(ctx context.Context, c *http.Client, v string) (string, error) {
	if !Valid(v) {
		return "", errors.New("неверная версия Codex")
	}
	name := v + "-" + packages[runtime.GOOS].platform
	var p struct {
		Version string
		Dist    struct{ Integrity string }
	}
	if err := ReadJSON(ctx, c, registry+name, &p); err != nil {
		return "", err
	}
	raw, ok := strings.CutPrefix(p.Dist.Integrity, "sha512-")
	sum, err := base64.StdEncoding.DecodeString(raw)
	if p.Version != name || !ok || err != nil || len(sum) != sha512.Size {
		return "", errors.New("неверная сумма npm")
	}
	return hex.EncodeToString(sum), nil
}

func Install(ctx context.Context, c *http.Client, dir, v, sum string) error {
	b, ok := packages[runtime.GOOS]
	if !ok || runtime.GOARCH != "amd64" || !Valid(v) || len(sum) != 128 {
		return errors.New("неподдерживаемая версия или платформа")
	}
	if _, err := os.Lstat(dir); !errors.Is(err, os.ErrNotExist) {
		return errors.New("каталог движка уже существует или недоступен")
	}
	base := filepath.Dir(dir)
	if err := os.MkdirAll(base, 0700); err != nil {
		return err
	}
	tmp, err := os.MkdirTemp(base, ".candidate-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	r, err := get(ctx, c, registry+"-/codex-"+v+"-"+b.platform+".tgz")
	if err != nil {
		return err
	}
	defer r.Close()
	f, err := os.Create(filepath.Join(tmp, "archive.tgz"))
	if err != nil {
		return err
	}
	defer f.Close()
	h := sha512.New()
	const max = 512 << 20
	n, err := io.Copy(io.MultiWriter(f, h), io.LimitReader(r, max+1))
	if err != nil {
		return err
	}
	if n > max || hex.EncodeToString(h.Sum(nil)) != sum {
		return errors.New("контрольная сумма Codex не совпала")
	}
	if _, err = f.Seek(0, 0); err != nil {
		return err
	}
	stage := filepath.Join(tmp, "engine")
	if err = unpack(ctx, f, stage, b.target); err != nil {
		return err
	}
	if Version(stage) != v {
		return errors.New("неверное содержимое пакета Codex")
	}
	if err = ctx.Err(); err != nil {
		return err
	}
	return os.Rename(stage, dir)
}
func Version(dir string) string {
	var p struct{ Version, Target, Entrypoint string }
	b := packages[runtime.GOOS]
	name := "bin/codex"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	data, err := os.ReadFile(filepath.Join(dir, "codex-package.json"))
	if err != nil || json.Unmarshal(data, &p) != nil || p.Target != b.target || p.Entrypoint != name || !Valid(p.Version) {
		return ""
	}
	info, err := os.Lstat(filepath.Join(dir, name))
	if err != nil || !info.Mode().IsRegular() || info.Size() == 0 {
		return ""
	}
	return p.Version
}
func unpack(ctx context.Context, r io.Reader, dir, target string) error {
	z, err := gzip.NewReader(r)
	if err != nil {
		return err
	}
	defer z.Close()
	if err = os.Mkdir(dir, 0700); err != nil {
		return err
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return err
	}
	defer root.Close()
	const max = 1200 << 20
	tr := tar.NewReader(io.LimitReader(z, max))
	for count := 0; count < 8192; count++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		h, err := tr.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		name, ok := strings.CutPrefix(h.Name, "package/vendor/"+target+"/")
		if !ok || name == "" {
			continue
		}
		name = strings.TrimSuffix(name, "/")
		if !filepath.IsLocal(name) || strings.ContainsAny(name, "\\:") || name != path.Clean(name) || name == "." {
			return errors.New("неверный путь в архиве")
		}
		if h.Typeflag == tar.TypeDir {
			if err := root.MkdirAll(name, 0700); err != nil {
				return err
			}
			continue
		}
		if h.Typeflag != tar.TypeReg {
			return errors.New("неожиданный тип файла в архиве")
		}
		if err := root.MkdirAll(path.Dir(name), 0700); err != nil {
			return err
		}
		mode := os.FileMode(0600)
		if strings.HasPrefix(name, "bin/") || name == "codex-path/rg" || name == "codex-resources/bwrap" || h.Mode&0111 != 0 {
			mode = 0700
		}
		out, err := root.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
		if err != nil {
			return err
		}
		_, err = io.Copy(out, tr)
		closed := out.Close()
		if err != nil {
			return err
		}
		if closed != nil {
			return closed
		}
	}
	return errors.New("слишком много файлов в архиве")
}
