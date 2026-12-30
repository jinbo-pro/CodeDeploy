//go:build windows

package app

import (
	"fmt"
	"os/exec"
)

// installUpdate 静默启动 NSIS 安装程序；安装脚本会结束当前进程并在安装后重新启动应用。
func installUpdate(downloadedPath, assetName string) (string, error) {
	cmd := exec.Command(downloadedPath, "/S")
	if err := cmd.Start(); err != nil {
		return "", fmt.Errorf("启动安装程序失败：%w", err)
	}
	return "更新安装程序已启动，应用将自动退出并完成更新", nil
}
