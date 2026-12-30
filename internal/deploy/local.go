package deploy

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
)

// LineHandler 接收一行输出；stream 为 stdout / stderr。
type LineHandler func(stream string, text string)

// ExpandHome 将路径开头的 ~ 展开为当前用户主目录。
func ExpandHome(p string) string {
	p = strings.TrimSpace(p)
	if p != "~" && !strings.HasPrefix(p, "~/") && !strings.HasPrefix(p, `~\`) {
		return p
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return p
	}
	if len(p) == 1 {
		return home
	}
	return filepath.Join(home, p[2:])
}

// BuildEnv 将用户环境变量合并到系统环境：PATH 追加，其余同名覆盖。
func BuildEnv(extra map[string]string) []string {
	base := os.Environ()
	if len(extra) == 0 {
		return base
	}
	result := make([]string, 0, len(base)+len(extra))
	existingPath := ""
	lower := make(map[string]int, len(base))
	for _, entry := range base {
		idx := strings.Index(entry, "=")
		if idx < 0 {
			result = append(result, entry)
			continue
		}
		key := envKey(entry[:idx])
		if key == "PATH" {
			existingPath = entry[idx+1:]
		}
		lower[key] = len(result)
		result = append(result, entry)
	}
	for k, v := range extra {
		key := envKey(k)
		if key == "PATH" {
			if existingPath != "" {
				v = existingPath + string(os.PathListSeparator) + v
			}
		}
		line := k + "=" + v
		if idx, ok := lower[key]; ok {
			result[idx] = line
		} else {
			lower[key] = len(result)
			result = append(result, line)
		}
	}
	return result
}

// RunLocalCommand 执行本地命令并流式回调输出：
// Windows 通过 cmd.exe /C，macOS/Linux 通过用户 Shell。
func RunLocalCommand(ctx context.Context, command, cwd string, env map[string]string, onLine LineHandler) error {
	command = strings.TrimSpace(command)
	if command == "" {
		return nil
	}
	shell, args := shellCommand(command)
	cmd := exec.CommandContext(ctx, shell, args...)
	if cwd != "" {
		cmd.Dir = cwd
	}
	cmd.Env = augmentEnv(BuildEnv(env))
	// 平台相关的进程属性（Windows 隐藏控制台窗口，Unix 独立进程组）。
	prepareCommand(cmd)
	cmd.Cancel = func() error {
		if cmd.Process == nil {
			return nil
		}
		killProcessTree(cmd.Process.Pid)
		return cmd.Process.Kill()
	}

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return fmt.Errorf("创建标准输出管道失败：%w", err)
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return fmt.Errorf("创建标准错误管道失败：%w", err)
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("启动本地命令失败：%w", err)
	}

	var wg sync.WaitGroup
	scan := func(reader io.Reader, stream string) {
		defer wg.Done()
		buf := bufio.NewReaderSize(reader, 64*1024)
		for {
			line, err := buf.ReadString('\n')
			text := strings.TrimRight(line, "\r\n")
			if text != "" && onLine != nil {
				onLine(stream, text)
			}
			if err != nil {
				return
			}
		}
	}
	wg.Add(2)
	go scan(stdout, "stdout")
	go scan(stderr, "stderr")
	wg.Wait()

	err = cmd.Wait()
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			return fmt.Errorf("本地命令执行失败（退出码 %d）：%s", exitErr.ExitCode(), command)
		}
		return fmt.Errorf("本地命令执行失败：%w", err)
	}
	return nil
}
