package deploy

import (
	"context"
	"fmt"
	"strings"
	"time"

	"golang.org/x/crypto/ssh"
)

// checkHealth 在远程服务器上执行健康检查命令，退出码为 0 视为健康，支持重试。
func (r *workflowRunState) checkHealth(ctx context.Context, client *ssh.Client, stage WorkflowStageSpec, node WorkflowNodeSpec, serverLabel string, spec HealthCheckSpec) (bool, string, error) {
	command := strings.TrimSpace(spec.Command)
	if command == "" {
		return true, "", nil
	}
	attempts := spec.Attempts
	if attempts <= 0 {
		attempts = 1
	}
	interval := spec.Interval
	if interval <= 0 {
		interval = 2000
	}
	timeoutMs := spec.Timeout
	if timeoutMs <= 0 {
		timeoutMs = 60000
	}

	var lastOutput string
	for i := 1; i <= attempts; i++ {
		if ctx.Err() != nil {
			return false, lastOutput, ctx.Err()
		}
		r.logNode(stage, node, "info", "system", fmt.Sprintf("[%s] 健康检查（第 %d/%d 次）：%s", serverLabel, i, attempts, command))
		res, err := ExecRemote(ctx, client, command, ExecOptions{
			Timeout:      time.Duration(timeoutMs) * time.Millisecond,
			AllowFailure: true,
			OnLine:       r.nodeLineHandler(stage, node, serverLabel),
		})
		if ctx.Err() != nil {
			return false, res.Output, ctx.Err()
		}
		if err == nil && res.Code == 0 {
			r.logNode(stage, node, "success", "system", fmt.Sprintf("[%s] 健康检查通过", serverLabel))
			return true, res.Output, nil
		}
		lastOutput = res.Output
		if err != nil {
			r.logNode(stage, node, "warn", "system", fmt.Sprintf("[%s] 健康检查失败（第 %d/%d 次）：%v", serverLabel, i, attempts, err))
		} else {
			r.logNode(stage, node, "warn", "system", fmt.Sprintf("[%s] 健康检查未通过（第 %d/%d 次，退出码 %d）", serverLabel, i, attempts, res.Code))
		}
		if i < attempts {
			timer := time.NewTimer(time.Duration(interval) * time.Millisecond)
			select {
			case <-ctx.Done():
				timer.Stop()
				return false, lastOutput, ctx.Err()
			case <-timer.C:
			}
		}
	}
	return false, lastOutput, fmt.Errorf("健康检查未通过（已尝试 %d 次）", attempts)
}
