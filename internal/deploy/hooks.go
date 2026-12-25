package deploy

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"
	"time"
)

// runHookPipeline 按钩子方案阶段执行部署流程。
func (r *runState) runHookPipeline(ctx context.Context) error {
	if r.req.Type == "java" {
		jarDir, _, err := r.javaRemoteInfo()
		if err != nil {
			return err
		}
		r.deployDirs = []string{jarDir}
	} else {
		r.deployDirs = r.deployDirsOrDefault()
	}

	if err := r.runBuild(ctx); err != nil {
		return err
	}

	err := r.runHookStages(ctx)
	if err != nil {
		if ctx.Err() == nil {
			if hookErr := r.runStage(ctx, "onError"); hookErr != nil {
				r.log("error", "onError", "system", "onError 钩子执行失败："+hookErr.Error())
			}
		}
		return err
	}
	return nil
}

func (r *runState) runHookStages(ctx context.Context) error {
	if err := r.runStage(ctx, "beforeUpload"); err != nil {
		return err
	}
	if err := r.connect(ctx); err != nil {
		return err
	}
	if r.req.ConnectTest {
		return nil
	}
	if err := r.runStage(ctx, "afterConnect"); err != nil {
		return err
	}
	for _, dir := range r.deployDirs {
		r.currentDir = dir
		r.skipCurrentDir = false
		if err := r.runStage(ctx, "upload"); err != nil {
			return err
		}
		if r.skipCurrentDir {
			continue
		}
		if err := r.runStage(ctx, "afterUpload"); err != nil {
			return err
		}
	}
	return r.runStage(ctx, "onSuccess")
}

func (r *runState) runStage(ctx context.Context, stage string) error {
	if r.req.Hooks == nil {
		return nil
	}
	specs := r.req.Hooks.Stages[stage]
	for i, spec := range specs {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if (stage == "upload" || stage == "afterUpload") && r.skipCurrentDir {
			return nil
		}
		name := spec.Name
		if name == "" {
			name = spec.Builtin
		}
		label := fmt.Sprintf("[hook:%s %d/%d] %s", stage, i+1, len(specs), name)
		step := "hook:" + stage
		r.step(step, label)
		if spec.Kind == "command" && spec.Command != "" {
			r.log("info", step, "system", "> "+spec.Command)
		}

		hookCtx := ctx
		var cancel context.CancelFunc
		if spec.Timeout > 0 {
			hookCtx, cancel = context.WithTimeout(ctx, time.Duration(spec.Timeout)*time.Millisecond)
		}
		started := time.Now()
		var err error
		if spec.Kind == "builtin" {
			err = r.runBuiltinHook(hookCtx, stage, spec)
		} else {
			err = r.runCommandHook(hookCtx, stage, spec)
		}
		if cancel != nil {
			cancel()
		}
		if err != nil {
			if hookCtx.Err() == context.DeadlineExceeded {
				err = fmt.Errorf("钩子 %s 执行超时（%dms）", name, spec.Timeout)
			}
			if spec.ContinueOnError {
				r.log("warn", step, "system", fmt.Sprintf("%s 执行失败，已按「失败后继续」跳过（%.1fs）：%v", label, time.Since(started).Seconds(), err))
				continue
			}
			return fmt.Errorf("%s 执行失败：%w", label, err)
		}
		r.log("success", step, "system", fmt.Sprintf("%s 执行成功（%.1fs）", label, time.Since(started).Seconds()))
	}
	return nil
}

func (r *runState) runBuiltinHook(ctx context.Context, stage string, spec HookSpec) error {
	switch spec.Builtin {
	case "compress":
		if r.req.Type == "java" {
			r.log("info", "hook:"+stage, "system", "Java 任务无需压缩，跳过 compress")
			return nil
		}
		return r.prepareFrontendArtifact(ctx)
	case "backup":
		return r.runBuiltinBackup(ctx, stage)
	case "upload":
		if r.req.Type == "java" {
			return r.uploadJavaArtifact(ctx)
		}
		if strings.TrimSpace(r.currentDir) == "" {
			return fmt.Errorf("未指定部署目录，无法执行 upload")
		}
		return r.uploadFrontendDir(ctx, r.currentDir)
	case "extract":
		if r.req.Type == "java" {
			r.log("info", "hook:"+stage, "system", "Java 任务无需解压，跳过 extract")
			return nil
		}
		if strings.TrimSpace(r.currentDir) == "" {
			return fmt.Errorf("未指定部署目录，无法执行 extract")
		}
		return r.extractFrontendDir(ctx, r.currentDir)
	case "restart":
		if r.req.Type != "java" {
			r.log("info", "hook:"+stage, "system", "前端任务无需重启，跳过 restart")
			return nil
		}
		if r.client == nil {
			return fmt.Errorf("restart 钩子需要远程连接")
		}
		return r.restartJava(ctx)
	case "notify":
		message := fmt.Sprintf("%s %s完成", r.req.TaskName, map[bool]string{true: "连接测试", false: "部署"}[r.req.ConnectTest])
		r.log("success", "hook:"+stage, "system", message)
		if r.engine.opts.Notify != nil {
			title := "CodeDeploy · 部署成功"
			if r.req.ConnectTest {
				title = "CodeDeploy · 连接测试成功"
			}
			r.engine.opts.Notify(title, message)
		}
		return nil
	default:
		return fmt.Errorf("未知的内置钩子：%s", spec.Builtin)
	}
}

func (r *runState) runBuiltinBackup(ctx context.Context, stage string) error {
	switch r.req.BackupMode {
	case "", "none":
		r.log("info", "hook:"+stage, "system", "备份方式为 none，跳过 backup")
		return nil
	case "local":
		return r.localBackupIfNeeded(ctx)
	case "remote":
		if r.client == nil {
			return fmt.Errorf("backup 钩子需要远程连接")
		}
		r.step("remote-backup", "执行远程备份")
		version := r.version()
		if r.req.Type == "java" {
			if err := r.prepareJavaArtifact(ctx); err != nil {
				return err
			}
			jarDir, targetName, err := r.javaRemoteInfo()
			if err != nil {
				return err
			}
			_, err = RemoteRenameIfExists(ctx, r.client, jarDir, targetName, version+"-"+targetName, r.remoteLine("remote-backup"))
			if err == nil {
				r.remoteBackedUp = true
			}
			return err
		}
		if err := r.prepareFrontendArtifact(ctx); err != nil {
			return err
		}
		for _, dir := range r.deployDirs {
			if _, err := RemoteRenameIfExists(ctx, r.client, dir, r.artifactName, version+"-"+r.artifactName, r.remoteLine("remote-backup")); err != nil {
				return err
			}
		}
		r.remoteBackedUp = true
		return nil
	default:
		return fmt.Errorf("不支持的备份方式：%s", r.req.BackupMode)
	}
}

func (r *runState) runCommandHook(ctx context.Context, stage string, spec HookSpec) error {
	step := "hook:" + stage
	command := strings.TrimSpace(spec.Command)
	if command == "" {
		return fmt.Errorf("自定义钩子 %s 缺少命令", spec.Name)
	}
	target := resolveHookTarget(stage, spec, r.client != nil)
	if target == "remote" {
		if r.client == nil {
			return fmt.Errorf("钩子 %s 需要远程连接，但当前未连接服务器", spec.Name)
		}
		result, err := ExecRemote(ctx, r.client, command, ExecOptions{
			Timeout:      time.Duration(spec.Timeout) * time.Millisecond,
			AllowFailure: spec.AllowFailure,
			OnLine:       r.remoteLine(step),
		})
		if err != nil {
			return err
		}
		if result.Code != 0 && spec.AllowFailure {
			r.log("warn", step, "system", fmt.Sprintf("钩子 %s 退出码为 %d，已按「非 0 仅告警」忽略", spec.Name, result.Code))
		}
		return nil
	}

	cwd := strings.TrimSpace(spec.Cwd)
	if cwd == "" {
		cwd = r.req.ProjectPath
	} else if !filepath.IsAbs(cwd) {
		cwd = filepath.Join(r.req.ProjectPath, cwd)
	}
	err := RunLocalCommand(ctx, command, cwd, nil, func(stream, text string) {
		level := "info"
		if stream == "stderr" {
			level = "warn"
		}
		r.log(level, step, stream, text)
	})
	if err != nil && spec.AllowFailure {
		r.log("warn", step, "system", fmt.Sprintf("本地钩子 %s 非 0 退出，已按「非 0 仅告警」忽略：%v", spec.Name, err))
		return nil
	}
	return err
}

func resolveHookTarget(stage string, spec HookSpec, connected bool) string {
	if spec.Target == "local" || spec.Target == "remote" {
		return spec.Target
	}
	switch stage {
	case "afterConnect", "upload", "afterUpload":
		return "remote"
	case "beforeUpload":
		return "local"
	default:
		if connected {
			return "remote"
		}
		return "local"
	}
}

