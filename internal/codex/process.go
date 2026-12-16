// Package codex управляет отдельным App Server на каждый открытый профиль.
package codex

import (
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
)

var ErrEngine = errors.New("Не удалось запустить Codex. Проверьте каталог engine рядом с приложением.")
var ErrDisconnected = errors.New("Связь с Codex потеряна. Переподключите профиль.")

type Config struct {
	Engine, Home, Directory string
}

// Для песочницы Windows каталог с коротким именем и его полный путь должны совпадать.
func sandboxPath(path string) string {
	if runtime.GOOS == "windows" && strings.Contains(path, "~") {
		if full, err := filepath.EvalSymlinks(path); err == nil {
			return full
		}
	}
	return path
}

func environment(dir, home string) []string {
	var env []string
	for _, pair := range os.Environ() {
		key, _, _ := strings.Cut(strings.ToUpper(pair), "=")
		if key == "PATH" || strings.HasPrefix(key, "CODEX_") || strings.HasPrefix(key, "OPENAI_") || strings.HasPrefix(key, "CHATGPT_") {
			continue
		}
		if runtime.GOOS == "windows" && (key == "TEMP" || key == "TMP") {
			_, value, _ := strings.Cut(pair, "=")
			pair = key + "=" + sandboxPath(value)
		}
		env = append(env, pair)
	}
	path := strings.Join([]string{filepath.Join(dir, "codex-path"), filepath.Join(dir, "bin"), os.Getenv("PATH")}, string(os.PathListSeparator))
	return append(env, "CODEX_HOME="+home, "PATH="+path)
}

type process struct {
	cmd    *exec.Cmd
	input  io.WriteCloser
	output io.ReadCloser
	exited chan struct{}
	once   sync.Once
}

func spawn(c Config) (*process, error) {
	if c.Engine == "" {
		exe, err := os.Executable()
		if err != nil {
			return nil, ErrEngine
		}
		c.Engine = filepath.Join(filepath.Dir(exe), "engine")
	}
	for _, path := range []string{c.Engine, c.Home, c.Directory} {
		if !filepath.IsAbs(path) {
			return nil, ErrEngine
		}
	}
	bin := "codex"
	if runtime.GOOS == "windows" {
		bin += ".exe"
	}
	binary := filepath.Join(c.Engine, "bin", bin)
	if _, err := os.Stat(binary); err != nil {
		return nil, ErrEngine
	}
	for _, path := range []string{c.Home, c.Directory} {
		if err := os.MkdirAll(path, 0700); err != nil {
			return nil, ErrEngine
		}
	}
	cmd := exec.Command(binary, "app-server", "--stdio",
		"-c", `cli_auth_credentials_store="keyring"`,
		"-c", "features.default_mode_request_user_input=true")
	cmd.Env = environment(c.Engine, sandboxPath(c.Home))
	cmd.Dir = sandboxPath(c.Directory)
	configure(cmd)
	in, err := cmd.StdinPipe()
	if err != nil {
		return nil, ErrEngine
	}
	// Отдельная труба позволяет дочитать последние ответы после Wait.
	out, writer, err := os.Pipe()
	if err != nil {
		in.Close()
		return nil, ErrEngine
	}
	cmd.Stdout = writer
	err = cmd.Start()
	writer.Close()
	if err != nil {
		in.Close()
		out.Close()
		return nil, ErrEngine
	}
	p := &process{cmd: cmd, input: in, output: out, exited: make(chan struct{})}
	go func() { cmd.Wait(); close(p.exited) }()
	return p, nil
}
func (p *process) close() {
	p.once.Do(func() {
		p.cmd.Process.Kill()
		p.input.Close()
		p.output.Close()
		<-p.exited
	})
}
