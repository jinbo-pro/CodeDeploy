# CodeDeploy

基于 Wails 3 + Go + React 的跨平台桌面项目部署工具（支持 Windows 与 macOS），用于把本地前端项目与 Java 项目构建并部署到 Linux 服务器。

## 功能特性

- **项目管理**：按项目组织部署任务，项目关联本地代码根目录。
- **前端项目部署**：执行构建命令 → 产物目录自动打包 tar.gz → 上传到多个部署目录 → 解压（支持 `strip-components`）。
- **Java 项目部署**：执行构建命令 → 上传 jar 到 `.uploading` 临时文件 → 备份旧 jar → 原子替换 → 执行重启命令（支持 `su root` 提权）。
- **服务器管理**：统一维护 SSH 目标，支持密码与私钥认证（可导入私钥文件）、可选 root 密码、连接测试；支持使用密码加密导出与解密导入服务器配置，导入时按「主机 + 端口 + 用户名」合并（相同覆盖、不同新增）。
- **备份策略**：不备份 / 本地备份 / 远程备份；本地备份写入元信息（不含密码），备份版本号按 `yyMMdd` + 递增序号生成。
- **批量部署**：支持跨项目勾选任务，串行（失败即停 / 失败后继续）或并行（并发上限可配）。
- **实时控制台**：流式日志、上传进度、单任务 / 合并视图、关键字高亮、自动滚动、日志复制与导出、取消任务 / 取消全部。
- **钩子方案**：按「上传前 → 连接后 → 上传 → 上传后 → 部署成功 / 部署失败」6 个阶段自由编排内置钩子与自定义命令钩子，支持超时、失败继续、非 0 仅告警。
- **历史记录**：记录每次运行的状态、耗时与完整日志，支持查看、删除与清空。
- **系统通知**：任务 / 批次完成后发送系统通知（Windows / macOS，可关闭）。
- **数据导入导出**：导出为 JSON（服务器数据默认不导出，包含时给出明文凭据安全提示），导入时校验版本、预览数量并按配置哈希去重（相同配置覆盖，不同配置新增，自动重映射引用）。
- **数据本地存储**：业务数据保存在本机 IndexedDB，不依赖服务端；卸载或清空数据前请自行导出备份。
- **检查更新**：设置页可检查 GitHub 最新 Release，自动下载并安装 Windows 安装包或替换 macOS `.app` 后重启应用。

## 技术栈

- 后端：Go、Wails v3、`golang.org/x/crypto/ssh`、`github.com/pkg/sftp`、`github.com/gen2brain/beeep`
- 前端：React 18、TypeScript、Vite 8、Tailwind CSS v4、shadcn/ui 风格组件（Radix UI）、lucide-react、sonner、zustand、idb

## 环境要求

- Windows 10/11（WebView2 Runtime）或 macOS 12+（Intel / Apple Silicon）
- Go 1.26+
- Node.js >= 20.19.0、npm
- Wails v3 CLI：

  ```bash
  go install github.com/wailsapp/wails/v3/cmd/wails3@v3.0.0
  ```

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

构建产物：

```text
bin/codedeploy.exe                                    # Windows 可执行文件
build/windows/nsis/codedeploy-installer.exe           # Windows NSIS 安装包（npm run package）
bin/codedeploy.app                                    # macOS 应用包（npm run package）
bin/codedeploy.dmg                                    # macOS 安装镜像（wails3 task darwin:package:dmg）
```

`npm run package` 在 Windows 需要本机已安装 NSIS（`makensis`）；在 macOS 生成 ad-hoc 签名的 `.app`，如需分发可执行 `wails3 task darwin:sign` 或 `wails3 task darwin:sign:notarize`。应用名称、版本等信息在 `build/config.yml` 的 `info` 段、`build/darwin/Info*.plist` 与 `build/windows/info.json` 维护（`npm run bump-version` 会同步这些文件的版本号）。

推送到 GitHub 或提交 Pull Request 后，[.github/workflows/build.yml](.github/workflows/build.yml) 会自动在 Windows 与 macOS 上构建：Windows 产出 `codedeploy.exe` 与 NSIS 安装包，macOS 产出通用架构 `.app`（zip）与 `.dmg`，可在 Actions 运行记录的 Artifacts 中下载。推送形如 `v1.0.2` 的标签时，工作流会自动创建 GitHub Release 并上传安装包；应用内「设置 → 关于 → 检查更新」会读取最新 Release 并自动下载安装。发布新版本前请先执行 `npm run bump-version <版本号>` 并提交，再推送同名标签（如 `v1.0.2`）。

## 目录结构

```text
CodeDeploy/
├── main.go                      # Wails 入口：注册服务、事件与主窗口
├── internal/
│   ├── app/                     # SystemService / ServerService / DeployService / NotifyService
│   └── deploy/                  # 部署引擎：本地命令、tar.gz、SSH/SFTP、备份、前端/Java 流水线、钩子
├── frontend/                    # React + TypeScript + Tailwind + shadcn/ui 界面
│   ├── src/
│   │   ├── pages/               # 部署任务 / 服务器管理 / 钩子管理 / 控制台 / 设置
│   │   ├── components/          # 弹窗、终端、侧栏、状态栏等
│   │   ├── components/ui/       # shadcn/ui 风格基础组件（基于 Radix UI）
│   │   ├── stores/              # zustand 数据态与运行态
│   │   ├── db/                  # IndexedDB（idb）与仓储层
│   │   ├── services/            # Wails 桥接、部署调度、事件订阅、导入导出
│   │   ├── constants/           # 钩子阶段与模板定义
│   │   └── types/               # 前端类型定义
│   └── bindings/                # wails3 自动生成的 Go 绑定
├── build/                       # Wails 构建配置、图标与打包脚本
├── package.json                 # 根目录 npm 脚本
└── Taskfile.yml                 # Wails 构建任务
```

## 部署流程说明

本地构建命令与本地钩子命令：Windows 通过 `cmd.exe /C` 执行，macOS 通过用户登录 Shell（`$SHELL -lc`，默认 `/bin/zsh`）执行，以便加载 Homebrew 等用户环境变量。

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
5. 远程备份：旧 jar 重命名为 `<版本>-<文件名>`
6. `mv -f` 原子替换为目标 jar
7. 执行重启命令（默认 `./restart.sh`；开启提权时通过 `su root` 执行，需服务器已配置 root 密码）

选择钩子方案后，构建命令仍先执行，之后按方案阶段执行并替代内置流水线。阶段顺序固定为：上传前 → 连接后 → 上传（每个部署目录执行一次）→ 上传后 → 部署成功 / 部署失败。

## 本地数据与安全

- 应用私有目录：Windows 为 `%APPDATA%\CodeDeploy\`，macOS 为 `~/Library/Application Support/CodeDeploy/`，包含默认备份目录 `backups/`、运行日志 `logs/`、临时目录 `tmp/`。
- 服务器密码、私钥、root 密码保存在本机 IndexedDB；导出数据时默认不包含服务器，勾选包含会导出明文凭据，请妥善保管导出文件。
- 本地备份元信息 `<版本>.meta.json` 仅记录任务与目标信息，不写入任何密码。
