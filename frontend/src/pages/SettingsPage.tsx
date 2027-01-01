import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Download,
  ExternalLink,
  FolderOpen,
  RefreshCw,
  RotateCcw,
  Settings as SettingsIcon,
  Trash2,
  Upload,
} from "lucide-react";
import { Browser } from "@wailsio/runtime";
import { toast } from "sonner";
import Logo from "../components/Logo";
// [LEGACY-MIGRATION] 旧版 IndexedDB 数据迁移入口，后续版本代码优化时一并删除。
import LegacyDataMigration from "../components/LegacyDataMigration";
import McpSettingsCard from "../components/McpSettingsCard";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { Checkbox } from "../components/ui/checkbox";
import { confirm } from "../components/ui/confirm";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import { Field } from "../components/ui/field";
import { Input, InputGroup } from "../components/ui/input";
import { InputNumber } from "../components/ui/input-number";
import { Switch } from "../components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import * as bridge from "../services/bridge";
import { formatBytes, formatTime } from "../services/format";
import {
  buildExportPayload,
  importPayload,
  previewImportPayload,
  validateImportPayload,
  type ExportPayload,
} from "../services/importExport";
import { useDataStore } from "../stores/dataStore";
import { useRuntimeStore } from "../stores/runtimeStore";
import type { BackupRecord, ImportSummary } from "../types";

const BACKUP_PAGE_SIZE = 8;
const GITHUB_URL = "https://github.com/jinbo-pro/CodeDeploy";

function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[110px_1fr] gap-3 border-b border-border/70 px-3 py-2 text-[12.5px] last:border-b-0">
      <div className="text-muted-foreground">{label}</div>
      <div className="min-w-0 break-all text-foreground">{children}</div>
    </div>
  );
}

export default function SettingsPage() {
  const settings = useDataStore((s) => s.settings);
  const paths = useDataStore((s) => s.paths);
  const backupRecords = useDataStore((s) => s.backupRecords);
  const saveSettings = useDataStore((s) => s.saveSettings);
  const deleteBackupRecord = useDataStore((s) => s.deleteBackupRecord);
  const clearAllData = useDataStore((s) => s.clearAllData);

  const [backupDir, setBackupDir] = useState("");
  const [parallelConcurrency, setParallelConcurrency] = useState<number | undefined>(3);
  const [serialFailFast, setSerialFailFast] = useState(true);
  const [formError, setFormError] = useState<{ concurrency?: string }>({});
  const [savingBackup, setSavingBackup] = useState(false);

  const [exportOpen, setExportOpen] = useState(false);
  const [includeServers, setIncludeServers] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [importing, setImporting] = useState(false);
  const [importPayloadData, setImportPayloadData] = useState<ExportPayload | null>(null);
  const [importPreviewOpen, setImportPreviewOpen] = useState(false);
  const [importSummary, setImportSummary] = useState<ImportSummary | null>(null);

  const [deletingRecord, setDeletingRecord] = useState<BackupRecord | null>(null);
  const [deleteBackupFile, setDeleteBackupFile] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [backupPage, setBackupPage] = useState(1);

  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<bridge.UpdateInfo | null>(null);
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false);

  useEffect(() => {
    setBackupDir(settings.backupDir);
    setParallelConcurrency(settings.parallelConcurrency);
    setSerialFailFast(settings.serialFailFast);
    setFormError({});
  }, [settings]);

  const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
  const defaultBackupDir =
    paths?.defaultBackupDir ||
    (isMac ? "~/Library/Application Support/CodeDeploy/backups" : "%APPDATA%\\CodeDeploy\\backups");
  const effectiveBackupDir = settings.backupDir || defaultBackupDir;

  const pickBackupDir = async () => {
    try {
      const dir = await bridge.selectDirectory("选择本地备份目录");
      if (dir) setBackupDir(dir);
    } catch (error) {
      toast.error(`选择目录失败：${bridge.errorMessage(error)}`);
    }
  };

  const handleSaveBackup = async () => {
    const num = Number(parallelConcurrency);
    if (!Number.isInteger(num) || num < 1 || num > 20) {
      setFormError({ concurrency: "并发数范围为 1-20" });
      return;
    }
    setFormError({});
    setSavingBackup(true);
    try {
      await saveSettings({
        backupDir: backupDir.trim(),
        parallelConcurrency: num,
        serialFailFast,
      });
      toast.success("设置已保存");
    } catch (error) {
      toast.error(`保存失败：${bridge.errorMessage(error)}`);
    } finally {
      setSavingBackup(false);
    }
  };

  const handleResetBackupDir = () => {
    setBackupDir("");
    toast.info("已恢复为默认私有目录，点击「保存设置」生效");
  };

  const handleOpenBackupDir = async () => {
    try {
      await bridge.ensureDir(effectiveBackupDir);
      await bridge.openInExplorer(effectiveBackupDir);
    } catch (error) {
      toast.error(`打开目录失败：${bridge.errorMessage(error)}`);
    }
  };

  const handleToggleNotify = async (checked: boolean) => {
    try {
      await saveSettings({ notifyOnFinish: checked });
      toast.success(checked ? "已开启任务完成通知" : "已关闭任务完成通知");
    } catch (error) {
      toast.error(`保存失败：${bridge.errorMessage(error)}`);
    }
  };

  const handleOpenBackupRecord = async (record: BackupRecord) => {
    try {
      await bridge.openInExplorer(record.filePath);
    } catch (error) {
      toast.error(`打开失败：${bridge.errorMessage(error)}`);
    }
  };

  const handleConfirmDeleteRecord = async () => {
    if (!deletingRecord) return;
    setDeleting(true);
    try {
      if (deleteBackupFile) {
        await bridge.removeFile(deletingRecord.filePath);
      }
      await deleteBackupRecord(deletingRecord.id);
      toast.success(deleteBackupFile ? "记录与备份文件已删除" : "备份记录已删除");
      setDeletingRecord(null);
      setDeleteBackupFile(false);
    } catch (error) {
      toast.error(`删除失败：${bridge.errorMessage(error)}`);
    } finally {
      setDeleting(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const content = await buildExportPayload(includeServers);
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      const defaultName = `codedeploy-backup-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}.json`;
      const path = await bridge.selectSavePath("导出 CodeDeploy 数据", defaultName);
      if (!path) return;
      await bridge.writeTextFile(path, content);
      toast.success(`数据已导出：${path}`);
      setExportOpen(false);
      setIncludeServers(false);
    } catch (error) {
      toast.error(`导出失败：${bridge.errorMessage(error)}`);
    } finally {
      setExporting(false);
    }
  };

  const handleCheckUpdate = async () => {
    if (updateChecking) return;
    setUpdateChecking(true);
    try {
      const info = await bridge.checkUpdate(__APP_VERSION__);
      if (!info.hasUpdate) {
        toast.success(`当前已是最新版本（v${info.currentVersion}）`);
        return;
      }
      setUpdateInfo(info);
      setUpdateDialogOpen(true);
    } catch (error) {
      toast.error(`检查更新失败：${bridge.errorMessage(error)}`);
    } finally {
      setUpdateChecking(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!updateInfo?.downloadUrl || !updateInfo.assetName) {
      toast.error("当前版本未提供适配本平台的安装包，请前往 GitHub Release 手动下载");
      return;
    }
    setUpdateInstalling(true);
    try {
      const message = await bridge.downloadAndInstallUpdate(updateInfo.downloadUrl, updateInfo.assetName);
      toast.success(message);
      setUpdateDialogOpen(false);
    } catch (error) {
      toast.error(`更新失败：${bridge.errorMessage(error)}`);
    } finally {
      setUpdateInstalling(false);
    }
  };

  const handlePickImport = async () => {
    try {
      const file = await bridge.selectFile("选择要导入的 JSON 文件", [
        { displayName: "JSON 文件 (*.json)", pattern: "*.json" },
      ]);
      if (!file) return;
      const text = await bridge.readTextFile(file);
      const payload = validateImportPayload(text);
      setImportPayloadData(payload);
      setImportPreviewOpen(true);
    } catch (error) {
      toast.error(`读取导入文件失败：${bridge.errorMessage(error)}`);
    }
  };

  const handleConfirmImport = async () => {
    if (!importPayloadData) return;
    setImporting(true);
    try {
      const summary = await importPayload(importPayloadData);
      setImportPreviewOpen(false);
      setImportPayloadData(null);
      setImportSummary(summary);
    } catch (error) {
      toast.error(`导入失败：${bridge.errorMessage(error)}`);
    } finally {
      setImporting(false);
    }
  };

  const handleClearAll = () => {
    confirm({
      title: "清空全部数据",
      content: "将清空本机全部项目、任务、工作流、服务器、钩子方案、设置、备份记录、部署历史与工作流历史（不会删除本地备份文件）。",
      okText: "继续",
      danger: true,
      onOk: () => {
        confirm({
          title: "再次确认清空",
          content: "此操作不可恢复，确定清空全部数据吗？",
          okText: "确认清空",
          danger: true,
          onOk: async () => {
            try {
              await clearAllData();
              useRuntimeStore.getState().clearRuns();
              toast.success("全部数据已清空");
            } catch (error) {
              toast.error(`清空失败：${bridge.errorMessage(error)}`);
            }
          },
        });
      },
    });
  };

  const preview = importPayloadData ? previewImportPayload(importPayloadData) : null;

  const sortedRecords = [...backupRecords].sort((a, b) => b.createdAt - a.createdAt);
  const totalBackupPages = Math.max(1, Math.ceil(sortedRecords.length / BACKUP_PAGE_SIZE));
  const safeBackupPage = Math.min(backupPage, totalBackupPages);
  const pagedRecords = sortedRecords.slice(
    (safeBackupPage - 1) * BACKUP_PAGE_SIZE,
    safeBackupPage * BACKUP_PAGE_SIZE,
  );

  return (
    <div className="mx-auto max-w-[1100px] px-6 py-5">
      <div className="mb-4">
        <h1 className="m-0 flex items-center gap-2 text-[20px] font-bold text-foreground">
          <SettingsIcon className="size-5 text-primary" />
          设置
        </h1>
        <p className="mb-0 mt-1 text-[13px] text-muted-foreground">备份目录、批量部署策略、通知、数据导入导出与应用信息。</p>
      </div>

      <div className="flex flex-col gap-4">
        {/* 备份与批量设置 */}
        <Card className="gap-0 py-0">
          <div className="flex items-center justify-between border-b border-border/70 px-4 py-3">
            <div className="text-[14px] font-semibold text-foreground">备份与批量部署设置</div>
            <Button size="sm" onClick={handleSaveBackup} loading={savingBackup}>
              保存设置
            </Button>
          </div>
          <div className="flex flex-col gap-4 px-4 py-4">
            <Field
              label="本地备份目录"
              extra={
                <>
                  留空使用默认私有目录：<code className="rounded bg-muted px-1">{defaultBackupDir}</code>
                  <br />
                  备份结构：<code className="rounded bg-muted px-1">&lt;备份目录&gt;/&lt;taskId&gt;/&lt;版本&gt;-&lt;文件名&gt;</code>，
                  同目录写入 <code className="rounded bg-muted px-1">&lt;版本&gt;.meta.json</code> 元信息（不含密码）。
                  版本号格式为 yyMMdd + 两位递增序号，不自动清理旧备份。
                </>
              }
            >
              <InputGroup>
                <Input
                  value={backupDir}
                  onChange={(e) => setBackupDir(e.target.value)}
                  placeholder={defaultBackupDir}
                />
                <Button variant="ghost" size="sm" className="rounded-none border-l border-border" onClick={pickBackupDir}>
                  <FolderOpen className="size-3.5" />
                  浏览目录
                </Button>
                <Button variant="ghost" size="sm" className="rounded-none border-l border-border" onClick={handleResetBackupDir}>
                  <RotateCcw className="size-3.5" />
                  恢复默认
                </Button>
                <Button variant="ghost" size="sm" className="rounded-none border-l border-border" onClick={handleOpenBackupDir}>
                  打开目录
                </Button>
              </InputGroup>
            </Field>

            <div className="grid grid-cols-2 gap-x-6 gap-y-3.5">
              <Field
                label="批量并行并发上限"
                error={formError.concurrency}
                extra="并行批量部署时同时执行的任务数量，默认 3"
              >
                <InputNumber
                  value={parallelConcurrency}
                  onChange={(v) => {
                    setParallelConcurrency(v);
                    if (formError.concurrency) setFormError({});
                  }}
                  min={1}
                  max={20}
                  className="w-[140px]"
                />
              </Field>
              <div className="flex flex-col gap-1.5">
                <div className="flex h-9 items-center justify-between gap-3">
                  <span className="text-[12.5px] font-medium text-foreground/85">串行部署失败后终止后续任务</span>
                  <Switch checked={serialFailFast} onCheckedChange={setSerialFailFast} />
                </div>
                <div className="text-[12px] text-muted-foreground">开启：失败即停；关闭：失败后继续执行后续任务</div>
              </div>
            </div>
          </div>
        </Card>

        {/* 本地备份记录 */}
        <Card className="gap-0 overflow-hidden py-0">
          <div className="flex items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
            <div className="text-[14px] font-semibold text-foreground">本地备份记录</div>
            <span className="text-[12px] text-muted-foreground">共 {backupRecords.length} 条，记录保存在本机，不参与数据导出</span>
          </div>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-[100px]">版本</TableHead>
                <TableHead>文件名</TableHead>
                <TableHead className="w-[140px]">任务 / 工作流</TableHead>
                <TableHead className="w-[120px]">项目</TableHead>
                <TableHead className="w-[90px]">大小</TableHead>
                <TableHead className="w-[165px]">备份时间</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pagedRecords.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={7} className="py-8 text-center text-[12.5px] text-muted-foreground">
                    暂无本地备份记录
                  </TableCell>
                </TableRow>
              ) : (
                pagedRecords.map((record) => (
                  <TableRow key={record.id}>
                    <TableCell className="font-mono text-[12.5px]">{record.version}</TableCell>
                    <TableCell className="max-w-[240px] truncate" title={record.fileName}>
                      {record.fileName}
                    </TableCell>
                    <TableCell className="max-w-[140px] truncate" title={record.taskName}>
                      {record.taskName}
                    </TableCell>
                    <TableCell className="max-w-[120px] truncate" title={record.projectName}>
                      {record.projectName}
                    </TableCell>
                    <TableCell>{formatBytes(record.size)}</TableCell>
                    <TableCell className="text-[12.5px] text-muted-foreground">{formatTime(record.createdAt)}</TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-0.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-[12.5px]"
                          onClick={() => handleOpenBackupRecord(record)}
                        >
                          <FolderOpen className="size-3.5" />
                          所在目录
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-[12.5px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => {
                            setDeletingRecord(record);
                            setDeleteBackupFile(false);
                          }}
                        >
                          <Trash2 className="size-3.5" />
                          删除
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          {sortedRecords.length > BACKUP_PAGE_SIZE && (
            <div className="flex items-center justify-between border-t border-border/70 px-3 py-2 text-[12.5px] text-muted-foreground">
              <span>
                第 {safeBackupPage} / {totalBackupPages} 页
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="outline"
                  size="xs"
                  disabled={safeBackupPage <= 1}
                  onClick={() => setBackupPage((p) => Math.max(1, p - 1))}
                >
                  上一页
                </Button>
                <Button
                  variant="outline"
                  size="xs"
                  disabled={safeBackupPage >= totalBackupPages}
                  onClick={() => setBackupPage((p) => Math.min(totalBackupPages, p + 1))}
                >
                  下一页
                </Button>
              </div>
            </div>
          )}
        </Card>

        {/* 通知设置 */}
        <Card className="gap-0 py-0">
          <div className="border-b border-border/70 px-4 py-3 text-[14px] font-semibold text-foreground">通知设置</div>
          <div className="flex items-center justify-between gap-4 px-4 py-4">
            <div>
              <div className="text-[13.5px] font-medium text-foreground">任务 / 批次完成后发送系统通知</div>
              <div className="mt-0.5 text-[12.5px] text-muted-foreground">
                单任务部署、批量部署与连接测试结束后通过系统通知中心提醒；钩子方案中已包含 notify 钩子时不会重复发送。
              </div>
            </div>
            <Switch checked={settings.notifyOnFinish} onCheckedChange={handleToggleNotify} />
          </div>
        </Card>

        {/* MCP 服务 */}
        <McpSettingsCard />

        {/* 数据管理 */}
        <Card className="gap-0 py-0">
          <div className="border-b border-border/70 px-4 py-3 text-[14px] font-semibold text-foreground">数据管理</div>
          <div className="flex flex-col">
            <div className="flex items-center justify-between gap-4 px-4 py-3.5">
              <div>
                <div className="text-[13.5px] font-medium text-foreground">导出数据</div>
                <div className="mt-0.5 text-[12.5px] text-muted-foreground">
                  导出项目、任务、工作流、钩子方案与设置；服务器数据默认不导出，不包含部署历史、工作流历史与备份记录。
                </div>
              </div>
              <Button variant="outline" onClick={() => setExportOpen(true)}>
                <Download className="size-4" />
                导出数据
              </Button>
            </div>
            <div className="mx-4 h-px bg-border/70" />
            <div className="flex items-center justify-between gap-4 px-4 py-3.5">
              <div>
                <div className="text-[13.5px] font-medium text-foreground">导入数据</div>
                <div className="mt-0.5 text-[12.5px] text-muted-foreground">
                  选择导出的 JSON 文件，校验后预览数量；按配置哈希自动去重：相同配置覆盖现有记录，不同配置新增。
                </div>
              </div>
              <Button variant="outline" loading={importing} onClick={handlePickImport}>
                <Upload className="size-4" />
                导入数据
              </Button>
            </div>
            <div className="mx-4 h-px bg-border/70" />
            {/* [LEGACY-MIGRATION] 临时迁移按钮，后续版本代码优化时连同 LegacyDataMigration 组件一并删除 */}
            <LegacyDataMigration />
            <div className="mx-4 h-px bg-border/70" />
            <div className="flex items-center justify-between gap-4 px-4 py-3.5">
              <div>
                <div className="text-[13.5px] font-medium text-destructive">清空全部数据</div>
                <div className="mt-0.5 text-[12.5px] text-muted-foreground">
                  清空本机数据库中的全部数据（不会删除本地备份文件），需要二次确认。
                </div>
              </div>
              <Button variant="outline" className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={handleClearAll}>
                <Trash2 className="size-4" />
                清空全部数据
              </Button>
            </div>
          </div>
        </Card>

        {/* 关于 */}
        <Card className="gap-0 py-0">
          <div className="border-b border-border/70 px-4 py-3 text-[14px] font-semibold text-foreground">关于</div>
          <div className="flex items-start gap-5 px-4 py-4">
            <Logo size={64} />
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-semibold text-foreground">CodeDeploy</div>
              <div className="mt-0.5 text-[12.5px] text-muted-foreground">
                基于 Wails3 的桌面部署工具 · 版本 {__APP_VERSION__} · 构建时间 {__APP_BUILD_TIME__}
              </div>
              <div className="mt-3 overflow-hidden rounded-lg border border-border">
                <InfoRow label="数据目录">
                  <span className="font-mono text-[12px]">{paths?.dataDir || "-"}</span>
                </InfoRow>
                <InfoRow label="默认备份目录">
                  <span className="font-mono text-[12px]">{paths?.defaultBackupDir || "-"}</span>
                </InfoRow>
                <InfoRow label="日志目录">
                  <span className="font-mono text-[12px]">{paths?.logsDir || "-"}</span>
                </InfoRow>
                <InfoRow label="GitHub 仓库">
                  <button
                    type="button"
                    className="inline-flex cursor-pointer items-center gap-1 font-mono text-[12px] text-primary hover:underline"
                    onClick={() => {
                      Browser.OpenURL(GITHUB_URL).catch((e) => toast.error(bridge.errorMessage(e)));
                    }}
                  >
                    {GITHUB_URL}
                    <ExternalLink className="size-3.5 shrink-0" />
                  </button>
                </InfoRow>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    paths && bridge.openInExplorer(paths.dataDir).catch((e) => toast.error(bridge.errorMessage(e)))
                  }
                >
                  <FolderOpen className="size-3.5" />
                  打开数据目录
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    if (!paths) return;
                    try {
                      await bridge.ensureDir(paths.logsDir);
                      await bridge.openInExplorer(paths.logsDir);
                    } catch (e) {
                      toast.error(bridge.errorMessage(e));
                    }
                  }}
                >
                  <FolderOpen className="size-3.5" />
                  打开日志目录
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    useDataStore
                      .getState()
                      .loadAll()
                      .then(() => toast.success("数据已重新载入"))
                      .catch((e) => toast.error(bridge.errorMessage(e)));
                  }}
                >
                  <RefreshCw className="size-3.5" />
                  重新载入数据
                </Button>
                <Button variant="outline" size="sm" loading={updateChecking} onClick={handleCheckUpdate}>
                  <Download className="size-3.5" />
                  检查更新
                </Button>
              </div>
            </div>
          </div>
        </Card>
      </div>

      {/* 发现新版本弹窗 */}
      <Dialog
        open={updateDialogOpen}
        onOpenChange={(next) => {
          if (!updateInstalling) setUpdateDialogOpen(next);
        }}
      >
        <DialogContent className="max-w-[520px]">
          <DialogHeader>
            <DialogTitle>发现新版本 v{updateInfo?.latestVersion}</DialogTitle>
            <DialogDescription>
              当前版本 v{updateInfo?.currentVersion}，最新版本 v{updateInfo?.latestVersion}
              {updateInfo?.publishedAt ? ` · 发布于 ${formatTime(Date.parse(updateInfo.publishedAt))}` : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3 pt-1">
            {updateInfo?.releaseNotes ? (
              <div className="max-h-[240px] overflow-y-auto whitespace-pre-wrap rounded-md border border-border bg-muted/40 px-3 py-2 text-[12.5px] leading-relaxed text-foreground/85">
                {updateInfo.releaseNotes}
              </div>
            ) : (
              <div className="text-[13px] text-muted-foreground">该版本未提供更新说明。</div>
            )}
            {updateInfo?.downloadUrl ? (
              <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-[12px] leading-relaxed text-muted-foreground">
                将自动下载 {updateInfo.assetName}（{formatBytes(updateInfo.assetSize)}）并安装，随后应用会自动重启；请先保存当前操作。
              </div>
            ) : (
              <div className="flex items-start gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-3 py-2 text-[12.5px] leading-relaxed text-destructive">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <span>当前版本未提供适配本平台的安装包，请前往 GitHub Release 页面手动下载。</span>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={updateInstalling} onClick={() => setUpdateDialogOpen(false)}>
              稍后
            </Button>
            <Button
              loading={updateInstalling}
              disabled={!updateInfo?.downloadUrl}
              onClick={handleInstallUpdate}
            >
              <Download className="size-3.5" />
              下载并安装
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 导出弹窗 */}
      <Dialog
        open={exportOpen}
        onOpenChange={(next) => {
          if (!next) {
            setExportOpen(false);
          }
        }}
      >
        <DialogContent className="max-w-[520px]">
          <DialogHeader>
            <DialogTitle>导出数据</DialogTitle>
            <DialogDescription className="sr-only">导出数据选项</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3 pt-1">
            <div className="text-[13px] leading-relaxed text-foreground/85">
              将导出：项目、部署任务、工作流、钩子方案、设置（<code className="rounded bg-muted px-1">schemaVersion: 1</code>）。
              <br />
              不会导出：部署历史（含日志）、工作流历史（含日志）、本地备份记录、本地日志文件。
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-[13px]">
              <Checkbox checked={includeServers} onCheckedChange={setIncludeServers} />
              同时包含服务器数据（host、用户名、密码、私钥、root 密码等）
            </label>
            {includeServers && (
              <div className="flex items-start gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-3 py-2 text-[12.5px] leading-relaxed text-destructive">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <span>
                  安全提示：勾选后导出的 JSON 文件将包含服务器明文密码、私钥内容与 root 密码，请妥善保管，切勿提交到公共仓库或发送给不可信的人。
                </span>
              </div>
            )}
            <Badge variant="success" className="px-2.5 py-1">
              当前包含：{includeServers ? "项目 / 任务 / 工作流 / 钩子方案 / 设置 / 服务器" : "项目 / 任务 / 工作流 / 钩子方案 / 设置（不含服务器）"}
            </Badge>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setExportOpen(false)}>
              取消
            </Button>
            <Button onClick={handleExport} loading={exporting}>
              <Download className="size-3.5" />
              选择保存位置并导出
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删除备份记录弹窗 */}
      <Dialog
        open={Boolean(deletingRecord)}
        onOpenChange={(next) => {
          if (!next) {
            setDeletingRecord(null);
            setDeleteBackupFile(false);
          }
        }}
      >
        <DialogContent className="max-w-[440px]">
          <DialogHeader>
            <DialogTitle>删除备份记录</DialogTitle>
            <DialogDescription className="sr-only">删除备份记录确认</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3 pt-1">
            <div className="text-[13px] text-foreground/85">
              确定删除备份记录「{deletingRecord?.fileName}」吗？
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-[13px]">
              <Checkbox checked={deleteBackupFile} onCheckedChange={setDeleteBackupFile} />
              同时删除本地备份文件（不可恢复）
            </label>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setDeletingRecord(null);
                setDeleteBackupFile(false);
              }}
            >
              取消
            </Button>
            <Button variant="destructive" loading={deleting} onClick={handleConfirmDeleteRecord}>
              删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 导入预览弹窗 */}
      <Dialog
        open={importPreviewOpen}
        onOpenChange={(next) => {
          if (!next) {
            setImportPreviewOpen(false);
            setImportPayloadData(null);
          }
        }}
      >
        <DialogContent className="max-w-[480px]">
          <DialogHeader>
            <DialogTitle>导入数据预览</DialogTitle>
            <DialogDescription className="sr-only">导入数据预览</DialogDescription>
          </DialogHeader>
          {preview && (
            <div className="flex flex-col gap-3 pt-1">
              <div className="text-[13px] text-foreground/85">
                文件校验通过（app = CodeDeploy，schemaVersion = 1）。导入规则：相同配置覆盖现有记录，不同配置新增。
              </div>
              <div className="overflow-hidden rounded-lg border border-border">
                <InfoRow label="项目">{preview.projects} 条</InfoRow>
                <InfoRow label="服务器">
                  {preview.servers} 条{preview.servers === 0 ? "（文件未包含服务器数据）" : ""}
                </InfoRow>
                <InfoRow label="钩子方案">{preview.hookProfiles} 条</InfoRow>
                <InfoRow label="部署任务">{preview.tasks} 条</InfoRow>
                <InfoRow label="工作流">{preview.workflows} 条</InfoRow>
                <InfoRow label="设置">{preview.hasSettings ? "包含" : "未包含（保持当前设置）"}</InfoRow>
              </div>
              <p className="m-0 text-[12px] leading-relaxed text-muted-foreground">
                导入后任务、工作流、服务器、钩子方案的引用关系会自动重映射；已有配置被覆盖时保留原有 id 与运行态（备份版本号等）。
              </p>
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setImportPreviewOpen(false);
                setImportPayloadData(null);
              }}
            >
              取消
            </Button>
            <Button loading={importing} onClick={handleConfirmImport}>
              确认导入
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 导入结果弹窗 */}
      <Dialog open={Boolean(importSummary)} onOpenChange={(next) => !next && setImportSummary(null)}>
        <DialogContent className="max-w-[440px]">
          <DialogHeader>
            <DialogTitle>导入完成</DialogTitle>
            <DialogDescription className="sr-only">导入结果</DialogDescription>
          </DialogHeader>
          {importSummary && (
            <div className="overflow-hidden rounded-lg border border-border">
              <InfoRow label="项目">
                新增 {importSummary.projects.added} 条，覆盖 {importSummary.projects.updated} 条
              </InfoRow>
              <InfoRow label="服务器">
                新增 {importSummary.servers.added} 条，覆盖 {importSummary.servers.updated} 条
              </InfoRow>
              <InfoRow label="钩子方案">
                新增 {importSummary.hookProfiles.added} 条，覆盖 {importSummary.hookProfiles.updated} 条
              </InfoRow>
              <InfoRow label="部署任务">
                新增 {importSummary.tasks.added} 条，覆盖 {importSummary.tasks.updated} 条
              </InfoRow>
              <InfoRow label="工作流">
                新增 {importSummary.workflows.added} 条，覆盖 {importSummary.workflows.updated} 条
              </InfoRow>
              <InfoRow label="设置">{importSummary.settings ? "已覆盖" : "未导入"}</InfoRow>
            </div>
          )}
          <DialogFooter>
            <Button onClick={() => setImportSummary(null)}>知道了</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
