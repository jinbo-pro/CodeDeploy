package app

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/gen2brain/beeep"
	"github.com/wailsapp/wails/v3/pkg/application"

	"codedeploy/internal/deploy"
)

const textFileLimit = 32 * 1024 * 1024

// FileFilter 是文件对话框过滤器。
type FileFilter struct {
	DisplayName string `json:"displayName"`
	Pattern     string `json:"pattern"`
}

// SystemService 提供应用私有目录、文件对话框与文件读写能力。
type SystemService struct {
	paths  AppPaths
	getApp func() *application.App
}

func NewSystemService(paths AppPaths, getApp func() *application.App) *SystemService {
	return &SystemService{paths: paths, getApp: getApp}
}

func (s *SystemService) GetPaths() AppPaths {
	return s.paths
}

func (s *SystemService) mainWindow() application.Window {
	if s.getApp == nil {
		return nil
	}
	app := s.getApp()
	if app == nil {
		return nil
	}
	if win, ok := app.Window.GetByName("main"); ok {
		return win
	}
	return nil
}

// SelectDirectory 弹出原生目录选择对话框。
func (s *SystemService) SelectDirectory(title string) (string, error) {
	app := s.requireApp()
	if title == "" {
		title = "选择目录"
	}
	dialog := app.Dialog.OpenFile().CanChooseDirectories(true).CanChooseFiles(false).SetTitle(title)
	if win := s.mainWindow(); win != nil {
		dialog.AttachToWindow(win)
	}
	selected, err := dialog.PromptForSingleSelection()
	if err != nil {
		return "", err
	}
	return selected, nil
}

// SelectFile 弹出原生文件选择对话框。
func (s *SystemService) SelectFile(title string, filters []FileFilter) (string, error) {
	app := s.requireApp()
	if title == "" {
		title = "选择文件"
	}
	dialog := app.Dialog.OpenFile().CanChooseDirectories(false).CanChooseFiles(true).SetTitle(title)
	for _, f := range filters {
		if strings.TrimSpace(f.Pattern) == "" {
			continue
		}
		dialog.AddFilter(f.DisplayName, f.Pattern)
	}
	if win := s.mainWindow(); win != nil {
		dialog.AttachToWindow(win)
	}
	selected, err := dialog.PromptForSingleSelection()
	if err != nil {
		return "", err
	}
	return selected, nil
}

// SelectSavePath 弹出原生保存文件对话框。
func (s *SystemService) SelectSavePath(title, defaultName string) (string, error) {
	app := s.requireApp()
	if title == "" {
		title = "保存文件"
	}
	options := &application.SaveFileDialogOptions{
		Title:    title,
		Filename: defaultName,
		Window:   s.mainWindow(),
	}
	if strings.HasSuffix(strings.ToLower(defaultName), ".json") {
		options.Filters = []application.FileFilter{{DisplayName: "JSON 文件 (*.json)", Pattern: "*.json"}}
	}
	dialog := app.Dialog.SaveFileWithOptions(options)
	return dialog.PromptForSingleSelection()
}

// ReadTextFile 读取文本文件（限制 32MB）。
func (s *SystemService) ReadTextFile(path string) (string, error) {
	path = deploy.ExpandHome(strings.TrimSpace(path))
	info, err := os.Stat(path)
	if err != nil {
		return "", fmt.Errorf("无法读取文件：%w", err)
	}
	if info.Size() > textFileLimit {
		return "", fmt.Errorf("文件不能超过 %d MB", textFileLimit/1024/1024)
	}
	content, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("无法读取文件：%w", err)
	}
	return string(content), nil
}

// WriteTextFile 写入文本文件。
func (s *SystemService) WriteTextFile(path, content string) error {
	if len(content) > textFileLimit {
		return fmt.Errorf("写入内容不能超过 %d MB", textFileLimit/1024/1024)
	}
	if dir := filepath.Dir(path); dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return fmt.Errorf("创建目录失败：%w", err)
		}
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		return fmt.Errorf("无法写入文件：%w", err)
	}
	return nil
}

// OpenInExplorer 在系统文件管理器中打开目录（或定位文件）。
func (s *SystemService) OpenInExplorer(path string) error {
	path = deploy.ExpandHome(path)
	if path == "" {
		return errors.New("路径不能为空")
	}
	info, err := os.Stat(path)
	if err != nil {
		return fmt.Errorf("路径不存在：%s", path)
	}
	cleanPath := filepath.Clean(path)
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		if info.IsDir() {
			cmd = exec.Command("explorer.exe", cleanPath)
		} else {
			cmd = exec.Command("explorer.exe", "/select,"+cleanPath)
		}
	case "darwin":
		if info.IsDir() {
			cmd = exec.Command("open", cleanPath)
		} else {
			cmd = exec.Command("open", "-R", cleanPath)
		}
	default:
		if info.IsDir() {
			cmd = exec.Command("xdg-open", cleanPath)
		} else {
			cmd = exec.Command("xdg-open", filepath.Dir(cleanPath))
		}
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("打开文件管理器失败：%w", err)
	}
	return nil
}

// PathKind 检查路径类型，返回 "dir" 或 "file"；路径不存在时返回错误。
func (s *SystemService) PathKind(path string) (string, error) {
	path = deploy.ExpandHome(strings.TrimSpace(path))
	if path == "" {
		return "", errors.New("路径不能为空")
	}
	info, err := os.Stat(path)
	if err != nil {
		return "", fmt.Errorf("路径不存在：%s", path)
	}
	if info.IsDir() {
		return "dir", nil
	}
	return "file", nil
}

// EnsureDir 确保目录存在。
func (s *SystemService) EnsureDir(path string) error {
	path = deploy.ExpandHome(path)
	if path == "" {
		return errors.New("路径不能为空")
	}
	if err := os.MkdirAll(path, 0o755); err != nil {
		return fmt.Errorf("创建目录失败：%w", err)
	}
	return nil
}

// RemoveFile 删除单个本地备份文件（文件不存在时视为成功）。
func (s *SystemService) RemoveFile(path string) error {
	path = strings.TrimSpace(path)
	if path == "" {
		return errors.New("路径不能为空")
	}
	if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
		return fmt.Errorf("删除文件失败：%w", err)
	}
	return nil
}

func (s *SystemService) requireApp() *application.App {
	if s.getApp == nil {
		return nil
	}
	app := s.getApp()
	if app == nil {
		panic("应用尚未就绪")
	}
	return app
}

// ServerService 提供 SSH 连接测试。
type ServerService struct{}

func (s *ServerService) TestConnection(target deploy.SSHTarget) error {
	return deploy.TestSSHConnection(target)
}

// DeployService 暴露部署执行与取消。
type DeployService struct {
	Engine *deploy.Engine
}

func (s *DeployService) RunDeploy(req deploy.DeployRequest) (deploy.DeployResult, error) {
	return s.Engine.RunDeploy(req)
}

func (s *DeployService) CancelDeploy(runID string) error {
	return s.Engine.CancelDeploy(runID)
}

// WorkflowService 暴露工作流的执行与取消。
type WorkflowService struct {
	Engine *deploy.Engine
}

func (s *WorkflowService) RunWorkflow(req deploy.WorkflowRequest) (deploy.WorkflowResult, error) {
	return s.Engine.RunWorkflow(req)
}

func (s *WorkflowService) CancelWorkflow(runID string) error {
	return s.Engine.CancelWorkflow(runID)
}

// NotifyService 发送系统通知（Windows / macOS）。
type NotifyService struct{}

func (s *NotifyService) Notify(title, body string) error {
	if strings.TrimSpace(title) == "" {
		title = "CodeDeploy"
	}
	beeep.AppName = "CodeDeploy"
	return beeep.Notify(title, body, "")
}
