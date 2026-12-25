package deploy

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"strings"
	"time"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
)

// ProgressHandler 上报上传进度。
type ProgressHandler func(transferred, total int64)

type ctxReader struct {
	ctx context.Context
	r   io.Reader
}

func (c *ctxReader) Read(p []byte) (int, error) {
	if err := c.ctx.Err(); err != nil {
		return 0, err
	}
	return c.r.Read(p)
}

// UploadFile 通过 SFTP 上传文件并上报进度。
func UploadFile(ctx context.Context, client *ssh.Client, localPath, remotePath string, onProgress ProgressHandler) error {
	info, err := os.Stat(localPath)
	if err != nil {
		return fmt.Errorf("读取本地上传文件失败：%w", err)
	}
	total := info.Size()
	file, err := os.Open(localPath)
	if err != nil {
		return fmt.Errorf("打开本地上传文件失败：%w", err)
	}
	defer file.Close()

	sc, err := sftp.NewClient(client)
	if err != nil {
		return fmt.Errorf("创建 SFTP 客户端失败：%w", err)
	}
	defer sc.Close()

	if dir := path.Dir(remotePath); dir != "" && dir != "." {
		if err := sc.MkdirAll(dir); err != nil {
			return fmt.Errorf("创建远程目录失败（%s）：%w", dir, err)
		}
	}
	remote, err := sc.OpenFile(remotePath, os.O_WRONLY|os.O_CREATE|os.O_TRUNC)
	if err != nil {
		return fmt.Errorf("打开远程文件失败（%s）：%w", remotePath, err)
	}
	defer remote.Close()

	reader := &ctxReader{ctx: ctx, r: file}
	buf := make([]byte, 64*1024)
	var transferred int64
	lastReport := time.Now()
	for {
		n, readErr := reader.Read(buf)
		if n > 0 {
			if _, writeErr := remote.Write(buf[:n]); writeErr != nil {
				if ctx.Err() != nil {
					return ctx.Err()
				}
				return fmt.Errorf("写入远程文件失败：%w", writeErr)
			}
			transferred += int64(n)
			if onProgress != nil && (time.Since(lastReport) >= 150*time.Millisecond || transferred == total) {
				lastReport = time.Now()
				onProgress(transferred, total)
			}
		}
		if readErr != nil {
			if errors.Is(readErr, io.EOF) {
				break
			}
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return fmt.Errorf("读取本地文件失败：%w", readErr)
		}
	}
	if onProgress != nil {
		onProgress(transferred, total)
	}
	return nil
}

// RemoteExists 判断远程路径是否存在。
func RemoteExists(ctx context.Context, client *ssh.Client, remotePath string) (bool, error) {
	res, err := ExecRemote(ctx, client, fmt.Sprintf("test -e %s && echo 1 || echo 0", quoteRemoteArg(remotePath)), ExecOptions{Timeout: 60 * time.Second})
	if err != nil {
		return false, err
	}
	return strings.TrimSpace(res.Output) == "1", nil
}

// RemoteDirExists 判断远程目录是否存在。
func RemoteDirExists(ctx context.Context, client *ssh.Client, remoteDir string) (bool, error) {
	res, err := ExecRemote(ctx, client, fmt.Sprintf("test -d %s && echo 1 || echo 0", quoteRemoteArg(remoteDir)), ExecOptions{Timeout: 60 * time.Second})
	if err != nil {
		return false, err
	}
	return strings.TrimSpace(res.Output) == "1", nil
}

// EnsureRemoteDir 检查远程目录，不存在时按 autoCreate 决定创建或报错。
func EnsureRemoteDir(ctx context.Context, client *ssh.Client, remoteDir string, autoCreate bool, onLine LineHandler) error {
	exists, err := RemoteDirExists(ctx, client, remoteDir)
	if err != nil {
		return err
	}
	if exists {
		return nil
	}
	if !autoCreate {
		return fmt.Errorf("远程目录不存在：%s（可开启「自动创建目录」）", remoteDir)
	}
	if onLine != nil {
		onLine("system", "远程目录不存在，自动创建："+remoteDir)
	}
	_, err = ExecRemote(ctx, client, "mkdir -p "+quoteRemoteArg(remoteDir), ExecOptions{Timeout: 60 * time.Second})
	if err != nil {
		return fmt.Errorf("创建远程目录失败：%w", err)
	}
	return nil
}

// RemoteRenameIfExists 若源文件存在则重命名为目标文件名，返回是否执行了重命名。
func RemoteRenameIfExists(ctx context.Context, client *ssh.Client, dir, oldName, newName string, onLine LineHandler) (bool, error) {
	src := path.Join(dir, oldName)
	dst := path.Join(dir, newName)
	exists, err := RemoteExists(ctx, client, src)
	if err != nil {
		return false, err
	}
	if !exists {
		if onLine != nil {
			onLine("system", fmt.Sprintf("%s 不存在，无需备份", src))
		}
		return false, nil
	}
	_, err = ExecRemote(ctx, client, fmt.Sprintf("mv %s %s", quoteRemoteArg(src), quoteRemoteArg(dst)), ExecOptions{Timeout: 60 * time.Second})
	if err != nil {
		return false, err
	}
	if onLine != nil {
		onLine("system", fmt.Sprintf("备份成功：%s 重命名为 %s", src, dst))
	}
	return true, nil
}
