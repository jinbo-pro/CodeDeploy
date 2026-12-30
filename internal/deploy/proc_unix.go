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
// macOS 桌面应用启动时 PATH 通常较精简，使用登录 Shell 加载用户环境（如 Homebrew）；
// zsh 额外使用交互式登录 Shell（-ilc）以加载 ~/.zshrc 中的 nvm 等函数与别名。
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
		if strings.HasSuffix(shell, "zsh") {
			return shell, []string{"-ilc", command}
		}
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
		if p := captureShellPath(shell, "-ilc"); p != "" {
			loginPathCache = p
			return
		}
		if p := captureShellPath(shell, "-lc"); p != "" {
			loginPathCache = p
			return
		}
		loginPathCache = fallbackDarwinPath()
	})
	return loginPathCache
}

// captureShellPath 通过指定 Shell 参数执行 printenv PATH 并提取标记之间的内容。
// 使用 printenv 而非 "$PATH"，避免 fish 等 Shell 的变量展开差异。
func captureShellPath(shell, flag string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	const startMarker = "__CODEDEPLOY_PATH_START__"
	const endMarker = "__CODEDEPLOY_PATH_END__"
	script := "printf '" + startMarker + "'; printenv PATH; printf '" + endMarker + "'"
	out, err := exec.CommandContext(ctx, shell, flag, script).Output()
	if err != nil {
		return ""
	}
	text := string(out)
	start := strings.Index(text, startMarker)
	if start < 0 {
		return ""
	}
	rest := text[start+len(startMarker):]
	end := strings.Index(rest, endMarker)
	if end < 0 {
		return ""
	}
	return strings.TrimSpace(rest[:end])
}

// fallbackDarwinPath 在无法采集登录 Shell 环境时补充常见工具目录。
func fallbackDarwinPath() string {
	dirs := make([]string, 0, 2)
	for _, dir := range []string{"/opt/homebrew/bin", "/usr/local/bin"} {
		if info, err := os.Stat(dir); err == nil && info.IsDir() {
			dirs = append(dirs, dir)
		}
	}
	return strings.Join(dirs, string(os.PathListSeparator))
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
