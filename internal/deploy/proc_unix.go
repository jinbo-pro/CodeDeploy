//go:build !windows

package deploy

import (
	"os"
	"os/exec"
	"runtime"
	"syscall"
)

// prepareCommand 为子进程创建独立进程组，取消时可连同派生的子进程一起结束。
func prepareCommand(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
}

// shellCommand 返回 Unix 下执行本地命令的 Shell 与参数。
// macOS 桌面应用启动时 PATH 通常较精简，使用登录 Shell 加载用户环境（如 Homebrew）。
func shellCommand(command string) (string, []string) {
	shell := os.Getenv("SHELL")
	if shell == "" {
		if runtime.GOOS == "darwin" {
			shell = "/bin/zsh"
		} else {
			shell = "/bin/sh"
		}
	}
	if runtime.GOOS == "darwin" {
		return shell, []string{"-lc", command}
	}
	return shell, []string{"-c", command}
}

// envKey 在 Unix 下环境变量名区分大小写，保持原样。
func envKey(name string) string {
	return name
}

// killProcessTree 结束子进程所在的整个进程组。
func killProcessTree(pid int) {
	if pgid, err := syscall.Getpgid(pid); err == nil {
		_ = syscall.Kill(-pgid, syscall.SIGTERM)
		_ = syscall.Kill(-pgid, syscall.SIGKILL)
		return
	}
	_ = syscall.Kill(pid, syscall.SIGKILL)
}
