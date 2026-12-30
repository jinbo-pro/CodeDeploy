//go:build !windows

package deploy

import (
	"context"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"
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

var (
	loginPathOnce  sync.Once
	loginPathCache string
)

// loginShellPath 在 macOS 上通过交互式登录 Shell 获取用户完整 PATH。
// GUI 启动的应用 PATH 通常只有系统目录，而 nvm、Homebrew 等常写在 ~/.zshrc 中，
// 仅用登录 Shell（-l）不会加载 .zshrc，因此这里用 -ilc 一次性采集 PATH 并缓存。
func loginShellPath() string {
	if runtime.GOOS != "darwin" {
		return ""
	}
	loginPathOnce.Do(func() {
		shell := os.Getenv("SHELL")
		if shell == "" {
			shell = "/bin/zsh"
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		const startMarker = "__CODEDEPLOY_PATH_START__"
		const endMarker = "__CODEDEPLOY_PATH_END__"
		out, err := exec.CommandContext(ctx, shell, "-ilc", "printf '"+startMarker+"%s"+endMarker+"' \"$PATH\"").Output()
		if err != nil {
			return
		}
		text := string(out)
		start := strings.Index(text, startMarker)
		if start < 0 {
			return
		}
		rest := text[start+len(startMarker):]
		end := strings.Index(rest, endMarker)
		if end < 0 {
			return
		}
		loginPathCache = strings.TrimSpace(rest[:end])
	})
	return loginPathCache
}

// augmentEnv 将登录 Shell 的 PATH 追加到环境变量中，供本地命令查找用户安装的工具。
func augmentEnv(env []string) []string {
	loginPath := loginShellPath()
	if loginPath == "" {
		return env
	}
	for i, entry := range env {
		if strings.HasPrefix(entry, "PATH=") {
			env[i] = entry + string(os.PathListSeparator) + loginPath
			return env
		}
	}
	return append(env, "PATH="+loginPath)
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
