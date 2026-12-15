package codex

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
)

func configure(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Pdeathsig: syscall.SIGKILL} }

func hideGit(cmd *exec.Cmd) { configure(cmd) }
func desktopDir() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	config, _ := os.UserConfigDir()
	data, _ := os.ReadFile(filepath.Join(config, "user-dirs.dirs"))
	for _, line := range strings.Split(string(data), "\n") {
		if value, ok := strings.CutPrefix(line, "XDG_DESKTOP_DIR="); ok {
			dir := strings.Replace(strings.Trim(value, "\""), "$HOME", home, 1)
			if filepath.IsAbs(dir) && filepath.Clean(dir) != home {
				return dir
			}
		}
	}
	return filepath.Join(home, "Desktop")
}
