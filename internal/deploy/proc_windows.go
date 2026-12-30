//go:build windows

package deploy

import (
	"os/exec"
	"strconv"
	"strings"
	"syscall"
)

// prepareCommand 让本地子进程不弹出控制台窗口。
func prepareCommand(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
}

// shellCommand 返回 Windows 下执行本地命令的解释器与参数。
func shellCommand(command string) (string, []string) {
	return "cmd.exe", []string{"/C", command}
}

// augmentEnv 在 Windows 下无需额外处理环境变量。
func augmentEnv(env []string) []string {
	return env
}

// envKey 在 Windows 下环境变量名不区分大小写，统一转为大写比较。
func envKey(name string) string {
	return strings.ToUpper(name)
}

// killProcessTree 结束子进程及其派生的进程树。
func killProcessTree(pid int) {
	kill := exec.Command("taskkill", "/T", "/F", "/PID", strconv.Itoa(pid))
	prepareCommand(kill)
	_ = kill.Run()
}
