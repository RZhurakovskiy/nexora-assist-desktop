package codex

import (
	"golang.org/x/sys/windows"
	"os/exec"
	"syscall"
)

func hideGit(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_NO_WINDOW}
}

func configure(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_NO_WINDOW}
	cmd.Args = append(cmd.Args, "-c", `windows.sandbox="unelevated"`)
}
