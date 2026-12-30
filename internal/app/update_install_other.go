//go:build !windows && !darwin

package app

import "errors"

func installUpdate(downloadedPath, assetName string) (string, error) {
	return "", errors.New("当前平台暂不支持自动更新")
}
