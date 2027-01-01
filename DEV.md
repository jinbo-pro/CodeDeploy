# CodeDeploy 开发文档

本文档面向二次开发与维护者，介绍技术栈、环境搭建、构建打包、CI 发布、目录结构与核心实现。产品介绍与使用入门见 [README.md](README.md)。

## 技术栈

- 后端：Go 1.26+、Wails v3、`modernc.org/sqlite`、`golang.org/x/crypto/ssh`、`github.com/pkg/sftp`、`github.com/gen2brain/beeep`
- 前端：React 18、TypeScript、Vite 8、Tailwind CSS v4、shadcn/ui 风格组件（Radix UI）、lucide-react、sonner、zustand
- 桌面框架：Wails v3.0.0

## 环境要求

- Windows 10/11（WebView2 Runtime）或 macOS 12+（Intel / Apple Silicon）
- Go 1.26+
- Node.js >= 20.19.0、npm
- Wails v3 CLI：

  ```bash
  go install github.com/wailsapp/wails/v3/cmd/wails3@v3.0.0
  ```

- Windows 打包需要 NSIS（`makensis`，例如 `choco install nsis -y`）
- macOS 需要 Xcode Command Line Tools（`xcode-select --install`），构建 `.app` 依赖 CGO

## 开发与构建

首次拉取后在仓库根目录安装依赖：

```bash
npm run setup
```

常用命令（Windows PowerShell / macOS 终端通用）：

```bash
npm run dev                  # 启动 Wails 开发模式（Go 热重载 + 前端 HMR）
npm run build                # 构建桌面应用（自动构建前端并生成绑定），产物在 bin/
npm run package              # 打包应用（Windows 为 NSIS 安装包，macOS 为 .app）
npm run run                  # 运行已构建的应用

npm run build:frontend       # 只构建前端
npm run dev:frontend         # 只启动前端 Vite 开发服务器
npm run typecheck            # 前端 TypeScript 类型检查
npm run generate:bindings    # 重新生成 Go Service 的前端绑定
```

### 构建产物

```text
bin/codedeploy.exe                              # Windows 可执行文件
bin/CodeDeploy-amd64-installer.exe              # Windows NSIS 安装包（npm run package）
bin/codedeploy.app                              # macOS 应用包（npm run package）
bin/codedeploy.dmg                              # macOS 安装镜像（wails3 task darwin:package:dmg）
```

- `npm run package` 在 Windows 需要本机已安装 NSIS（`makensis`）；在 macOS 生成 ad-hoc 签名的 `.app`。
- 如需分发签名/公证，macOS 可执行 `wails3 task darwin:sign` 或 `wails3 task darwin:sign:notarize`。
- 构建 macOS 通用架构（Intel + Apple Silicon）应用包与 DMG：

  ```bash
  wails3 task darwin:package:universal
  wails3 task darwin:create:dmg
  ```

### 版本号管理

`bump-version` 会同步以下文件的版本号：`package.json`、`frontend/package.json`、`build/config.yml`、`build/darwin/Info.plist`、`build/darwin/Info.dev.plist`、`build/windows/info.json`、`build/windows/wails.exe.manifest`。

```bash
npm run bump-version current                 # 查看各文件当前版本与一致性
npm run bump-version set 1.1.0               # 设置为指定版本
npm run bump-version bump minor              # 按 major / minor / patch 递增
npm run bump-version prompt                  # 交互式更新
```

## CI 与发布

[.github/workflows/build.yml](.github/workflows/build.yml) 在以下场景自动构建：

- 任意分支 `push`、Pull Request、手动 `workflow_dispatch`
- 同一分支的新提交会取消上一次未完成的构建

### 构建产物（Artifacts）

- Windows：`bin/codedeploy.exe`、`bin/CodeDeploy-amd64-installer.exe`（artifact：`CodeDeploy-Windows`）
- macOS：`bin/CodeDeploy-macos-universal.zip`（通用架构 `.app` 压缩包）、`bin/codedeploy.dmg`（artifact：`CodeDeploy-macOS`）

### 发布 Release

推送形如 `v1.1.0` 的标签时，`release` 任务会创建 GitHub Release 并上传：

- `CodeDeploy-Windows-amd64.exe`
- `CodeDeploy-Windows-amd64-installer.exe`
- `CodeDeploy-macos-universal.zip`
- `CodeDeploy-macos-universal.dmg`

发布新版本流程：

```bash
npm run bump-version set 1.2.0
git add -A
git commit -m "发布 v1.2.0"
git push
git tag v1.2.0
git push <remote> v1.2.0
```

应用内「设置 → 关于 → 检查更新」通过 GitHub Releases API 读取最新非预发布版本，比较版本号后按平台选择安装包并自动下载安装。

## 目录结构

```text
CodeDeploy/
├── main.go                      # Wails 入口：注册服务、事件与主窗口
├── internal/
│   ├── app/                     # 后端服务：系统/服务器/部署/工作流/通知/更新/MCP 配置与桥接
│   ├── deploy/                  # 部署引擎：本地命令、tar.gz、SSH/SFTP、备份、前端/Java 流水线、钩子、工作流引擎
│   └── mcp/                     # 内嵌 MCP 服务：HTTP/协议/鉴权、本地只读工具、前端桥接
├── frontend/                    # React + TypeScript + Tailwind + shadcn/ui 界面
│   ├── src/
│   │   ├── pages/               # 工作流 / 部署任务 / 服务器管理 / 钩子管理 / 控制台 / 设置
│   │   ├── components/          # 弹窗、终端、工作流编辑器/运行面板、侧栏、状态栏等
│   │   ├── components/ui/       # shadcn/ui 风格基础组件（基于 Radix UI）
│   │   ├── stores/              # zustand 数据态与运行态
│   │   ├── db/                  # SQLite 仓储层与 ID 生成
│   │   ├── services/            # Wails 桥接、部署/工作流调度、事件订阅、导入导出、MCP 桥接与工具实现
│   │   ├── constants/           # 钩子阶段与工作流模板/校验规则
│   │   └── types/               # 前端类型定义
│   └── bindings/                # wails3 自动生成的 Go 绑定
├── build/                       # Wails 构建配置、图标与打包脚本
├── tooling/                     # 版本号管理等脚本
├── .github/workflows/           # GitHub Actions 构建与发布工作流
├── package.json                 # 根目录 npm 脚本
└── Taskfile.yml                 # Wails 构建任务
```

## 核心实现说明

### 后端服务（`internal/app`）

- `SystemService`：应用路径、文件选择/读写、打开目录、文本加解密（`EncryptText` / `DecryptText`）。
- `DataService`（`internal/app/data.go`）：本机 SQLite 业务数据读写与旧版数据导入。
- `ServerService`：SSH 连接测试。
- `DeployService`：包装部署引擎的 `RunDeploy` / `CancelDeploy`。
- `WorkflowService`：包装工作流引擎的 `RunWorkflow` / `CancelWorkflow`。
- `NotifyService`：任务完成系统通知。
- `UpdateService`：检查 GitHub Release 更新、下载并安装（`internal/app/update*.go`）。
- `McpService`（`internal/app/mcp_service.go`）：暴露内嵌 MCP 服务的状态/开关/配置/令牌重置，以及前端桥接的 `Respond` 与 `SetFrontendReady`。

### 部署引擎（`internal/deploy`）

本地构建命令与本地钩子命令：

- Windows 通过 `cmd.exe /C` 执行。
- macOS 通过用户登录 Shell（`$SHELL -lc`，默认 `/bin/zsh`）执行，以便加载 Homebrew 等用户环境变量。
- Linux 通过 `$SHELL -c` 执行。
- Unix 使用独立进程组，取消任务时通过 `kill(-pgid)` 结束整个进程树；环境变量在 Windows 下忽略名称大小写，在 Unix 下保持大小写敏感。

未选择钩子方案时使用内置流水线：

**前端项目**

1. 执行构建命令（快捷部署跳过；连接测试跳过）
2. 解析产物：目录打包为 tar.gz（条目带目录名前缀），文件直接使用
3. 本地备份（备份方式为本地时）
4. 连接服务器
5. 远程备份：把旧压缩包重命名为 `<版本>-<文件名>`（备份方式为远程时）
6. 逐个部署目录检查 / 自动创建目录，上传并解压（`tar -xzf <包> --strip-components N`）

**Java 项目**

1. 执行构建命令，校验产物必须是 jar 文件
2. 本地备份（备份方式为本地时）
3. 连接服务器，检查 / 自动创建 jar 所在目录
4. 上传到 `<远端路径>.uploading`
5. 远程备份：旧 jar 重命名为 `<版本>-<文件名>`（备份方式为远程时）
6. `mv -f` 原子替换为目标 jar
7. 执行重启命令（默认 `./restart.sh`；开启提权时通过 `su root` 执行，需服务器已配置 root 密码）

选择钩子方案后，构建命令仍先执行，之后按方案阶段执行并替代内置流水线。阶段顺序固定为：上传前 → 连接后 → 上传（每个部署目录执行一次）→ 上传后 → 部署成功 / 部署失败。

### 自定义工作流（`internal/deploy/workflow_*.go`）

工作流是与单任务部署相互独立的执行引擎，由前端组装 `WorkflowRequest` 调用 `WorkflowService.RunWorkflow`，后端通过事件回推进度：

- `workflow_engine.go`：阶段串行、阶段内节点并行（`concurrency` 上限 3，最大 20）；`failFast` 在节点失败时取消同阶段运行中节点并跳过后续阶段；支持节点执行条件 `runOn`（`success` 默认 / `failure` / `always`），失败后收尾节点在主流程结束后以独立 15 分钟上下文补跑（用户主动取消时不补跑）；`CancelWorkflow(runID)` 取消对应上下文。
- `workflow_build.go`：构建节点（本地命令 + 工作目录 + 环境变量）、命令节点（本地 / 远程指定服务器，支持工作目录与超时）、通知节点（系统通知）。
- `workflow_deploy.go`：部署节点。先校验产物（Java 为 jar 文件，前端目录会打包为 `tar.gz`），再按每台服务器独立 `remotePath` 并行上传（受并发上限约束）；Java 沿用 `.uploading` + 原子替换，支持远程备份 `<backupVersion>-<文件名>` 与本地备份 `<backupDir>/<workflowId>/<版本>-<文件名>`；上传完成后按重启策略执行：
  - `rolling_strict`：逐台重启并健康检查，任意一台失败即中断；开启 `autoRollback` 且为 Java + 远程备份时，尽力恢复备份并重启旧版本；
  - `rolling_any`：逐台重启并健康检查，至少一台健康即视为成功（有失败项标记 `warning`），全部失败才 `failed`；
  - `batch`：并行重启并并行健康检查，仅输出逐台结果与汇总，有失败项标记 `warning` 不中断后续阶段。
- `workflow_health.go`：远程健康检查命令，退出码 0 视为健康，支持 `attempts`（默认 1）、`interval`（默认 2000ms）、`timeout`（默认 60000ms）重试等待。

工作流事件：`workflow:status`、`workflow:node`、`workflow:log`、`workflow:progress`，前端在 `frontend/src/services/events.ts` 注册并分发到 `runtimeStore`。前端请求组装与模板变量替换位于 `frontend/src/services/workflow.ts`，可用的模板变量为 `{{project.path}}`、`{{project.name}}`、`{{workflow.name}}`、`{{workflow.id}}`、`{{workflow.backupVersion}}`、`{{run.id}}`，远端路径额外支持 `{{server.name}}`、`{{server.host}}`、`{{server.port}}`、`{{server.username}}`。工作流运行结束后写回 `workflow.runtime`（上次状态、备份版本），本地备份节点结果写入本地备份记录，完整日志写入工作流历史。

### MCP 服务（`internal/mcp`）

- 架构：Go 侧内嵌 MCP 服务（Streamable HTTP，仅监听 `127.0.0.1`，默认端口 39217，Bearer Token 鉴权、Origin 校验、1MB 请求体限制、默认关闭），协议与工具清单自研、零新增依赖。工作分工为「只读工具 Go 直连 SQLite + 写操作与部署/工作流执行经前端桥接」：
  - `config.go`：读写 `<数据目录>/mcp.json`（`enabled` / `port` / `token` / `readOnly`），临时文件 + 重命名保存，Unix 下 `0600`。
  - `protocol.go` / `server.go`：JSON-RPC 协议处理（`initialize`、`ping`、`tools/list`、`tools/call`、通知返回 202）、并发安全的启动/停止/端口切换（修改运行中端口先试监听新端口，失败回滚）。
  - `tools.go`：工具清单与 JSON Schema/annotations；只读模式强制拦截写操作与执行类工具（`FORBIDDEN`）。
  - `local_tools.go`：通过 `DataService.List` 读取 SQLite 的只读查询（服务商脱敏、任务/工作流关联名称、排序、历史日志截断、服务器过滤等），`test_server_connection` 直接调用 `deploy.TestSSHConnection`。
  - `bridge.go`：Go ↔ 前端 `mcp:call` 请求/响应桥接，按 `requestId` 匹配 pending 请求，等待超时返回 `TIMEOUT`；执行类工具桥接超时覆盖前端等待窗口（`timeoutSeconds + 15` 秒）。
- 前端：
  - `frontend/src/services/mcpBridge.ts`：订阅 `mcp:call`、分发并调用 `McpService.Respond` 回传；`App.tsx` 在 `loadAll` 成功后登记桥接并调用 `SetFrontendReady`（前端未就绪时桥接工具返回 `APP_NOT_READY`，只读工具仍可用）。
  - `frontend/src/services/mcpTools.ts`：实现写工具（服务器/项目/任务/工作流，复用 `dataStore` 仓储与 `TaskModal`/`ServerModal`/`validateWorkflow` 规则，删除需 `confirm: true`）与执行类工具（调用 `deploy.ts` 的 `startSingleRunAsync`、`workflow.ts` 的 `startWorkflowRunAsync`，等待超时返回 `running` + `runId`，状态/日志查询合并 `runtimeStore` 运行态与 `dataStore` 历史记录）。
  - `frontend/src/components/McpSettingsCard.tsx`：设置页「MCP 服务」卡片（开关、状态徽标、端口、令牌复制/重置、只读模式、接入地址与配置示例、工具清单）。
- 详细设计、错误码与完整工具清单见 [MCP_DEV.md](MCP_DEV.md)。

### 服务器配置加密导入导出

- 明文数据格式：`{ app: "CodeDeploy", kind: "servers", schemaVersion: 1, exportedAt, servers }`。
- 加密信封由 Go 后端生成：PBKDF2-HMAC-SHA256（210000 次迭代）派生 256 位密钥，AES-256-GCM 加密，随机 16 字节盐与 12 字节 nonce，输出 JSON 信封（`app`、`kind`、`version`、`algorithm`、`kdf`、`iterations`、`salt`、`nonce`、`data`）。
- 合并规则：以「主机（去空格转小写）+ 端口（默认 22）+ 用户名（去空格）」为键，相同则覆盖并保留原有 `id` / `createdAt`（不影响任务引用），不同则新增；若导入的 `id` 与本地其他服务器冲突则生成新 `id`。

### 自动更新

- 检查接口：`https://api.github.com/repos/jinbo-pro/CodeDeploy/releases/latest`。
- 版本比较：去除 `v` 前缀后按主/次/修订号比较，预发布版本低于正式版本。
- 资产选择：Windows 选择文件名包含 `installer` 的 `.exe`；macOS 选择 `.zip`。
- Windows 安装：静默启动 NSIS 安装包（`/S`）；安装脚本 `build/windows/nsis/project.nsi` 在安装前结束运行中的进程，静默安装完成后自动启动新版本。
- macOS 安装：使用 `ditto` 解压 zip，替换当前 `.app` 应用包并通过 `open -n` 启动新版本。
- 下载地址校验：仅允许 `https://github.com/jinbo-pro/CodeDeploy/releases/download/` 前缀。

### 数据存储

- 业务数据（项目、任务、服务器、工作流、钩子方案、设置、部署历史、工作流历史、备份记录）保存在本机 SQLite 数据库 `<应用数据目录>/codedeploy.db`，由 `internal/app/data.go` 的 `DataService` 提供读写（纯 Go 驱动 `modernc.org/sqlite`，开启 WAL）。每类数据独立建表（`projects`、`tasks`、`servers`、`hook_profiles`、`settings`、`backup_records`、`run_history`、`workflows`、`workflow_run_history`），记录以 JSON 保存在 `data` 列，按 `id` / `run_id` / `key` 主键读写；前端 `frontend/src/db/repo.ts` 通过 Wails 绑定调用，启动时由 `LoadAll` 一次读取全部数据。
- 旧版 IndexedDB 迁移（临时功能）：`frontend/src/components/LegacyDataMigration.tsx` 以 `LEGACY-MIGRATION` 标记，设置页「数据管理」中的迁移按钮仅将 IndexedDB 中的项目、任务、服务器写入 SQLite（其他旧数据不处理），迁移成功后删除 IndexedDB 所有数据库，无旧数据时提示「没有旧数据了」。后续版本代码优化时可整体删除该组件、`SettingsPage.tsx` 中的引用标记以及无用的 IndexedDB 依赖。
- localStorage 记录界面偏好：`codedeploy.activeProjectId`（上次选中的项目）、`codedeploy.taskType`（上次新建任务的类型）。
- 应用私有目录：Windows 为 `%APPDATA%\CodeDeploy\`，macOS 为 `~/Library/Application Support/CodeDeploy/`，包含数据库文件 `codedeploy.db`、MCP 配置 `mcp.json`、默认备份目录 `backups/`、运行日志 `logs/`、临时目录 `tmp/`。
- 本地备份元信息 `<版本>.meta.json` 仅记录任务与目标信息，不写入任何密码。
