package deploy

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"regexp"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
)

const (
	connectTimeout     = 15 * time.Second
	defaultCmdTimeout  = 30 * time.Minute
	restartSilenceWait = 3 * time.Second
	restartExitMarker  = "__CODEDEPLOY_RESTART_EXIT__:"
)

// DialSSH 建立 SSH 连接（密码或私钥认证）。
func DialSSH(target SSHTarget) (*ssh.Client, error) {
	if strings.TrimSpace(target.Host) == "" {
		return nil, errors.New("服务器地址不能为空")
	}
	port := target.Port
	if port <= 0 {
		port = 22
	}
	if strings.TrimSpace(target.Username) == "" {
		return nil, errors.New("服务器用户名不能为空")
	}
	var auth []ssh.AuthMethod
	switch target.AuthType {
	case "privateKey":
		key := []byte(target.PrivateKey)
		var signer ssh.Signer
		var err error
		if target.Passphrase != "" {
			signer, err = ssh.ParsePrivateKeyWithPassphrase(key, []byte(target.Passphrase))
		} else {
			signer, err = ssh.ParsePrivateKey(key)
		}
		if err != nil {
			return nil, fmt.Errorf("私钥解析失败：%w", err)
		}
		auth = append(auth, ssh.PublicKeys(signer))
	case "password":
		if target.Password == "" {
			return nil, errors.New("服务器密码不能为空")
		}
		auth = append(auth, ssh.Password(target.Password))
	default:
		return nil, fmt.Errorf("不支持的认证方式：%s", target.AuthType)
	}

	config := &ssh.ClientConfig{
		User:            target.Username,
		Auth:            auth,
		HostKeyCallback: ssh.InsecureIgnoreHostKey(),
		Timeout:         connectTimeout,
	}
	addr := net.JoinHostPort(target.Host, fmt.Sprintf("%d", port))
	conn, err := net.DialTimeout("tcp", addr, connectTimeout)
	if err != nil {
		return nil, fmt.Errorf("连接服务器失败（%s）：%w", addr, err)
	}
	_ = conn.SetDeadline(time.Now().Add(connectTimeout))
	c, chans, reqs, err := ssh.NewClientConn(conn, addr, config)
	if err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("SSH 认证失败（%s@%s）：%w", target.Username, addr, err)
	}
	_ = conn.SetDeadline(time.Time{})
	return ssh.NewClient(c, chans, reqs), nil
}

// ExecOptions 控制远程命令执行。
type ExecOptions struct {
	Timeout      time.Duration
	AllowFailure bool
	OnLine       LineHandler
}

// ExecResult 返回远程命令退出码与完整输出。
type ExecResult struct {
	Code   int
	Output string
}

// ExecRemote 通过 SSH 执行命令并流式回调输出。
func ExecRemote(ctx context.Context, client *ssh.Client, command string, opts ExecOptions) (ExecResult, error) {
	result := ExecResult{}
	if client == nil {
		return result, errors.New("当前未连接服务器")
	}
	session, err := client.NewSession()
	if err != nil {
		return result, fmt.Errorf("创建 SSH 会话失败：%w", err)
	}
	defer session.Close()

	stdout, err := session.StdoutPipe()
	if err != nil {
		return result, fmt.Errorf("创建远程标准输出管道失败：%w", err)
	}
	stderr, err := session.StderrPipe()
	if err != nil {
		return result, fmt.Errorf("创建远程标准错误管道失败：%w", err)
	}
	if err := session.Start(command); err != nil {
		return result, fmt.Errorf("远程命令启动失败：%w", err)
	}

	timeout := opts.Timeout
	if timeout <= 0 {
		timeout = defaultCmdTimeout
	}
	timer := time.AfterFunc(timeout, func() {
		_ = session.Close()
	})
	defer timer.Stop()

	done := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			_ = session.Close()
		case <-done:
		}
	}()
	defer close(done)

	var mu sync.Mutex
	var output strings.Builder
	var wg sync.WaitGroup
	scan := func(reader io.Reader, stream string) {
		defer wg.Done()
		buf := bufio.NewReaderSize(reader, 64*1024)
		for {
			line, readErr := buf.ReadString('\n')
			text := strings.TrimRight(line, "\r\n")
			if text != "" {
				mu.Lock()
				output.WriteString(text)
				output.WriteString("\n")
				mu.Unlock()
				if opts.OnLine != nil {
					opts.OnLine(stream, text)
				}
			}
			if readErr != nil {
				return
			}
		}
	}
	wg.Add(2)
	go scan(stdout, "stdout")
	go scan(stderr, "stderr")
	wg.Wait()

	waitErr := session.Wait()
	if ctx.Err() != nil {
		return result, ctx.Err()
	}
	result.Output = output.String()
	if waitErr != nil {
		var exitErr *ssh.ExitError
		if errors.As(waitErr, &exitErr) {
			result.Code = exitErr.ExitStatus()
			if opts.AllowFailure {
				return result, nil
			}
			return result, fmt.Errorf("远程命令执行失败（退出码 %d）：%s", result.Code, command)
		}
		return result, fmt.Errorf("远程命令执行失败：%w", waitErr)
	}
	return result, nil
}

// TestSSHConnection 只做 SSH 登录认证。
func TestSSHConnection(target SSHTarget) error {
	client, err := DialSSH(target)
	if err != nil {
		return err
	}
	return client.Close()
}

// RestartJava 执行 Java 重启命令，支持 su root 提权。
func RestartJava(ctx context.Context, client *ssh.Client, target SSHTarget, jarDir, restartCommand string, elevate bool, onLine LineHandler) error {
	restartCommand = strings.TrimSpace(restartCommand)
	if restartCommand == "" {
		restartCommand = "./restart.sh"
	}
	if restartCommand == "./restart.sh" {
		restartCommand = "bash ./restart.sh"
	}
	command := fmt.Sprintf("cd %s && %s", quoteRemoteArg(jarDir), restartCommand)
	if !elevate || strings.EqualFold(strings.TrimSpace(target.Username), "root") {
		_, err := ExecRemote(ctx, client, command, ExecOptions{OnLine: onLine, Timeout: 30 * time.Minute})
		return err
	}
	if strings.TrimSpace(target.RootPassword) == "" {
		return errors.New("任务开启了提权切换 root，但所选服务器未配置 root 密码")
	}
	return restartAsRoot(ctx, client, target.RootPassword, command, onLine)
}

var ansiEscapeRe = regexp.MustCompile(`\x1b\[[0-9;?]*[ -/]*[@-~]`)

func stripANSI(s string) string {
	return ansiEscapeRe.ReplaceAllString(s, "")
}

// passwordPromptRe 匹配 su 的密码提示行（如 "Password: "、"密码："）。
var passwordPromptRe = regexp.MustCompile(`(?i)(password|passwd|密码|口令)[^:：\n]{0,32}[:：]\s*$`)

func looksLikePasswordPrompt(line string) bool {
	return passwordPromptRe.MatchString(line)
}

// lastNonEmptyLine 返回最近输出中最后一个非空行（去除 ANSI 控制序列）。
func lastNonEmptyLine(text string) string {
	text = stripANSI(text)
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		if line := strings.TrimSpace(lines[i]); line != "" {
			return line
		}
	}
	return ""
}

// restartAsRoot 通过 PTY 交互式 su root 执行重启命令。
func restartAsRoot(ctx context.Context, client *ssh.Client, rootPassword, command string, onLine LineHandler) error {
	session, err := client.NewSession()
	if err != nil {
		return fmt.Errorf("创建 SSH 会话失败：%w", err)
	}
	defer session.Close()

	modes := ssh.TerminalModes{ssh.ECHO: 0, ssh.TTY_OP_ISPEED: 14400, ssh.TTY_OP_OSPEED: 14400}
	if err := session.RequestPty("xterm", 40, 120, modes); err != nil {
		return fmt.Errorf("申请 PTY 失败：%w", err)
	}
	stdin, err := session.StdinPipe()
	if err != nil {
		return fmt.Errorf("创建远程标准输入管道失败：%w", err)
	}
	stdout, err := session.StdoutPipe()
	if err != nil {
		return fmt.Errorf("创建远程标准输出管道失败：%w", err)
	}
	stderr, err := session.StderrPipe()
	if err != nil {
		return fmt.Errorf("创建远程标准错误管道失败：%w", err)
	}
	if err := session.Shell(); err != nil {
		return fmt.Errorf("启动远程 Shell 失败：%w", err)
	}

	// 按块读取输出：su 的密码提示符（如 "Password: "）末尾没有换行，按行读取会一直阻塞。
	chunks := make(chan string, 256)
	var wg sync.WaitGroup
	readPipe := func(reader io.Reader) {
		defer wg.Done()
		buf := make([]byte, 4096)
		for {
			n, readErr := reader.Read(buf)
			if n > 0 {
				chunks <- string(buf[:n])
			}
			if readErr != nil {
				return
			}
		}
	}
	wg.Add(2)
	go readPipe(stdout)
	go readPipe(stderr)
	defer func() {
		_ = session.Close()
		wg.Wait()
	}()

	// 等待 Shell 就绪后写入 su 命令。
	time.Sleep(200 * time.Millisecond)
	if _, err := io.WriteString(stdin, "su root\n"); err != nil {
		return fmt.Errorf("写入 su 命令失败：%w", err)
	}

	send := func(text string) error {
		_, err := io.WriteString(stdin, text)
		return err
	}

	var pending string // 尚未以换行结束的输出片段
	var recent string  // 最近输出，用于识别不带换行的提示符
	restartExitCode := -1
	emitLines := func(text string) {
		pending += text
		for {
			idx := strings.IndexByte(pending, '\n')
			if idx < 0 {
				break
			}
			line := strings.TrimRight(pending[:idx], "\r")
			pending = pending[idx+1:]
			if idx := strings.Index(line, restartExitMarker); idx >= 0 {
				var code int
				if _, err := fmt.Sscanf(line[idx+len(restartExitMarker):], "%d", &code); err == nil {
					restartExitCode = code
				}
				line = strings.TrimSpace(line[:idx])
			}
			if strings.TrimSpace(line) != "" && onLine != nil {
				onLine("stdout", line)
			}
		}
	}

	passwordSent := false
	shellReady := false
	commandSent := false
	lastOutput := time.Now()
	deadline := time.Now().Add(60 * time.Second)

	ticker := time.NewTicker(200 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			_ = send("exit\n")
			return ctx.Err()
		case <-ticker.C:
			if !commandSent && time.Now().After(deadline) {
				return errors.New("su root 提权超时，未检测到 root Shell")
			}
			if commandSent && time.Since(lastOutput) > restartSilenceWait {
				// 重启脚本可能在前台阻塞（如 java -jar 未后台化），静默后主动结束会话。
				_ = send("exit\n")
				if onLine != nil {
					onLine("system", "重启命令输出已静默，自动结束会话")
				}
				return nil
			}
		case chunk := <-chunks:
			lastOutput = time.Now()
			emitLines(chunk)
			if restartExitCode >= 0 {
				if restartExitCode != 0 {
					return fmt.Errorf("重启命令执行失败（退出码 %d）", restartExitCode)
				}
				return nil
			}
			recent += chunk
			if len(recent) > 8192 {
				recent = recent[len(recent)-8192:]
			}
			line := lastNonEmptyLine(recent)
			if line == "" {
				continue
			}
			if !passwordSent && looksLikePasswordPrompt(line) {
				passwordSent = true
				recent = ""
				if err := send(rootPassword + "\n"); err != nil {
					return fmt.Errorf("写入 root 密码失败：%w", err)
				}
				continue
			}
			if passwordSent && !shellReady {
				lower := strings.ToLower(stripANSI(recent))
				if strings.Contains(lower, "authentication failure") || strings.Contains(lower, "incorrect password") ||
					strings.Contains(lower, "password incorrect") || strings.Contains(lower, "su: permission denied") ||
					strings.Contains(lower, "failure") || strings.Contains(lower, "认证失败") || strings.Contains(lower, "密码错误") {
					return errors.New("su root 认证失败，请检查服务器 root 密码")
				}
			}
			if !shellReady && strings.HasSuffix(line, "#") {
				shellReady = true
				commandSent = true
				recent = ""
				statusCommand := command + "\n__codedeploy_status=$?; echo " + restartExitMarker + "$__codedeploy_status; exit $__codedeploy_status\n"
				if err := send(statusCommand); err != nil {
					return fmt.Errorf("写入重启命令失败：%w", err)
				}
				lastOutput = time.Now()
			}
		}
	}
}
