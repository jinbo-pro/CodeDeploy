//go:build darwin

package app

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// installUpdate 解压 zip 更新包并替换当前 .app 应用包，然后启动新版本。
func installUpdate(downloadedPath, assetName string) (string, error) {
	extractDir, err := os.MkdirTemp("", "codedeploy-update-extract-*")
	if err != nil {
		return "", fmt.Errorf("创建解压目录失败：%w", err)
	}
	defer os.RemoveAll(extractDir)

	if out, err := exec.Command("ditto", "-x", "-k", downloadedPath, extractDir).CombinedOutput(); err != nil {
		return "", fmt.Errorf("解压更新包失败：%v（%s）", err, strings.TrimSpace(string(out)))
	}
	newAppPath, err := findAppBundle(extractDir)
	if err != nil {
		return "", err
	}

	executable, err := os.Executable()
	if err != nil {
		return "", fmt.Errorf("获取当前应用路径失败：%w", err)
	}
	if resolved, err := filepath.EvalSymlinks(executable); err == nil {
		executable = resolved
	}
	currentAppPath := appBundleFromExecutable(executable)
	if currentAppPath == "" {
		return "", errors.New("当前不是从 .app 应用包运行，无法自动替换，请手动安装更新")
	}

	parentDir := filepath.Dir(currentAppPath)
	stageRoot, err := os.MkdirTemp(parentDir, ".codedeploy-update-*")
	if err != nil {
		return "", fmt.Errorf("当前应用目录不可写（%s），请手动安装更新", parentDir)
	}
	defer os.RemoveAll(stageRoot)

	stagedApp := filepath.Join(stageRoot, filepath.Base(currentAppPath))
	if out, err := exec.Command("ditto", newAppPath, stagedApp).CombinedOutput(); err != nil {
		return "", fmt.Errorf("准备新版本应用失败：%v（%s）", err, strings.TrimSpace(string(out)))
	}

	backupPath := filepath.Join(stageRoot, "old.app")
	if err := os.Rename(currentAppPath, backupPath); err != nil {
		return "", fmt.Errorf("替换应用失败：%w", err)
	}
	if err := os.Rename(stagedApp, currentAppPath); err != nil {
		_ = os.Rename(backupPath, currentAppPath)
		return "", fmt.Errorf("替换应用失败：%w", err)
	}
	if err := exec.Command("open", "-n", currentAppPath).Start(); err != nil {
		_ = os.RemoveAll(currentAppPath)
		_ = os.Rename(backupPath, currentAppPath)
		return "", fmt.Errorf("启动新版本失败：%w", err)
	}
	return "更新已安装，应用正在重新启动", nil
}

func findAppBundle(dir string) (string, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return "", fmt.Errorf("读取解压目录失败：%w", err)
	}
	for _, entry := range entries {
		if entry.IsDir() && strings.HasSuffix(strings.ToLower(entry.Name()), ".app") {
			return filepath.Join(dir, entry.Name()), nil
		}
	}
	return "", errors.New("更新包中未找到 .app 应用")
}

func appBundleFromExecutable(executable string) string {
	marker := string(os.PathSeparator) + "Contents" + string(os.PathSeparator) + "MacOS" + string(os.PathSeparator)
	idx := strings.Index(executable, marker)
	if idx <= 0 {
		return ""
	}
	bundle := executable[:idx]
	if !strings.HasSuffix(strings.ToLower(bundle), ".app") {
		return ""
	}
	return bundle
}
