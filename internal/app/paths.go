package app

import (
	"fmt"
	"os"
	"path/filepath"
)

// AppPaths 描述应用私有目录。
type AppPaths struct {
	DataDir          string `json:"dataDir"`
	DefaultBackupDir string `json:"defaultBackupDir"`
	LogsDir          string `json:"logsDir"`
	TempDir          string `json:"tempDir"`
}

// ResolvePaths 计算 %APPDATA%\CodeDeploy 下的私有目录并确保存在。
func ResolvePaths() AppPaths {
	configDir, err := os.UserConfigDir()
	if err != nil {
		configDir = os.TempDir()
	}
	dataDir := filepath.Join(configDir, "CodeDeploy")
	paths := AppPaths{
		DataDir:          dataDir,
		DefaultBackupDir: filepath.Join(dataDir, "backups"),
		LogsDir:          filepath.Join(dataDir, "logs"),
		TempDir:          filepath.Join(dataDir, "tmp"),
	}
	for _, dir := range []string{paths.DataDir, paths.DefaultBackupDir, paths.LogsDir, paths.TempDir} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			panic(fmt.Sprintf("无法创建应用目录 %s：%v", dir, err))
		}
	}
	return paths
}
