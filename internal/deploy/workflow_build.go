package deploy

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"
)

// execBuildNode 执行构建节点：在项目目录（或指定工作目录）执行本地构建命令。
func (r *workflowRunState) execBuildNode(ctx context.Context, stage WorkflowStageSpec, node WorkflowNodeSpec) workflowNodeOutcome {
	command := strings.TrimSpace(node.Command)
	if command == "" {
		r.logNode(stage, node, "info", "system", "未配置构建命令，跳过构建")
		return workflowNodeOutcome{status: "success", summary: "未配置构建命令，已跳过"}
	}
	cwd := r.resolveLocalCwd(node.Cwd)
	if info, err := os.Stat(cwd); err != nil || !info.IsDir() {
		return workflowNodeOutcome{status: "failed", errText: fmt.Sprintf("工作目录不存在：%s", cwd)}
	}
	r.logNode(stage, node, "info", "system", fmt.Sprintf("工作目录：%s", cwd))
	r.logNode(stage, node, "info", "system", "> "+command)
	started := time.Now()
	err := RunLocalCommand(ctx, command, cwd, node.Env, r.nodeLineHandler(stage, node, ""))
	if err != nil {
		if ctx.Err() != nil || errors.Is(err, context.Canceled) {
			return workflowNodeOutcome{status: "canceled", errText: "已取消"}
		}
		return workflowNodeOutcome{status: "failed", errText: err.Error()}
	}
	elapsed := time.Since(started)
	r.logNode(stage, node, "success", "system", fmt.Sprintf("构建完成，耗时 %.1fs", elapsed.Seconds()))
	return workflowNodeOutcome{status: "success", summary: fmt.Sprintf("构建耗时 %.1fs", elapsed.Seconds())}
}

// execCommandNode 执行自定义命令节点：本地或指定远程服务器。
func (r *workflowRunState) execCommandNode(ctx context.Context, stage WorkflowStageSpec, node WorkflowNodeSpec) workflowNodeOutcome {
	command := strings.TrimSpace(node.Command)
	if command == "" {
		return workflowNodeOutcome{status: "failed", errText: "未配置执行命令"}
	}
	target := strings.TrimSpace(node.Target)
	if target == "" {
		target = "local"
	}

	if target == "remote" {
		if len(node.Servers) == 0 {
			return workflowNodeOutcome{status: "failed", errText: "远程命令未指定目标服务器"}
		}
		succeeded := 0
		for _, tgt := range node.Servers {
			if ctx.Err() != nil {
				return workflowNodeOutcome{status: "canceled", errText: "已取消", summary: fmt.Sprintf("已执行 %d/%d 台", succeeded, len(node.Servers))}
			}
			client, sshTarget, err := r.getClient(tgt.ServerID)
			if err != nil {
				return workflowNodeOutcome{status: "failed", errText: err.Error(), summary: fmt.Sprintf("已执行 %d/%d 台", succeeded, len(node.Servers))}
			}
			label := serverDisplay(sshTarget)
			cmd := command
			if cwd := strings.TrimSpace(node.Cwd); cwd != "" {
				cmd = fmt.Sprintf("cd %s && %s", quoteRemoteArg(cwd), command)
			}
			r.logNode(stage, node, "info", "system", fmt.Sprintf("[%s] > %s", label, cmd))
			timeout := time.Duration(node.TimeoutMs) * time.Millisecond
			if node.TimeoutMs <= 0 {
				timeout = 30 * time.Minute
			}
			if _, err := ExecRemote(ctx, client, cmd, ExecOptions{Timeout: timeout, OnLine: r.nodeLineHandler(stage, node, label)}); err != nil {
				if ctx.Err() != nil {
					return workflowNodeOutcome{status: "canceled", errText: "已取消", summary: fmt.Sprintf("已执行 %d/%d 台", succeeded, len(node.Servers))}
				}
				return workflowNodeOutcome{status: "failed", errText: fmt.Sprintf("服务器 %s 执行命令失败：%v", label, err), summary: fmt.Sprintf("已执行 %d/%d 台", succeeded, len(node.Servers))}
			}
			r.logNode(stage, node, "success", "system", fmt.Sprintf("[%s] 命令执行完成", label))
			succeeded++
		}
		return workflowNodeOutcome{status: "success", summary: fmt.Sprintf("%d 台服务器命令执行完成", succeeded)}
	}

	cwd := r.resolveLocalCwd(node.Cwd)
	if info, err := os.Stat(cwd); err != nil || !info.IsDir() {
		return workflowNodeOutcome{status: "failed", errText: fmt.Sprintf("工作目录不存在：%s", cwd)}
	}
	r.logNode(stage, node, "info", "system", "> "+command)
	cmdCtx := ctx
	var cancel context.CancelFunc
	if node.TimeoutMs > 0 {
		cmdCtx, cancel = context.WithTimeout(ctx, time.Duration(node.TimeoutMs)*time.Millisecond)
		defer cancel()
	}
	if err := RunLocalCommand(cmdCtx, command, cwd, node.Env, r.nodeLineHandler(stage, node, "")); err != nil {
		if ctx.Err() != nil || errors.Is(err, context.Canceled) {
			return workflowNodeOutcome{status: "canceled", errText: "已取消"}
		}
		if errors.Is(cmdCtx.Err(), context.DeadlineExceeded) {
			return workflowNodeOutcome{status: "failed", errText: fmt.Sprintf("命令执行超时（%dms）", node.TimeoutMs)}
		}
		return workflowNodeOutcome{status: "failed", errText: err.Error()}
	}
	return workflowNodeOutcome{status: "success", summary: "命令执行完成"}
}

// execNotifyNode 发送系统通知。
func (r *workflowRunState) execNotifyNode(ctx context.Context, stage WorkflowStageSpec, node WorkflowNodeSpec) workflowNodeOutcome {
	title := strings.TrimSpace(node.Title)
	if title == "" {
		title = "CodeDeploy · 工作流通知"
	}
	message := strings.TrimSpace(node.Message)
	if message == "" {
		message = fmt.Sprintf("工作流「%s」节点「%s」已执行", r.req.WorkflowName, nodeLabel(node))
	}
	r.logNode(stage, node, "info", "system", fmt.Sprintf("发送系统通知：%s - %s", title, message))
	if r.engine.opts.Notify != nil {
		r.engine.opts.Notify(title, message)
	}
	return workflowNodeOutcome{status: "success", summary: "通知已发送"}
}
