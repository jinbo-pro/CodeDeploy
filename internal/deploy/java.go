package deploy

import (
	"context"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"
)

// runJavaPipeline 执行 Java 项目内置流水线。
func (r *runState) runJavaPipeline(ctx context.Context) error {
	if _, _, err := r.javaRemoteInfo(); err != nil {
		return err
	}
	if err := r.runBuild(ctx); err != nil {
		return err
	}
	if err := r.prepareJavaArtifact(ctx); err != nil {
		return err
	}
	if err := r.localBackupIfNeeded(ctx); err != nil {
		return err
	}
	if err := r.connect(ctx); err != nil {
		return err
	}
	if err := r.uploadJavaArtifact(ctx); err != nil {
		return err
	}
	if err := r.restartJava(ctx); err != nil {
		return err
	}
	return nil
}

func (r *runState) javaRemoteInfo() (jarDir, targetName string, err error) {
	remotePath := strings.TrimSpace(r.req.RemotePath)
	if remotePath == "" {
		return "", "", fmt.Errorf("远端 jar 路径不能为空")
	}
	return path.Dir(remotePath), path.Base(remotePath), nil
}

// prepareJavaArtifact 校验 jar 产物必须存在且为文件。
func (r *runState) prepareJavaArtifact(ctx context.Context) error {
	if r.artifactPrepared {
		return nil
	}
	localPath, err := r.resolveArtifactPath()
	if err != nil {
		return err
	}
	info, err := os.Stat(localPath)
	if err != nil {
		if os.IsNotExist(err) {
			return fmt.Errorf("jar 产物不存在：%s", localPath)
		}
		return fmt.Errorf("读取 jar 产物失败：%w", err)
	}
	if info.IsDir() {
		return fmt.Errorf("Java 任务的产物必须是 jar 文件：%s", localPath)
	}
	r.artifactLocal = localPath
	r.artifactName = filepath.Base(localPath)
	r.artifactIsDir = false
	r.artifactPrepared = true
	r.log("info", "validate", "system", fmt.Sprintf("校验产物成功：%s（%.2f MB）", localPath, float64(info.Size())/1024/1024))
	return nil
}

// uploadJavaArtifact 先上传临时文件，再备份旧 jar 并原子替换。
func (r *runState) uploadJavaArtifact(ctx context.Context) error {
	if err := r.prepareJavaArtifact(ctx); err != nil {
		return err
	}
	if r.client == nil {
		return fmt.Errorf("upload 钩子需要远程连接")
	}
	jarDir, targetName, err := r.javaRemoteInfo()
	if err != nil {
		return err
	}
	remotePath := strings.TrimSpace(r.req.RemotePath)
	r.step("upload", "上传 jar 到 "+remotePath)
	if err := EnsureRemoteDir(ctx, r.client, jarDir, r.req.AutoCreateDir, r.remoteLine("upload")); err != nil {
		return err
	}
	tempRemote := remotePath + ".uploading"
	r.log("info", "upload", "system", fmt.Sprintf("开始上传：%s -> %s", r.artifactLocal, tempRemote))
	started := time.Now()
	err = UploadFile(ctx, r.client, r.artifactLocal, tempRemote, func(transferred, total int64) {
		r.emitProgress("upload", transferred, total)
	})
	if err != nil {
		return fmt.Errorf("上传失败：%w", err)
	}
	r.log("success", "upload", "system", fmt.Sprintf("上传临时文件成功：%s（耗时 %.1fs）", tempRemote, time.Since(started).Seconds()))

	if r.req.BackupMode == "remote" && !r.remoteBackedUp {
		r.step("remote-backup", "执行远程备份")
		version := r.version()
		newName := version + "-" + targetName
		if _, err := RemoteRenameIfExists(ctx, r.client, jarDir, targetName, newName, r.remoteLine("remote-backup")); err != nil {
			return err
		}
		r.remoteBackedUp = true
	}

	r.step("upload", "替换线上 jar")
	command := fmt.Sprintf("mv -f %s %s", quoteRemoteArg(tempRemote), quoteRemoteArg(remotePath))
	if _, err := ExecRemote(ctx, r.client, command, ExecOptions{Timeout: 2 * time.Minute, OnLine: r.remoteLine("upload")}); err != nil {
		return fmt.Errorf("替换 jar 失败：%w", err)
	}
	r.log("success", "upload", "system", "jar 替换成功："+remotePath)
	return nil
}

// restartJava 执行重启命令（可选 su - root 提权）。
func (r *runState) restartJava(ctx context.Context) error {
	jarDir, _, err := r.javaRemoteInfo()
	if err != nil {
		return err
	}
	command := strings.TrimSpace(r.req.RestartCommand)
	if command == "" {
		command = "./restart.sh"
	}
	r.step("restart", fmt.Sprintf("执行重启命令：%s（目录 %s%s）", command, jarDir, map[bool]string{true: "，提权 root", false: ""}[r.req.ElevateToRoot]))
	err = RestartJava(ctx, r.client, r.req.Server, jarDir, command, r.req.ElevateToRoot, r.remoteLine("restart"))
	if err != nil {
		return err
	}
	r.log("success", "restart", "system", "重启命令执行完成")
	return nil
}
