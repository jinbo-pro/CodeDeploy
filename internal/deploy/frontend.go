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

// runFrontendPipeline 执行前端项目内置流水线。
func (r *runState) runFrontendPipeline(ctx context.Context) error {
	dirs := r.deployDirsOrDefault()
	if len(dirs) == 0 {
		return fmt.Errorf("缺少部署目录")
	}
	r.deployDirs = dirs

	if err := r.runBuild(ctx); err != nil {
		return err
	}
	if err := r.prepareFrontendArtifact(ctx); err != nil {
		return err
	}
	if err := r.localBackupIfNeeded(ctx); err != nil {
		return err
	}
	if err := r.connect(ctx); err != nil {
		return err
	}
	if err := r.remoteBackupFrontend(ctx); err != nil {
		return err
	}
	for _, dir := range dirs {
		r.currentDir = dir
		if err := r.uploadFrontendDir(ctx, dir); err != nil {
			return err
		}
		if err := r.extractFrontendDir(ctx, dir); err != nil {
			return err
		}
	}
	return nil
}

// prepareFrontendArtifact 解析产物：目录打包为 tar.gz，文件直接使用。
func (r *runState) prepareFrontendArtifact(ctx context.Context) error {
	if r.artifactPrepared {
		return nil
	}
	r.step("archive", "处理本地产物")
	localPath, err := r.resolveArtifactPath()
	if err != nil {
		return err
	}
	info, err := os.Stat(localPath)
	if err != nil {
		if os.IsNotExist(err) {
			return fmt.Errorf("产物路径不存在：%s", localPath)
		}
		return fmt.Errorf("读取产物失败：%w", err)
	}
	if info.IsDir() {
		zipName := strings.TrimSpace(r.req.ZipName)
		if zipName == "" {
			zipName = "dist.tar.gz"
		}
		if r.tempDir == "" {
			baseTemp := r.engine.opts.TempDir
			if baseTemp == "" {
				baseTemp = os.TempDir()
			}
			r.tempDir = filepath.Join(baseTemp, "runs", r.req.RunID)
		}
		dest := filepath.Join(r.tempDir, zipName)
		started := time.Now()
		r.log("info", "archive", "system", fmt.Sprintf("开始打包目录：%s -> %s", localPath, zipName))
		if err := TarGzDir(ctx, localPath, dest); err != nil {
			return err
		}
		r.artifactLocal = dest
		r.artifactName = zipName
		r.artifactIsDir = true
		r.artifactPrepared = true
		if fi, statErr := os.Stat(dest); statErr == nil {
			r.log("success", "archive", "system", fmt.Sprintf("打包完成：%s（%.2f MB，耗时 %.1fs）", zipName, float64(fi.Size())/1024/1024, time.Since(started).Seconds()))
		}
		return nil
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("产物路径不是普通文件或目录：%s", localPath)
	}
	r.artifactLocal = localPath
	r.artifactName = filepath.Base(localPath)
	r.artifactIsDir = false
	r.artifactPrepared = true
	r.log("info", "archive", "system", fmt.Sprintf("使用文件产物：%s（%.2f MB）", localPath, float64(info.Size())/1024/1024))
	return nil
}

// localBackupIfNeeded 在 backup == local 时复制产物到本地备份目录。
func (r *runState) localBackupIfNeeded(ctx context.Context) error {
	if r.req.BackupMode != "local" {
		return nil
	}
	if r.req.Type == "java" {
		if err := r.prepareJavaArtifact(ctx); err != nil {
			return err
		}
	} else {
		if err := r.prepareFrontendArtifact(ctx); err != nil {
			return err
		}
	}
	r.step("local-backup", "执行本地备份")
	version := r.version()
	backupPath, size, err := LocalBackup(r.req, r.engine.opts.DefaultBackupDir, r.artifactLocal, r.artifactName, version)
	if err != nil {
		return err
	}
	r.backupPath = backupPath
	r.backupSize = size
	r.log("success", "local-backup", "system", fmt.Sprintf("本地备份成功：%s（%.2f MB）", backupPath, float64(size)/1024/1024))
	return nil
}

// remoteBackupFrontend 前端任务远程备份：重命名旧压缩包。
func (r *runState) remoteBackupFrontend(ctx context.Context) error {
	if r.req.BackupMode != "remote" {
		return nil
	}
	if err := r.prepareFrontendArtifact(ctx); err != nil {
		return err
	}
	r.step("remote-backup", "执行远程备份")
	version := r.version()
	for _, dir := range r.deployDirsOrDefault() {
		newName := version + "-" + r.artifactName
		if _, err := RemoteRenameIfExists(ctx, r.client, dir, r.artifactName, newName, r.remoteLine("remote-backup")); err != nil {
			return err
		}
	}
	r.remoteBackedUp = true
	return nil
}

// uploadFrontendDir 上传前端产物到指定部署目录。
func (r *runState) uploadFrontendDir(ctx context.Context, dir string) error {
	if strings.TrimSpace(dir) == "" {
		return fmt.Errorf("部署目录不能为空")
	}
	if err := r.prepareFrontendArtifact(ctx); err != nil {
		return err
	}
	if r.client == nil {
		return fmt.Errorf("upload 钩子需要远程连接")
	}
	r.step("upload", "上传文件到 "+dir)
	if err := EnsureRemoteDir(ctx, r.client, dir, r.req.AutoCreateDir, r.remoteLine("upload")); err != nil {
		return err
	}
	remotePath := path.Join(dir, r.artifactName)
	r.log("info", "upload", "system", fmt.Sprintf("开始上传：%s -> %s", r.artifactLocal, remotePath))
	started := time.Now()
	err := UploadFile(ctx, r.client, r.artifactLocal, remotePath, func(transferred, total int64) {
		r.emitProgress("upload", transferred, total)
	})
	if err != nil {
		return fmt.Errorf("上传失败：%w", err)
	}
	r.log("success", "upload", "system", fmt.Sprintf("上传成功：%s（耗时 %.1fs）", remotePath, time.Since(started).Seconds()))
	return nil
}

// extractFrontendDir 在前端部署目录解压产物。
func (r *runState) extractFrontendDir(ctx context.Context, dir string) error {
	if !r.req.AutoExtract {
		return nil
	}
	r.step("extract", "解压 "+dir+"/"+r.artifactName)
	strip := r.req.StripComponents
	if strip < 0 {
		strip = 0
	}
	command := fmt.Sprintf("cd %s && tar -xzf %s --strip-components %d",
		quoteRemoteArg(dir), quoteRemoteArg(r.artifactName), strip)
	if _, err := ExecRemote(ctx, r.client, command, ExecOptions{OnLine: r.remoteLine("extract"), Timeout: 10 * time.Minute}); err != nil {
		return err
	}
	r.log("success", "extract", "system", "解压成功："+dir)
	return nil
}
