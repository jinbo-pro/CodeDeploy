package deploy

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/crypto/ssh"
)

// workflowRunHandle 保存工作流运行的取消入口与用户取消标记。
type workflowRunHandle struct {
	cancel       context.CancelFunc
	userCanceled atomic.Bool
}

// CancelWorkflow 取消指定的工作流运行。
func (e *Engine) CancelWorkflow(runID string) error {
	e.mu.Lock()
	handle, ok := e.workflowRuns[runID]
	e.mu.Unlock()
	if !ok {
		return errors.New("未找到正在运行的工作流")
	}
	handle.userCanceled.Store(true)
	handle.cancel()
	return nil
}

type workflowRunState struct {
	req           WorkflowRequest
	engine        *Engine
	startedAt     time.Time
	backupVersion string
	targets       map[string]SSHTarget
	clientMu      sync.Mutex
	clients       map[string]*ssh.Client
	tempDir       string
}

type workflowNodeOutcome struct {
	status        string // success | warning | failed | canceled
	summary       string
	errText       string
	targets       []WorkflowTargetResult
	backupPath    string
	backupSize    int64
	backupVersion string
}

func nodeEnabled(n WorkflowNodeSpec) bool {
	return n.Enabled == nil || *n.Enabled
}

func nodeRunCondition(n WorkflowNodeSpec) string {
	switch n.RunOn {
	case "failure", "always":
		return n.RunOn
	default:
		return "success"
	}
}

func nodeLabel(n WorkflowNodeSpec) string {
	if strings.TrimSpace(n.Name) != "" {
		return n.Name
	}
	return n.ID
}

func pluralSummary(summary string) string {
	if strings.TrimSpace(summary) == "" {
		return ""
	}
	return "：" + summary
}

// RunWorkflow 阻塞执行一条工作流，过程通过 workflow:* 事件推送。
func (e *Engine) RunWorkflow(req WorkflowRequest) (WorkflowResult, error) {
	startedAt := time.Now()
	if strings.TrimSpace(req.RunID) == "" {
		req.RunID = fmt.Sprintf("wf-%d", startedAt.UnixMilli())
	}
	if req.Concurrency <= 0 {
		req.Concurrency = 3
	}
	if req.Concurrency > 20 {
		req.Concurrency = 20
	}
	req.ProjectPath = ExpandHome(req.ProjectPath)

	providedBackupVersion := strings.TrimSpace(req.BackupVersion) != ""
	backupVersion := strings.TrimSpace(req.BackupVersion)
	if backupVersion == "" {
		backupVersion = startedAt.Format("060102150405")
	}

	hasEnabled := false
	for _, stage := range req.Stages {
		for _, node := range stage.Nodes {
			if nodeEnabled(node) {
				hasEnabled = true
			}
		}
	}
	if !hasEnabled {
		msg := "工作流没有可执行的启用节点"
		endedAt := time.Now()
		return WorkflowResult{
			RunID:      req.RunID,
			WorkflowID: req.WorkflowID,
			Status:     "failed",
			StartedAt:  startedAt.UnixMilli(),
			EndedAt:    endedAt.UnixMilli(),
			DurationMs: endedAt.Sub(startedAt).Milliseconds(),
			Error:      msg,
		}, errors.New(msg)
	}

	ctx, cancel := context.WithCancel(context.Background())
	handle := &workflowRunHandle{cancel: cancel}

	e.mu.Lock()
	if _, exists := e.workflowRuns[req.RunID]; exists {
		e.mu.Unlock()
		cancel()
		msg := "该工作流运行已在执行中"
		return WorkflowResult{RunID: req.RunID, WorkflowID: req.WorkflowID, Status: "failed", Error: msg}, errors.New(msg)
	}
	e.workflowRuns[req.RunID] = handle
	e.mu.Unlock()

	r := &workflowRunState{
		req:           req,
		engine:        e,
		startedAt:     startedAt,
		backupVersion: backupVersion,
		targets:       make(map[string]SSHTarget, len(req.Servers)),
		clients:       make(map[string]*ssh.Client),
	}
	for _, server := range req.Servers {
		r.targets[server.ID] = server.Target
	}

	defer func() {
		e.mu.Lock()
		delete(e.workflowRuns, req.RunID)
		e.mu.Unlock()
		cancel()
		r.closeClients()
		if r.tempDir != "" {
			_ = os.RemoveAll(r.tempDir)
		}
	}()

	e.emit("workflow:status", WorkflowStatusEvent{
		RunID:      req.RunID,
		WorkflowID: req.WorkflowID,
		Status:     "running",
		Step:       "prepare",
		StartedAt:  startedAt.UnixMilli(),
	})
	r.logSystem("info", "system", fmt.Sprintf("开始工作流：%s（共 %d 个阶段，并行度 %d）", req.WorkflowName, len(req.Stages), req.Concurrency))

	var (
		resMu   sync.Mutex
		results = make(map[string]*WorkflowNodeResult)
		failure atomic.Bool
	)

	emitNodeStatus := func(stage WorkflowStageSpec, node WorkflowNodeSpec, status, summary, errText string, startedMs, endedMs int64) {
		ev := WorkflowNodeEvent{
			RunID:      req.RunID,
			WorkflowID: req.WorkflowID,
			StageID:    stage.ID,
			StageName:  stage.Name,
			NodeID:     node.ID,
			NodeName:   nodeLabel(node),
			NodeType:   node.Type,
			Status:     status,
			Summary:    summary,
			Error:      errText,
			StartedAt:  startedMs,
			EndedAt:    endedMs,
		}
		if startedMs > 0 && endedMs >= startedMs {
			ev.DurationMs = endedMs - startedMs
		}
		e.emit("workflow:node", ev)
	}

	markSkipped := func(stage WorkflowStageSpec, node WorkflowNodeSpec, reason string) {
		res := &WorkflowNodeResult{
			StageID:   stage.ID,
			StageName: stage.Name,
			NodeID:    node.ID,
			NodeName:  nodeLabel(node),
			NodeType:  node.Type,
			Status:    "skipped",
			Summary:   reason,
		}
		resMu.Lock()
		results[node.ID] = res
		resMu.Unlock()
		emitNodeStatus(stage, node, "skipped", reason, "", 0, 0)
		r.logNode(stage, node, "info", "system", "已跳过："+reason)
	}

	executeNode := func(execCtx context.Context, stage WorkflowStageSpec, node WorkflowNodeSpec) *WorkflowNodeResult {
		startedMs := time.Now().UnixMilli()
		r.emitNodeRunning(stage, node, startedMs)
		r.logNode(stage, node, "step", "system", fmt.Sprintf("▶ 开始执行节点：%s", nodeLabel(node)))
		out := r.execNode(execCtx, stage, node)
		if out.status == "" {
			out.status = "success"
		}
		endedAt := time.Now()
		if out.status == "success" {
			r.logNode(stage, node, "success", "system", fmt.Sprintf("✔ 节点完成%s（耗时 %.1fs）", pluralSummary(out.summary), endedAt.Sub(time.UnixMilli(startedMs)).Seconds()))
		} else if out.status == "warning" {
			r.logNode(stage, node, "warn", "system", fmt.Sprintf("⚠ 节点完成但存在告警%s（耗时 %.1fs）", pluralSummary(out.summary), endedAt.Sub(time.UnixMilli(startedMs)).Seconds()))
		} else if out.status == "canceled" {
			r.logNode(stage, node, "warn", "system", "■ 节点已取消")
		} else {
			r.logNode(stage, node, "error", "system", "✘ 节点失败："+out.errText)
		}
		if out.status == "failed" {
			failure.Store(true)
		}
		endedMs := endedAt.UnixMilli()
		emitNodeStatus(stage, node, out.status, out.summary, out.errText, startedMs, endedMs)
		return &WorkflowNodeResult{
			StageID:       stage.ID,
			StageName:     stage.Name,
			NodeID:        node.ID,
			NodeName:      nodeLabel(node),
			NodeType:      node.Type,
			Status:        out.status,
			Summary:       out.summary,
			Error:         out.errText,
			StartedAt:     startedMs,
			EndedAt:       endedMs,
			DurationMs:    endedMs - startedMs,
			Targets:       out.targets,
			BackupPath:    out.backupPath,
			BackupSize:    out.backupSize,
			BackupVersion: out.backupVersion,
		}
	}

	// 按阶段顺序执行：阶段间串行，阶段内节点并行（受并发上限约束）。
	for _, stage := range req.Stages {
		enabled := make([]WorkflowNodeSpec, 0, len(stage.Nodes))
		for _, node := range stage.Nodes {
			if nodeEnabled(node) {
				enabled = append(enabled, node)
			}
		}
		if len(enabled) == 0 {
			continue
		}

		if ctx.Err() != nil {
			for _, node := range enabled {
				markSkipped(stage, node, "前序失败或已取消")
			}
			continue
		}

		active := make([]WorkflowNodeSpec, 0, len(enabled))
		for _, node := range enabled {
			if nodeRunCondition(node) == "failure" && !failure.Load() {
				markSkipped(stage, node, "仅在失败时执行")
				continue
			}
			active = append(active, node)
		}
		if len(active) == 0 {
			continue
		}

		sem := make(chan struct{}, req.Concurrency)
		var wg sync.WaitGroup
		for _, node := range active {
			select {
			case sem <- struct{}{}:
			case <-ctx.Done():
				markSkipped(stage, node, "前序失败或已取消")
				continue
			}
			if ctx.Err() != nil {
				<-sem
				markSkipped(stage, node, "前序失败或已取消")
				continue
			}
			wg.Add(1)
			go func(node WorkflowNodeSpec) {
				defer wg.Done()
				defer func() { <-sem }()
				res := executeNode(ctx, stage, node)
				resMu.Lock()
				results[node.ID] = res
				resMu.Unlock()
				if res.Status == "failed" && req.FailFast {
					// 失败即中断：取消同阶段仍在运行的节点，后续阶段随之跳过。
					cancel()
				}
			}(node)
		}
		wg.Wait()
	}

	// 失败后收尾节点（runOn = failure / always）：在主流程结束后用独立上下文补跑。
	if !handle.userCanceled.Load() {
		finalCtx, finalCancel := context.WithTimeout(context.Background(), 15*time.Minute)
		defer finalCancel()
		for _, stage := range req.Stages {
			for _, node := range stage.Nodes {
				if !nodeEnabled(node) {
					continue
				}
				cond := nodeRunCondition(node)
				if cond != "failure" && cond != "always" {
					continue
				}
				resMu.Lock()
				existing := results[node.ID]
				resMu.Unlock()
				if existing != nil && existing.Status != "skipped" {
					continue
				}
				if cond == "failure" && !failure.Load() {
					if existing == nil {
						markSkipped(stage, node, "仅在失败时执行")
					}
					continue
				}
				res := executeNode(finalCtx, stage, node)
				resMu.Lock()
				results[node.ID] = res
				resMu.Unlock()
			}
		}
	}

	endedAt := time.Now()
	nodeResults := make([]WorkflowNodeResult, 0)
	for _, stage := range req.Stages {
		for _, node := range stage.Nodes {
			if !nodeEnabled(node) {
				continue
			}
			resMu.Lock()
			res := results[node.ID]
			resMu.Unlock()
			if res != nil {
				nodeResults = append(nodeResults, *res)
			}
		}
	}

	result := WorkflowResult{
		RunID:      req.RunID,
		WorkflowID: req.WorkflowID,
		StartedAt:  startedAt.UnixMilli(),
		EndedAt:    endedAt.UnixMilli(),
		DurationMs: endedAt.Sub(startedAt).Milliseconds(),
		Nodes:      nodeResults,
	}
	if providedBackupVersion {
		result.BackupVersion = backupVersion
	}

	switch {
	case handle.userCanceled.Load():
		result.Status = "canceled"
		result.Error = "任务已取消"
		r.logSystem("warn", "system", "工作流已取消")
	case failure.Load():
		result.Status = "failed"
		for _, node := range nodeResults {
			if node.Status == "failed" {
				result.Error = fmt.Sprintf("节点「%s」失败：%s", node.NodeName, node.Error)
				break
			}
		}
		if result.Error == "" {
			result.Error = "工作流执行失败"
		}
		r.logSystem("error", "system", "工作流失败："+result.Error)
	default:
		result.Status = "success"
		r.logSystem("success", "system", fmt.Sprintf("工作流完成，耗时 %.1fs", endedAt.Sub(startedAt).Seconds()))
	}

	e.emit("workflow:status", WorkflowStatusEvent{
		RunID:      req.RunID,
		WorkflowID: req.WorkflowID,
		Status:     result.Status,
		Step:       "finished",
		StartedAt:  result.StartedAt,
		EndedAt:    result.EndedAt,
		DurationMs: result.DurationMs,
		Error:      result.Error,
	})
	return result, nil
}

func (r *workflowRunState) emitNodeRunning(stage WorkflowStageSpec, node WorkflowNodeSpec, startedMs int64) {
	r.engine.emit("workflow:node", WorkflowNodeEvent{
		RunID:      r.req.RunID,
		WorkflowID: r.req.WorkflowID,
		StageID:    stage.ID,
		StageName:  stage.Name,
		NodeID:     node.ID,
		NodeName:   nodeLabel(node),
		NodeType:   node.Type,
		Status:     "running",
		StartedAt:  startedMs,
	})
}

func (r *workflowRunState) logSystem(level, stream, text string) {
	now := time.Now()
	ev := WorkflowLogEvent{
		RunID:      r.req.RunID,
		WorkflowID: r.req.WorkflowID,
		TS:         now.UnixMilli(),
		Level:      level,
		Stream:     stream,
		Text:       text,
	}
	r.engine.emit("workflow:log", ev)
	le := LogEvent{RunID: r.req.RunID, TaskID: r.req.WorkflowID, TS: ev.TS, Level: level, Step: "workflow", Stream: stream, Text: text}
	r.engine.writeLogFile(now, le, r.req.WorkflowName)
}

func (r *workflowRunState) logNode(stage WorkflowStageSpec, node WorkflowNodeSpec, level, stream, text string) {
	now := time.Now()
	ev := WorkflowLogEvent{
		RunID:      r.req.RunID,
		WorkflowID: r.req.WorkflowID,
		StageID:    stage.ID,
		NodeID:     node.ID,
		NodeName:   nodeLabel(node),
		TS:         now.UnixMilli(),
		Level:      level,
		Stream:     stream,
		Text:       text,
	}
	r.engine.emit("workflow:log", ev)
	le := LogEvent{RunID: r.req.RunID, TaskID: r.req.WorkflowID, TS: ev.TS, Level: level, Step: node.ID, Stream: stream, Text: text}
	r.engine.writeLogFile(now, le, r.req.WorkflowName)
}

func (r *workflowRunState) nodeLineHandler(stage WorkflowStageSpec, node WorkflowNodeSpec, prefix string) LineHandler {
	return func(stream, text string) {
		level := "info"
		if stream == "stderr" {
			level = "warn"
		}
		if prefix != "" {
			text = "[" + prefix + "] " + text
		}
		r.logNode(stage, node, level, stream, text)
	}
}

func (r *workflowRunState) emitProgress(nodeID, serverID string, transferred, total int64) {
	percent := 0
	if total > 0 {
		percent = int(transferred * 100 / total)
		if percent > 100 {
			percent = 100
		}
	}
	r.engine.emit("workflow:progress", WorkflowProgressEvent{
		RunID:       r.req.RunID,
		NodeID:      nodeID,
		ServerID:    serverID,
		Transferred: transferred,
		Total:       total,
		Percent:     percent,
	})
}

func (r *workflowRunState) getClient(serverID string) (*ssh.Client, SSHTarget, error) {
	r.clientMu.Lock()
	defer r.clientMu.Unlock()
	target, ok := r.targets[serverID]
	if !ok {
		return nil, SSHTarget{}, fmt.Errorf("未找到服务器配置（ID: %s）", serverID)
	}
	if client, ok := r.clients[serverID]; ok {
		return client, target, nil
	}
	client, err := DialSSH(target)
	if err != nil {
		return nil, target, fmt.Errorf("连接服务器 %s 失败：%w", serverDisplay(target), err)
	}
	r.clients[serverID] = client
	return client, target, nil
}

func (r *workflowRunState) closeClients() {
	r.clientMu.Lock()
	defer r.clientMu.Unlock()
	for id, client := range r.clients {
		_ = client.Close()
		delete(r.clients, id)
	}
}

func serverDisplay(target SSHTarget) string {
	host := strings.TrimSpace(target.Host)
	if host == "" {
		host = "未知主机"
	}
	return fmt.Sprintf("%s:%d", host, portOf(target))
}

func (r *workflowRunState) resolveArtifactPath(artifactPath string) (string, error) {
	p := ExpandHome(artifactPath)
	if strings.TrimSpace(p) == "" {
		return "", errors.New("产物路径不能为空")
	}
	if !filepath.IsAbs(p) {
		p = filepath.Join(ExpandHome(r.req.ProjectPath), p)
	}
	return filepath.Clean(p), nil
}

func (r *workflowRunState) resolveLocalCwd(cwd string) string {
	c := ExpandHome(cwd)
	if c == "" {
		return ExpandHome(r.req.ProjectPath)
	}
	if !filepath.IsAbs(c) {
		return filepath.Join(ExpandHome(r.req.ProjectPath), c)
	}
	return c
}

func (r *workflowRunState) ensureTempDir() string {
	if r.tempDir != "" {
		return r.tempDir
	}
	base := r.engine.opts.TempDir
	if base == "" {
		base = os.TempDir()
	}
	r.tempDir = filepath.Join(base, "workflow-runs", r.req.RunID)
	return r.tempDir
}

func (r *workflowRunState) execNode(ctx context.Context, stage WorkflowStageSpec, node WorkflowNodeSpec) workflowNodeOutcome {
	switch node.Type {
	case "build":
		return r.execBuildNode(ctx, stage, node)
	case "deploy":
		return r.execDeployNode(ctx, stage, node)
	case "command":
		return r.execCommandNode(ctx, stage, node)
	case "notify":
		return r.execNotifyNode(ctx, stage, node)
	default:
		return workflowNodeOutcome{status: "failed", errText: fmt.Sprintf("不支持的节点类型：%s", node.Type)}
	}
}
