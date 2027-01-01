package deploy

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	restartStrategyRollingStrict = "rolling_strict"
	restartStrategyRollingAny    = "rolling_any"
	restartStrategyBatch         = "batch"
)

func (r *workflowRunState) deployConcurrency() int {
	c := r.req.Concurrency
	if c <= 0 {
		c = 3
	}
	if c > 20 {
		c = 20
	}
	return c
}

func targetDisplay(target WorkflowTargetResult) string {
	if target.ServerHost != "" {
		return target.ServerHost
	}
	return target.ServerID
}

func hasHealthCheckCommand(node WorkflowNodeSpec) bool {
	return node.HealthCheck != nil && strings.TrimSpace(node.HealthCheck.Command) != ""
}

func truncateOutput(text string, limit int) string {
	text = strings.TrimSpace(text)
	if len(text) <= limit {
		return text
	}
	return text[:limit] + "\n...(输出已截断)"
}

func (r *workflowRunState) progressHandler(nodeID, serverID string) ProgressHandler {
	lastPercent := -1
	lastTs := int64(0)
	return func(transferred, total int64) {
		percent := 0
		if total > 0 {
			percent = int(transferred * 100 / total)
			if percent > 100 {
				percent = 100
			}
		}
		now := time.Now().UnixMilli()
		if percent == lastPercent && now-lastTs < 300 && percent != 100 {
			return
		}
		lastPercent = percent
		lastTs = now
		r.emitProgress(nodeID, serverID, transferred, total)
	}
}

func (r *workflowRunState) localBackupArtifact(artifactLocal, artifactName string) (string, int64, error) {
	root := ExpandHome(r.req.BackupDir)
	if root == "" {
		root = r.engine.opts.DefaultBackupDir
	}
	if root == "" {
		return "", 0, errors.New("未配置本地备份目录")
	}
	dir := filepath.Join(root, r.req.WorkflowID)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", 0, fmt.Errorf("创建本地备份目录失败：%w", err)
	}
	dest := filepath.Join(dir, r.backupVersion+"-"+artifactName)
	if err := copyFile(artifactLocal, dest); err != nil {
		return "", 0, fmt.Errorf("本地备份失败：%w", err)
	}
	var size int64
	if info, err := os.Stat(dest); err == nil {
		size = info.Size()
	}
	return dest, size, nil
}

// execDeployNode 执行部署服务节点：上传到全部服务器，按重启策略执行重启与健康检查。
func (r *workflowRunState) execDeployNode(ctx context.Context, stage WorkflowStageSpec, node WorkflowNodeSpec) workflowNodeOutcome {
	if len(node.Servers) == 0 {
		return workflowNodeOutcome{status: "failed", errText: "未配置目标服务器"}
	}
	for _, tgt := range node.Servers {
		if strings.TrimSpace(tgt.ServerID) == "" {
			return workflowNodeOutcome{status: "failed", errText: "目标服务器 ID 不能为空"}
		}
		if strings.TrimSpace(tgt.RemotePath) == "" {
			return workflowNodeOutcome{status: "failed", errText: "每台目标服务器都必须配置远端路径"}
		}
	}

	artifactType := strings.ToLower(strings.TrimSpace(node.ArtifactType))
	if artifactType == "" {
		artifactType = "java"
	}
	if artifactType != "java" && artifactType != "frontend" {
		return workflowNodeOutcome{status: "failed", errText: fmt.Sprintf("不支持的部署产物类型：%s", artifactType)}
	}

	localPath, err := r.resolveArtifactPath(node.ArtifactPath)
	if err != nil {
		return workflowNodeOutcome{status: "failed", errText: err.Error()}
	}
	info, err := os.Stat(localPath)
	if err != nil {
		if os.IsNotExist(err) {
			return workflowNodeOutcome{status: "failed", errText: fmt.Sprintf("产物不存在：%s", localPath)}
		}
		return workflowNodeOutcome{status: "failed", errText: fmt.Sprintf("读取产物失败：%v", err)}
	}

	artifactLocal := localPath
	artifactName := filepath.Base(localPath)
	if artifactType == "java" {
		if info.IsDir() {
			return workflowNodeOutcome{status: "failed", errText: fmt.Sprintf("Java 部署节点的产物必须是 jar 文件：%s", localPath)}
		}
	} else if info.IsDir() {
		zipName := strings.TrimSpace(node.ZipName)
		if zipName == "" {
			zipName = artifactName + ".tar.gz"
		}
		tempDir := r.ensureTempDir()
		if err := os.MkdirAll(tempDir, 0o755); err != nil {
			return workflowNodeOutcome{status: "failed", errText: fmt.Sprintf("创建临时目录失败：%v", err)}
		}
		dest := filepath.Join(tempDir, zipName)
		r.logNode(stage, node, "info", "system", fmt.Sprintf("打包目录：%s -> %s", localPath, zipName))
		if err := TarGzDir(ctx, localPath, dest); err != nil {
			if ctx.Err() != nil {
				return workflowNodeOutcome{status: "canceled", errText: "已取消"}
			}
			return workflowNodeOutcome{status: "failed", errText: fmt.Sprintf("打包目录失败：%v", err)}
		}
		artifactLocal = dest
		artifactName = zipName
	} else if !info.Mode().IsRegular() {
		return workflowNodeOutcome{status: "failed", errText: fmt.Sprintf("产物路径不是普通文件或目录：%s", localPath)}
	}

	var fileSize int64
	if fi, statErr := os.Stat(artifactLocal); statErr == nil {
		fileSize = fi.Size()
	}
	r.logNode(stage, node, "info", "system", fmt.Sprintf("产物已就绪：%s（%.2f MB）", artifactLocal, float64(fileSize)/1024/1024))

	out := workflowNodeOutcome{}
	if node.BackupMode == "local" {
		backupPath, backupSize, err := r.localBackupArtifact(artifactLocal, artifactName)
		if err != nil {
			return workflowNodeOutcome{status: "failed", errText: err.Error()}
		}
		out.backupPath = backupPath
		out.backupSize = backupSize
		out.backupVersion = r.backupVersion
		r.logNode(stage, node, "success", "system", fmt.Sprintf("本地备份成功：%s（%.2f MB）", backupPath, float64(backupSize)/1024/1024))
	}

	targets := make([]WorkflowTargetResult, len(node.Servers))
	for i, tgt := range node.Servers {
		targets[i] = WorkflowTargetResult{ServerID: tgt.ServerID, RemotePath: tgt.RemotePath}
		if st, ok := r.targets[tgt.ServerID]; ok {
			targets[i].ServerHost = serverDisplay(st)
		}
	}
	out.targets = targets

	// 1. 上传阶段：上传到全部服务器（并行，受并发上限约束）。
	r.logNode(stage, node, "info", "system", fmt.Sprintf("开始上传产物到 %d 台服务器", len(node.Servers)))
	if err := r.uploadToTargets(ctx, stage, node, artifactType, artifactLocal, artifactName, targets); err != nil {
		if ctx.Err() != nil {
			out.status = "canceled"
			out.errText = "已取消"
			return out
		}
		out.status = "failed"
		out.errText = err.Error()
		return out
	}
	r.logNode(stage, node, "success", "system", fmt.Sprintf("产物上传完成（%d 台服务器）", len(node.Servers)))

	if node.SkipRestart {
		out.status = "success"
		out.summary = fmt.Sprintf("仅上传（%d 台）", len(node.Servers))
		return out
	}

	// 2. 重启阶段：按策略执行重启与健康检查。
	strategy := strings.TrimSpace(node.RestartStrategy)
	switch strategy {
	case restartStrategyRollingAny:
		return r.restartRollingAny(ctx, stage, node, artifactType, targets, out)
	case restartStrategyBatch:
		return r.restartBatch(ctx, stage, node, artifactType, targets, out)
	default:
		return r.restartRollingStrict(ctx, stage, node, artifactType, targets, out)
	}
}

func (r *workflowRunState) uploadToTargets(ctx context.Context, stage WorkflowStageSpec, node WorkflowNodeSpec, artifactType, artifactLocal, artifactName string, targets []WorkflowTargetResult) error {
	nodeCtx, nodeCancel := context.WithCancel(ctx)
	defer nodeCancel()

	sem := make(chan struct{}, r.deployConcurrency())
	var wg sync.WaitGroup
	var mu sync.Mutex
	var firstErr error

loop:
	for i := range node.Servers {
		tgt := node.Servers[i]
		idx := i
		select {
		case sem <- struct{}{}:
		case <-nodeCtx.Done():
			break loop
		}
		if nodeCtx.Err() != nil {
			<-sem
			break loop
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			if err := r.uploadToTarget(nodeCtx, stage, node, artifactType, artifactLocal, artifactName, tgt, &targets[idx]); err != nil {
				mu.Lock()
				if firstErr == nil {
					firstErr = err
				}
				mu.Unlock()
				nodeCancel()
			}
		}()
	}
	wg.Wait()
	if firstErr != nil {
		return firstErr
	}
	return ctx.Err()
}

func (r *workflowRunState) uploadToTarget(ctx context.Context, stage WorkflowStageSpec, node WorkflowNodeSpec, artifactType, artifactLocal, artifactName string, tgt WorkflowDeployTarget, res *WorkflowTargetResult) error {
	client, sshTarget, err := r.getClient(tgt.ServerID)
	if err != nil {
		return err
	}
	label := serverDisplay(sshTarget)
	res.ServerHost = label
	line := r.nodeLineHandler(stage, node, label)
	remotePath := strings.TrimSpace(tgt.RemotePath)

	if artifactType == "java" {
		if !strings.HasPrefix(remotePath, "/") {
			return fmt.Errorf("[%s] 远端 jar 路径必须为绝对路径：%s", label, remotePath)
		}
		jarDir := path.Dir(remotePath)
		targetName := path.Base(remotePath)
		if err := EnsureRemoteDir(ctx, client, jarDir, node.AutoCreateDir, line); err != nil {
			return fmt.Errorf("[%s] %w", label, err)
		}
		tempRemote := remotePath + ".uploading"
		r.logNode(stage, node, "info", "system", fmt.Sprintf("[%s] 开始上传：%s -> %s", label, artifactLocal, tempRemote))
		started := time.Now()
		if err := UploadFile(ctx, client, artifactLocal, tempRemote, r.progressHandler(node.ID, tgt.ServerID)); err != nil {
			return fmt.Errorf("[%s] 上传失败：%w", label, err)
		}
		r.logNode(stage, node, "success", "system", fmt.Sprintf("[%s] 上传临时文件成功：%s（耗时 %.1fs）", label, tempRemote, time.Since(started).Seconds()))

		if node.BackupMode == "remote" {
			backupName := r.backupVersion + "-" + targetName
			renamed, err := RemoteRenameIfExists(ctx, client, jarDir, targetName, backupName, line)
			if err != nil {
				return fmt.Errorf("[%s] 远程备份失败：%w", label, err)
			}
			if renamed {
				r.logNode(stage, node, "info", "system", fmt.Sprintf("[%s] 远程备份完成：%s", label, path.Join(jarDir, backupName)))
			}
		}

		cmd := fmt.Sprintf("mv -f %s %s", quoteRemoteArg(tempRemote), quoteRemoteArg(remotePath))
		if _, err := ExecRemote(ctx, client, cmd, ExecOptions{Timeout: 2 * time.Minute, OnLine: line}); err != nil {
			return fmt.Errorf("[%s] 替换 jar 失败：%w", label, err)
		}
		res.Uploaded = true
		r.logNode(stage, node, "success", "system", fmt.Sprintf("[%s] jar 替换成功：%s", label, remotePath))
		return nil
	}

	// 前端项目：remotePath 作为该服务器的部署目录。
	if !strings.HasPrefix(remotePath, "/") {
		return fmt.Errorf("[%s] 远端部署目录必须为绝对路径：%s", label, remotePath)
	}
	if err := EnsureRemoteDir(ctx, client, remotePath, node.AutoCreateDir, line); err != nil {
		return fmt.Errorf("[%s] %w", label, err)
	}
	if node.BackupMode == "remote" {
		backupName := r.backupVersion + "-" + artifactName
		renamed, err := RemoteRenameIfExists(ctx, client, remotePath, artifactName, backupName, line)
		if err != nil {
			return fmt.Errorf("[%s] 远程备份失败：%w", label, err)
		}
		if renamed {
			r.logNode(stage, node, "info", "system", fmt.Sprintf("[%s] 远程备份完成：%s", label, path.Join(remotePath, backupName)))
		}
	}
	remoteFile := path.Join(remotePath, artifactName)
	r.logNode(stage, node, "info", "system", fmt.Sprintf("[%s] 开始上传：%s -> %s", label, artifactLocal, remoteFile))
	started := time.Now()
	if err := UploadFile(ctx, client, artifactLocal, remoteFile, r.progressHandler(node.ID, tgt.ServerID)); err != nil {
		return fmt.Errorf("[%s] 上传失败：%w", label, err)
	}
	r.logNode(stage, node, "success", "system", fmt.Sprintf("[%s] 上传成功：%s（耗时 %.1fs）", label, remoteFile, time.Since(started).Seconds()))
	if node.AutoExtract {
		strip := node.StripComponents
		if strip < 0 {
			strip = 0
		}
		cmd := fmt.Sprintf("cd %s && tar -xzf %s --strip-components %d",
			quoteRemoteArg(remotePath), quoteRemoteArg(artifactName), strip)
		r.logNode(stage, node, "info", "system", fmt.Sprintf("[%s] 解压：%s", label, cmd))
		if _, err := ExecRemote(ctx, client, cmd, ExecOptions{Timeout: 10 * time.Minute, OnLine: line}); err != nil {
			return fmt.Errorf("[%s] 解压失败：%w", label, err)
		}
		r.logNode(stage, node, "success", "system", fmt.Sprintf("[%s] 解压成功：%s", label, remotePath))
	}
	res.Uploaded = true
	return nil
}

func (r *workflowRunState) restartDeployTarget(ctx context.Context, stage WorkflowStageSpec, node WorkflowNodeSpec, artifactType string, tgt WorkflowDeployTarget, res *WorkflowTargetResult) error {
	client, sshTarget, err := r.getClient(tgt.ServerID)
	if err != nil {
		res.RestartError = err.Error()
		return err
	}
	label := serverDisplay(sshTarget)
	res.ServerHost = label
	command := strings.TrimSpace(node.RestartCommand)
	if command == "" {
		command = "./restart.sh"
	}
	cwd := path.Dir(strings.TrimSpace(tgt.RemotePath))
	if artifactType == "frontend" {
		cwd = strings.TrimSpace(tgt.RemotePath)
	}
	r.logNode(stage, node, "step", "system", fmt.Sprintf("[%s] 执行重启命令：%s（目录 %s%s）", label, command, cwd, map[bool]string{true: "，提权 root", false: ""}[node.ElevateToRoot]))
	if err := RestartJava(ctx, client, sshTarget, cwd, command, node.ElevateToRoot, r.nodeLineHandler(stage, node, label)); err != nil {
		res.RestartError = err.Error()
		return err
	}
	res.Restarted = true
	r.logNode(stage, node, "success", "system", fmt.Sprintf("[%s] 重启命令执行完成", label))
	return nil
}

func (r *workflowRunState) healthCheckTarget(ctx context.Context, stage WorkflowStageSpec, node WorkflowNodeSpec, tgt WorkflowDeployTarget, res *WorkflowTargetResult) (bool, error) {
	if !hasHealthCheckCommand(node) {
		return true, nil
	}
	client, sshTarget, err := r.getClient(tgt.ServerID)
	if err != nil {
		return false, err
	}
	label := serverDisplay(sshTarget)
	res.ServerHost = label
	healthy, output, err := r.checkHealth(ctx, client, stage, node, label, *node.HealthCheck)
	res.HealthChecked = true
	res.Healthy = healthy
	if output != "" {
		res.HealthOutput = truncateOutput(output, 4000)
	}
	return healthy, err
}

func (r *workflowRunState) restartRollingStrict(ctx context.Context, stage WorkflowStageSpec, node WorkflowNodeSpec, artifactType string, targets []WorkflowTargetResult, out workflowNodeOutcome) workflowNodeOutcome {
	for i := range node.Servers {
		if ctx.Err() != nil {
			out.status = "canceled"
			out.errText = "已取消"
			return out
		}
		tgt := node.Servers[i]
		if err := r.restartDeployTarget(ctx, stage, node, artifactType, tgt, &targets[i]); err != nil {
			if ctx.Err() != nil {
				out.status = "canceled"
				out.errText = "已取消"
				return out
			}
			out.targets = targets
			if node.AutoRollback && artifactType == "java" && node.BackupMode == "remote" {
				r.rollbackTargets(ctx, stage, node, targets)
				out.targets = targets
			}
			out.status = "failed"
			out.errText = fmt.Sprintf("服务器 %s 重启失败：%v", targetDisplay(targets[i]), err)
			return out
		}
		if hasHealthCheckCommand(node) {
			healthy, err := r.healthCheckTarget(ctx, stage, node, tgt, &targets[i])
			if err != nil || !healthy {
				if ctx.Err() != nil {
					out.targets = targets
					out.status = "canceled"
					out.errText = "已取消"
					return out
				}
				out.targets = targets
				if node.AutoRollback && artifactType == "java" && node.BackupMode == "remote" {
					r.rollbackTargets(ctx, stage, node, targets)
					out.targets = targets
				}
				out.status = "failed"
				out.errText = fmt.Sprintf("服务器 %s 健康检查失败：%v", targetDisplay(targets[i]), err)
				return out
			}
		}
	}
	out.targets = targets
	out.status = "success"
	if hasHealthCheckCommand(node) {
		out.summary = fmt.Sprintf("%d/%d 台重启并通过健康检查", len(node.Servers), len(node.Servers))
	} else {
		out.summary = fmt.Sprintf("%d/%d 台重启成功", len(node.Servers), len(node.Servers))
	}
	return out
}

func (r *workflowRunState) restartRollingAny(ctx context.Context, stage WorkflowStageSpec, node WorkflowNodeSpec, artifactType string, targets []WorkflowTargetResult, out workflowNodeOutcome) workflowNodeOutcome {
	healthyCount := 0
	for i := range node.Servers {
		if ctx.Err() != nil {
			out.targets = targets
			out.status = "canceled"
			out.errText = "已取消"
			return out
		}
		tgt := node.Servers[i]
		if err := r.restartDeployTarget(ctx, stage, node, artifactType, tgt, &targets[i]); err != nil {
			if ctx.Err() != nil {
				out.targets = targets
				out.status = "canceled"
				out.errText = "已取消"
				return out
			}
			r.logNode(stage, node, "warn", "system", fmt.Sprintf("[%s] 重启失败，按「可用即可」策略继续下一台：%v", targetDisplay(targets[i]), err))
			continue
		}
		if hasHealthCheckCommand(node) {
			healthy, err := r.healthCheckTarget(ctx, stage, node, tgt, &targets[i])
			if err != nil || !healthy {
				if ctx.Err() != nil {
					out.targets = targets
					out.status = "canceled"
					out.errText = "已取消"
					return out
				}
				r.logNode(stage, node, "warn", "system", fmt.Sprintf("[%s] 健康检查未通过，按「可用即可」策略继续下一台：%v", targetDisplay(targets[i]), err))
				continue
			}
		}
		healthyCount++
	}
	out.targets = targets
	if healthyCount >= 1 {
		if healthyCount == len(node.Servers) {
			out.status = "success"
			out.summary = fmt.Sprintf("%d/%d 台健康", healthyCount, len(node.Servers))
		} else {
			out.status = "warning"
			out.summary = fmt.Sprintf("%d/%d 台健康，其余失败", healthyCount, len(node.Servers))
		}
		return out
	}
	out.status = "failed"
	out.errText = fmt.Sprintf("全部 %d 台服务器重启或健康检查均失败", len(node.Servers))
	return out
}

func (r *workflowRunState) restartBatch(ctx context.Context, stage WorkflowStageSpec, node WorkflowNodeSpec, artifactType string, targets []WorkflowTargetResult, out workflowNodeOutcome) workflowNodeOutcome {
	sem := make(chan struct{}, r.deployConcurrency())
	var wg sync.WaitGroup

	acquire := func() bool {
		select {
		case sem <- struct{}{}:
			return true
		case <-ctx.Done():
			return false
		}
	}

	// 并行重启
	for i := range node.Servers {
		if !acquire() {
			break
		}
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			defer func() { <-sem }()
			tgt := node.Servers[idx]
			if err := r.restartDeployTarget(ctx, stage, node, artifactType, tgt, &targets[idx]); err != nil {
				if ctx.Err() == nil {
					r.logNode(stage, node, "warn", "system", fmt.Sprintf("[%s] 重启失败（批量策略仅输出结果）：%v", targetDisplay(targets[idx]), err))
				}
			}
		}(i)
	}
	wg.Wait()
	if ctx.Err() != nil {
		out.targets = targets
		out.status = "canceled"
		out.errText = "已取消"
		return out
	}

	// 并行健康检查
	if hasHealthCheckCommand(node) {
		for i := range node.Servers {
			if !acquire() {
				break
			}
			wg.Add(1)
			go func(idx int) {
				defer wg.Done()
				defer func() { <-sem }()
				tgt := node.Servers[idx]
				healthy, err := r.healthCheckTarget(ctx, stage, node, tgt, &targets[idx])
				if (err != nil || !healthy) && ctx.Err() == nil {
					r.logNode(stage, node, "warn", "system", fmt.Sprintf("[%s] 健康检查未通过（批量策略仅输出结果）：%v", targetDisplay(targets[idx]), err))
				}
			}(i)
		}
		wg.Wait()
		if ctx.Err() != nil {
			out.targets = targets
			out.status = "canceled"
			out.errText = "已取消"
			return out
		}
	}

	restarted := 0
	healthyCount := 0
	for _, tgt := range targets {
		if tgt.Restarted {
			restarted++
		}
		if tgt.Healthy && tgt.HealthChecked {
			healthyCount++
		}
	}
	summary := fmt.Sprintf("重启成功 %d/%d", restarted, len(node.Servers))
	if hasHealthCheckCommand(node) {
		summary += fmt.Sprintf("，健康 %d/%d", healthyCount, len(node.Servers))
	}
	anyFailed := restarted < len(node.Servers) || (hasHealthCheckCommand(node) && healthyCount < len(node.Servers))
	out.targets = targets
	if anyFailed {
		out.status = "warning"
		out.summary = summary + "（存在失败项，请查看日志）"
	} else {
		out.status = "success"
		out.summary = summary
	}
	return out
}

// rollbackTargets 在滚动严格策略失败后恢复远程备份并重启（尽力而为）。
func (r *workflowRunState) rollbackTargets(ctx context.Context, stage WorkflowStageSpec, node WorkflowNodeSpec, targets []WorkflowTargetResult) {
	r.logNode(stage, node, "warn", "system", "开始执行失败自动回滚（恢复远程备份并重启旧版本）")
	for i := range node.Servers {
		tgt := node.Servers[i]
		res := &targets[i]
		if !res.Uploaded {
			continue
		}
		client, sshTarget, err := r.getClient(tgt.ServerID)
		if err != nil {
			r.logNode(stage, node, "error", "system", fmt.Sprintf("[%s] 回滚失败：%v", targetDisplay(*res), err))
			continue
		}
		label := serverDisplay(sshTarget)
		remotePath := strings.TrimSpace(tgt.RemotePath)
		jarDir := path.Dir(remotePath)
		baseName := path.Base(remotePath)
		backupPath := path.Join(jarDir, r.backupVersion+"-"+baseName)
		exists, err := RemoteExists(ctx, client, backupPath)
		if err != nil {
			r.logNode(stage, node, "error", "system", fmt.Sprintf("[%s] 回滚检查备份文件失败：%v", label, err))
			continue
		}
		if !exists {
			r.logNode(stage, node, "warn", "system", fmt.Sprintf("[%s] 未找到备份文件，跳过回滚：%s", label, backupPath))
			continue
		}
		cmd := fmt.Sprintf("mv -f %s %s", quoteRemoteArg(backupPath), quoteRemoteArg(remotePath))
		if _, err := ExecRemote(ctx, client, cmd, ExecOptions{Timeout: 2 * time.Minute, OnLine: r.nodeLineHandler(stage, node, label)}); err != nil {
			r.logNode(stage, node, "error", "system", fmt.Sprintf("[%s] 恢复备份失败：%v", label, err))
			continue
		}
		res.RolledBack = true
		r.logNode(stage, node, "success", "system", fmt.Sprintf("[%s] 已恢复备份：%s -> %s", label, backupPath, remotePath))
		command := strings.TrimSpace(node.RestartCommand)
		if command == "" {
			command = "./restart.sh"
		}
		if err := RestartJava(ctx, client, sshTarget, jarDir, command, node.ElevateToRoot, r.nodeLineHandler(stage, node, label)); err != nil {
			res.RestartError = err.Error()
			r.logNode(stage, node, "warn", "system", fmt.Sprintf("[%s] 回滚重启失败：%v", label, err))
		} else {
			r.logNode(stage, node, "success", "system", fmt.Sprintf("[%s] 回滚重启完成", label))
		}
	}
	r.logNode(stage, node, "warn", "system", "失败自动回滚执行结束")
}
