package deploy

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
)

// EngineOptions 配置部署引擎。
type EngineOptions struct {
	Emit             func(name string, data any)
	Notify           func(title, body string)
	DefaultBackupDir string
	LogsDir          string
	TempDir          string
}

// Engine 管理部署运行态、日志与取消。
type Engine struct {
	opts         EngineOptions
	mu           sync.Mutex
	runs         map[string]context.CancelFunc
	workflowRuns map[string]*workflowRunHandle
	logMu        sync.Mutex
}

func NewEngine(opts EngineOptions) *Engine {
	return &Engine{
		opts:         opts,
		runs:         make(map[string]context.CancelFunc),
		workflowRuns: make(map[string]*workflowRunHandle),
	}
}

// CancelDeploy 取消指定运行。
func (e *Engine) CancelDeploy(runID string) error {
	e.mu.Lock()
	cancel, ok := e.runs[runID]
	e.mu.Unlock()
	if !ok {
		return errors.New("未找到正在运行的部署任务")
	}
	cancel()
	return nil
}

// RunDeploy 阻塞执行一次部署，过程通过事件推送。
func (e *Engine) RunDeploy(req DeployRequest) (DeployResult, error) {
	startedAt := time.Now()
	if strings.TrimSpace(req.RunID) == "" {
		req.RunID = fmt.Sprintf("run-%d", startedAt.UnixMilli())
	}
	if req.Type == "" {
		req.Type = "frontend"
	}
	if req.BackupMode == "" {
		req.BackupMode = "none"
	}
	req.ProjectPath = ExpandHome(req.ProjectPath)

	ctx, cancel := context.WithCancel(context.Background())
	e.mu.Lock()
	if _, exists := e.runs[req.RunID]; exists {
		e.mu.Unlock()
		cancel()
		return DeployResult{RunID: req.RunID, TaskID: req.TaskID, Status: "failed", Error: "该运行已在执行中"}, fmt.Errorf("该运行已在执行中")
	}
	e.runs[req.RunID] = cancel
	e.mu.Unlock()

	r := &runState{
		req:              req,
		engine:           e,
		startedAt:        startedAt,
		stepName:         "prepare",
		artifactPrepared: false,
	}
	defer func() {
		e.mu.Lock()
		delete(e.runs, req.RunID)
		e.mu.Unlock()
		cancel()
		if r.client != nil {
			_ = r.client.Close()
		}
		if r.tempDir != "" {
			_ = os.RemoveAll(r.tempDir)
		}
	}()

	e.emit("deploy:status", StatusEvent{
		RunID:     req.RunID,
		TaskID:    req.TaskID,
		Status:    "running",
		Step:      "prepare",
		StartedAt: startedAt.UnixMilli(),
	})
	r.log("info", "prepare", "system", fmt.Sprintf("开始%s：%s", map[bool]string{true: "连接测试", false: "部署"}[req.ConnectTest], req.TaskName))

	var runErr error
	switch {
	case req.ConnectTest:
		runErr = r.runConnectTest(ctx)
	case req.Hooks != nil:
		runErr = r.runHookPipeline(ctx)
	case req.Type == "java":
		runErr = r.runJavaPipeline(ctx)
	default:
		runErr = r.runFrontendPipeline(ctx)
	}

	endedAt := time.Now()
	result := DeployResult{
		RunID:         req.RunID,
		TaskID:        req.TaskID,
		StartedAt:     startedAt.UnixMilli(),
		EndedAt:       endedAt.UnixMilli(),
		DurationMs:    endedAt.Sub(startedAt).Milliseconds(),
		BackupVersion: r.backupVersion,
		BackupPath:    r.backupPath,
		BackupSize:    r.backupSize,
		ArtifactName:  r.artifactName,
	}
	if runErr == nil {
		result.Status = "success"
		r.log("success", r.stepName, "system", fmt.Sprintf("%s完成，耗时 %.1fs",
			map[bool]string{true: "连接测试", false: "部署"}[req.ConnectTest], endedAt.Sub(startedAt).Seconds()))
	} else if ctx.Err() != nil || errors.Is(runErr, context.Canceled) {
		result.Status = "canceled"
		result.Error = "任务已取消"
		r.log("warn", r.stepName, "system", "任务已取消")
	} else {
		result.Status = "failed"
		result.Error = runErr.Error()
		r.log("error", r.stepName, "system", "部署失败："+runErr.Error())
	}
	e.emit("deploy:status", StatusEvent{
		RunID:      req.RunID,
		TaskID:     req.TaskID,
		Status:     result.Status,
		Step:       r.stepName,
		StartedAt:  result.StartedAt,
		EndedAt:    result.EndedAt,
		DurationMs: result.DurationMs,
		Error:      result.Error,
	})
	return result, nil
}

func (e *Engine) emit(name string, data any) {
	if e.opts.Emit != nil {
		e.opts.Emit(name, data)
	}
}

// runState 保存单次部署的上下文与产物状态。
type runState struct {
	req              DeployRequest
	engine           *Engine
	startedAt        time.Time
	client           *ssh.Client
	stepName         string
	tempDir          string
	artifactPrepared bool
	artifactLocal    string
	artifactName     string
	artifactIsDir    bool
	backupVersion    string
	backupPath       string
	backupSize       int64
	deployDirs       []string
	currentDir       string
	skipCurrentDir   bool
	remoteBackedUp   bool
}

func (r *runState) log(level, step, stream, text string) {
	now := time.Now()
	ev := LogEvent{
		RunID:  r.req.RunID,
		TaskID: r.req.TaskID,
		TS:     now.UnixMilli(),
		Level:  level,
		Step:   step,
		Stream: stream,
		Text:   text,
	}
	r.engine.emit("deploy:log", ev)
	r.engine.writeLogFile(now, ev, r.req.TaskName)
}

func (e *Engine) writeLogFile(now time.Time, ev LogEvent, taskName string) {
	if e.opts.LogsDir == "" {
		return
	}
	line := fmt.Sprintf("[%s] [%s] [%s] [%s] [%s] %s\n",
		now.Format("2006-01-02 15:04:05.000"), ev.RunID, taskName, ev.Level, ev.Step, ev.Text)
	file := filepath.Join(e.opts.LogsDir, now.Format("2006-01-02")+".log")
	e.logMu.Lock()
	defer e.logMu.Unlock()
	f, err := os.OpenFile(file, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err != nil {
		return
	}
	_, _ = f.WriteString(line)
	_ = f.Close()
}

func (r *runState) step(step, label string) {
	r.stepName = step
	r.engine.emit("deploy:status", StatusEvent{
		RunID:     r.req.RunID,
		TaskID:    r.req.TaskID,
		Status:    "running",
		Step:      step,
		StartedAt: r.startedAt.UnixMilli(),
	})
	if label != "" {
		r.log("step", step, "system", "▶ "+label)
	}
}

func (r *runState) version() string {
	if r.backupVersion == "" {
		now := time.Now()
		base := fmt.Sprintf("%02d%02d%02d00", now.Year()%100, int(now.Month()), now.Day())
		if r.req.BackupVersion != "" {
			r.backupVersion = r.req.BackupVersion
		} else {
			r.backupVersion = base[:len(base)-2] + "01"
		}
	}
	return r.backupVersion
}

func (r *runState) resolveArtifactPath() (string, error) {
	artifact := ExpandHome(r.req.ArtifactPath)
	if artifact == "" {
		return "", errors.New("产物路径不能为空")
	}
	if !filepath.IsAbs(artifact) {
		artifact = filepath.Join(ExpandHome(r.req.ProjectPath), artifact)
	}
	return filepath.Clean(artifact), nil
}

func (r *runState) runBuild(ctx context.Context) error {
	if r.req.ConnectTest || r.req.SkipBuild {
		return nil
	}
	command := strings.TrimSpace(r.req.BuildCommand)
	if command == "" {
		r.log("info", "build", "system", "未配置构建命令，跳过构建")
		return nil
	}
	r.step("build", "执行构建命令："+command)
	started := time.Now()
	err := RunLocalCommand(ctx, command, r.req.ProjectPath, r.req.BuildEnv, func(stream, text string) {
		level := "info"
		if stream == "stderr" {
			level = "warn"
		}
		r.log(level, "build", stream, text)
	})
	if err != nil {
		return err
	}
	r.log("success", "build", "system", fmt.Sprintf("构建完成，耗时 %.1fs", time.Since(started).Seconds()))
	return nil
}

func (r *runState) connect(ctx context.Context) error {
	r.step("connect", fmt.Sprintf("连接服务器 %s:%d", r.req.Server.Host, portOf(r.req.Server)))
	client, err := DialSSH(r.req.Server)
	if err != nil {
		return err
	}
	r.client = client
	r.log("success", "connect", "system", "服务器连接成功")
	return nil
}

func (r *runState) runConnectTest(ctx context.Context) error {
	if err := r.connect(ctx); err != nil {
		return err
	}
	return nil
}

func portOf(target SSHTarget) int {
	if target.Port > 0 {
		return target.Port
	}
	return 22
}

func (r *runState) deployDirsOrDefault() []string {
	if len(r.deployDirs) > 0 {
		return r.deployDirs
	}
	dirs := make([]string, 0, len(r.req.DeployDirs))
	for _, d := range r.req.DeployDirs {
		d = strings.TrimSpace(d)
		if d != "" {
			dirs = append(dirs, d)
		}
	}
	return dirs
}

func (r *runState) remoteLine(step string) LineHandler {
	return func(stream, text string) {
		level := "info"
		if stream == "stderr" {
			level = "warn"
		}
		r.log(level, step, stream, text)
	}
}

func (r *runState) emitProgress(step string, transferred, total int64) {
	percent := 0
	if total > 0 {
		percent = int(transferred * 100 / total)
		if percent > 100 {
			percent = 100
		}
	}
	r.engine.emit("deploy:progress", ProgressEvent{
		RunID:       r.req.RunID,
		Step:        step,
		Transferred: transferred,
		Total:       total,
		Percent:     percent,
	})
}
