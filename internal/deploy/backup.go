package deploy

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"
)

// backupMeta 写入本地备份目录的元信息（不含任何密码）。
type backupMeta struct {
	TaskID        string   `json:"taskId"`
	TaskName      string   `json:"taskName"`
	ProjectPath   string   `json:"projectPath"`
	Type          string   `json:"type"`
	ArtifactPath  string   `json:"artifactPath"`
	ArtifactName  string   `json:"artifactName"`
	Version       string   `json:"version"`
	ServerHost    string   `json:"serverHost"`
	ServerPort    int      `json:"serverPort"`
	Username      string   `json:"username"`
	DeployDirs    []string `json:"deployDirs,omitempty"`
	RemotePath    string   `json:"remotePath,omitempty"`
	CreatedAt     int64    `json:"createdAt"`
}

// LocalBackup 把产物复制到 <backupDir>/<taskId>/<version>-<文件名> 并写入元信息。
func LocalBackup(req DeployRequest, defaultBackupDir, artifactPath, artifactName, version string) (string, int64, error) {
	backupRoot := ExpandHome(req.BackupDir)
	if backupRoot == "" {
		backupRoot = defaultBackupDir
	}
	dir := filepath.Join(backupRoot, req.TaskID)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", 0, fmt.Errorf("创建本地备份目录失败：%w", err)
	}
	dest := filepath.Join(dir, version+"-"+artifactName)
	if err := copyFile(artifactPath, dest); err != nil {
		return "", 0, fmt.Errorf("本地备份失败：%w", err)
	}
	info, err := os.Stat(dest)
	var size int64
	if err == nil {
		size = info.Size()
	}
	meta := backupMeta{
		TaskID:       req.TaskID,
		TaskName:     req.TaskName,
		ProjectPath:  req.ProjectPath,
		Type:         req.Type,
		ArtifactPath: req.ArtifactPath,
		ArtifactName: artifactName,
		Version:      version,
		ServerHost:   req.Server.Host,
		ServerPort:   req.Server.Port,
		Username:     req.Server.Username,
		DeployDirs:   req.DeployDirs,
		RemotePath:   req.RemotePath,
		CreatedAt:    time.Now().UnixMilli(),
	}
	encoded, err := json.MarshalIndent(meta, "", "  ")
	if err != nil {
		return "", 0, err
	}
	if err := os.WriteFile(filepath.Join(dir, version+".meta.json"), encoded, 0o644); err != nil {
		return "", 0, fmt.Errorf("写入备份元信息失败：%w", err)
	}
	return dest, size, nil
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		_ = os.Remove(dst)
		return err
	}
	return out.Close()
}
