package main

import (
	"embed"
	"log"
	"path/filepath"

	"github.com/wailsapp/wails/v3/pkg/application"

	"codedeploy/internal/app"
	"codedeploy/internal/deploy"
	"codedeploy/internal/mcp"
)

// Wails 使用 Go 的 embed 把前端构建产物打进二进制。
//
//go:embed all:frontend/dist
var assets embed.FS

func main() {
	paths := app.ResolvePaths()

	dataService, err := app.NewDataService(paths.DataDir)
	if err != nil {
		log.Fatalf("初始化数据库失败：%v", err)
	}

	var wailsApp *application.App
	getApp := func() *application.App { return wailsApp }

	engine := deploy.NewEngine(deploy.EngineOptions{
		Emit: func(name string, data any) {
			if wailsApp != nil {
				wailsApp.Event.Emit(name, data)
			}
		},
		Notify: func(title, body string) {
			notify := &app.NotifyService{}
			_ = notify.Notify(title, body)
		},
		DefaultBackupDir: paths.DefaultBackupDir,
		LogsDir:          paths.LogsDir,
		TempDir:          paths.TempDir,
	})

	mcpServer := mcp.NewServer(filepath.Join(paths.DataDir, "mcp.json"), dataService, func(name string, data any) {
		if wailsApp != nil {
			wailsApp.Event.Emit(name, data)
		}
	})

	appInstance := application.New(application.Options{
		Name:        "CodeDeploy",
		Description: "基于 Wails3 的桌面部署工具",
		Services: []application.Service{
			application.NewService(app.NewSystemService(paths, getApp)),
			application.NewService(dataService),
			application.NewService(&app.ServerService{}),
			application.NewService(&app.DeployService{Engine: engine}),
			application.NewService(&app.WorkflowService{Engine: engine}),
			application.NewService(&app.NotifyService{}),
			application.NewService(app.NewUpdateService(getApp)),
			application.NewService(app.NewMcpService(mcpServer)),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
	})
	wailsApp = appInstance

	if err := mcpServer.ApplyStartup(); err != nil {
		log.Printf("启动 MCP 服务失败：%v", err)
	}

	appInstance.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:             "main",
		Title:            "CodeDeploy",
		Width:            1360,
		Height:           860,
		MinWidth:         1100,
		MinHeight:        700,
		StartState:       application.WindowStateMaximised,
		BackgroundColour: application.NewRGB(245, 247, 246),
		URL:              "/",
	})

	if err := appInstance.Run(); err != nil {
		log.Fatal(err)
	}
	mcpServer.Stop()
	_ = dataService.Close()
}
