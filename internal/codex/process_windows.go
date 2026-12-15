package codex

import (
	"golang.org/x/sys/windows"
	"os/exec"
	"syscall"
)

func hideGit(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_NO_WINDOW}
}
func desktopDir() string {
	path, _ := windows.KnownFolderPath(windows.FOLDERID_Desktop, 0)
	return path
}

func configure(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_NO_WINDOW}
	cmd.Args = append(cmd.Args, "-c", `windows.sandbox="unelevated"`)
}
