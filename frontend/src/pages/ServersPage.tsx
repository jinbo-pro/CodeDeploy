import { useState } from "react";
import { Copy, Download, Pencil, PlugZap, Plus, Server as ServerIcon, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import ServerModal from "../components/ServerModal";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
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
import { Input } from "../components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { Tip } from "../components/ui/tooltip";
import { newId } from "../db";
import * as bridge from "../services/bridge";
import { buildSSHTarget } from "../services/deploy";
import { formatTime } from "../services/format";
import {
  decryptServerImport,
  encryptServerExport,
  importServersPayload,
  previewServerImport,
  type ServerExportPayload,
} from "../services/importExport";
import { useDataStore } from "../stores/dataStore";
import type { Server } from "../types";

export default function ServersPage() {
  const servers = useDataStore((s) => s.servers);
  const tasks = useDataStore((s) => s.tasks);
  const saveServer = useDataStore((s) => s.saveServer);
  const deleteServer = useDataStore((s) => s.deleteServer);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Server | null>(null);
  const [testingId, setTestingId] = useState("");

  const [exportOpen, setExportOpen] = useState(false);
  const [exportPassword, setExportPassword] = useState("");
  const [exportPasswordConfirm, setExportPasswordConfirm] = useState("");
  const [exportError, setExportError] = useState("");
  const [exporting, setExporting] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [importPassword, setImportPassword] = useState("");
  const [importError, setImportError] = useState("");
  const [importing, setImporting] = useState(false);
  const [importFileText, setImportFileText] = useState("");
  const [importFileName, setImportFileName] = useState("");
  const [importPayloadData, setImportPayloadData] = useState<ServerExportPayload | null>(null);

  const openAdd = () => {
    setEditing(null);
    setModalOpen(true);
  };

  const openEdit = (server: Server) => {
    setEditing(server);
    setModalOpen(true);
  };

  const handleTest = async (server: Server) => {
    setTestingId(server.id);
    const toastId = toast.loading(`正在测试 ${server.host}...`);
    try {
      await bridge.testConnection(buildSSHTarget(server));
      toast.success(`连接成功：${server.username}@${server.host}:${server.port || 22}`, { id: toastId });
    } catch (error) {
      toast.error(`连接失败：${bridge.errorMessage(error)}`, { id: toastId });
    } finally {
      setTestingId("");
    }
  };

  const handleCopy = async (server: Server) => {
    const now = Date.now();
    const copy: Server = {
      ...server,
      id: newId(),
      name: `${server.name} 副本`,
      createdAt: now,
      updatedAt: now,
    };
    await saveServer(copy);
    toast.success(`已复制服务器「${server.name}」`);
  };

  const handleDelete = (server: Server) => {
    const usedBy = tasks.filter((t) => t.serverId === server.id);
    if (usedBy.length > 0) {
      confirm({
        title: "无法删除服务器",
        content: `有 ${usedBy.length} 个部署任务正在引用「${server.name}」（${usedBy
          .slice(0, 3)
          .map((t) => t.name)
          .join("、")}${usedBy.length > 3 ? " 等" : ""}），请先修改这些任务使用的服务器。`,
        okText: "知道了",
        hideCancel: true,
      });
      return;
    }
    confirm({
      title: "删除服务器",
      content: `确定删除服务器「${server.name}」吗？删除后不可恢复。`,
      okText: "删除",
      danger: true,
      onOk: async () => {
        await deleteServer(server.id);
        toast.success("服务器已删除");
      },
    });
  };

  const closeExport = () => {
    setExportOpen(false);
    setExportPassword("");
    setExportPasswordConfirm("");
    setExportError("");
  };

  const handleExport = async () => {
    if (!exportPassword.trim()) {
      setExportError("请输入导出密码");
      return;
    }
    if (exportPassword !== exportPasswordConfirm) {
      setExportError("两次输入的密码不一致");
      return;
    }
    if (servers.length === 0) {
      setExportError("当前没有可导出的服务器");
      return;
    }
    setExportError("");
    setExporting(true);
    try {
      const content = await encryptServerExport(exportPassword);
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      const defaultName = `codedeploy-servers-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}.json`;
      const path = await bridge.selectSavePath("导出加密服务器配置", defaultName);
      if (!path) return;
      await bridge.writeTextFile(path, content);
      toast.success(`服务器配置已加密导出：${path}`);
      closeExport();
    } catch (error) {
      toast.error(`导出失败：${bridge.errorMessage(error)}`);
    } finally {
      setExporting(false);
    }
  };

  const closeImport = () => {
    setImportOpen(false);
    setImportPassword("");
    setImportError("");
    setImportFileText("");
    setImportFileName("");
    setImportPayloadData(null);
  };

  const handlePickImport = async () => {
    if (!importPassword.trim()) {
      setImportError("请输入导入密码");
      return;
    }
    setImportError("");
    setImporting(true);
    try {
      let text = importFileText;
      if (!text) {
        const file = await bridge.selectFile("选择加密的服务器配置文件", [
          { displayName: "加密服务器文件 (*.json)", pattern: "*.json" },
        ]);
        if (!file) return;
        text = await bridge.readTextFile(file);
        setImportFileText(text);
        setImportFileName(file.split(/[\\/]/).pop() || file);
      }
      const payload = await decryptServerImport(text, importPassword);
      setImportPayloadData(payload);
    } catch (error) {
      setImportError(bridge.errorMessage(error));
    } finally {
      setImporting(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!importPayloadData) return;
    setImporting(true);
    try {
      const result = await importServersPayload(importPayloadData);
      toast.success(`服务器导入完成：新增 ${result.added} 条，覆盖 ${result.updated} 条`);
      closeImport();
    } catch (error) {
      toast.error(`导入失败：${bridge.errorMessage(error)}`);
    } finally {
      setImporting(false);
    }
  };

  const importPreview = importPayloadData ? previewServerImport(importPayloadData) : null;

  const sorted = [...servers].sort((a, b) => a.createdAt - b.createdAt);

  return (
    <div className="mx-auto max-w-[1240px] px-6 py-5">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="m-0 flex items-center gap-2 text-[20px] font-bold text-foreground">
            <ServerIcon className="size-5 text-primary" />
            服务器管理
          </h1>
          <p className="mb-0 mt-1 text-[13px] text-muted-foreground">
            统一维护部署目标服务器，支持密码与私钥认证；凭据保存在本机 IndexedDB 中，支持密码加密导入导出。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            disabled={servers.length === 0}
            onClick={() => {
              setExportPassword("");
              setExportPasswordConfirm("");
              setExportError("");
              setExportOpen(true);
            }}
          >
            <Download className="size-4" />
            导出
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setImportPassword("");
              setImportError("");
              setImportFileText("");
              setImportFileName("");
              setImportPayloadData(null);
              setImportOpen(true);
            }}
          >
            <Upload className="size-4" />
            导入
          </Button>
          <Button onClick={openAdd}>
            <Plus className="size-4" />
            新增服务器
          </Button>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-card shadow-xs">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-[160px]">名称</TableHead>
              <TableHead className="w-[190px]">主机</TableHead>
              <TableHead className="w-[110px]">用户名</TableHead>
              <TableHead className="w-[100px]">认证方式</TableHead>
              <TableHead className="w-[100px]">root 密码</TableHead>
              <TableHead className="w-[170px]">更新时间</TableHead>
              <TableHead className="text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={7} className="py-12 text-center text-[13px] text-muted-foreground">
                  还没有服务器，点击右上角「新增服务器」添加第一个部署目标。
                </TableCell>
              </TableRow>
            ) : (
              sorted.map((server) => (
                <TableRow key={server.id}>
                  <TableCell className="font-medium text-foreground">{server.name}</TableCell>
                  <TableCell className="font-mono text-[12.5px]">
                    {server.host}:{server.port || 22}
                  </TableCell>
                  <TableCell>{server.username}</TableCell>
                  <TableCell>
                    {server.authType === "privateKey" ? (
                      <Badge variant="info">私钥</Badge>
                    ) : (
                      <Badge variant="success">密码</Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    {server.rootPassword ? <Badge variant="success">已配置</Badge> : <Badge variant="muted">未配置</Badge>}
                  </TableCell>
                  <TableCell className="text-[12.5px] text-muted-foreground">{formatTime(server.updatedAt)}</TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-0.5">
                      <Tip content="使用已保存的配置测试 SSH 登录">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-[12.5px]"
                          loading={testingId === server.id}
                          onClick={() => handleTest(server)}
                        >
                          <PlugZap className="size-3.5" />
                          测试连接
                        </Button>
                      </Tip>
                      <Button variant="ghost" size="sm" className="h-7 px-2 text-[12.5px]" onClick={() => openEdit(server)}>
                        <Pencil className="size-3.5" />
                        编辑
                      </Button>
                      <Button variant="ghost" size="sm" className="h-7 px-2 text-[12.5px]" onClick={() => handleCopy(server)}>
                        <Copy className="size-3.5" />
                        复制
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-[12.5px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => handleDelete(server)}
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
      </div>

      <ServerModal open={modalOpen} server={editing} onCancel={() => setModalOpen(false)} />

      {/* 加密导出服务器弹窗 */}
      <Dialog
        open={exportOpen}
        onOpenChange={(next) => {
          if (!next) closeExport();
        }}
      >
        <DialogContent className="max-w-[460px]">
          <DialogHeader>
            <DialogTitle>加密导出服务器</DialogTitle>
            <DialogDescription>
              将导出当前全部 {servers.length} 台服务器配置（包含密码、私钥与 root 密码），并使用你设置的密码加密。
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3 pt-1">
            <Field label="导出密码" required error={exportError}>
              <Input
                type="password"
                value={exportPassword}
                onChange={(e) => {
                  setExportPassword(e.target.value);
                  if (exportError) setExportError("");
                }}
                placeholder="请输入加密密码"
                autoFocus
              />
            </Field>
            <Field label="确认密码" required>
              <Input
                type="password"
                value={exportPasswordConfirm}
                onChange={(e) => {
                  setExportPasswordConfirm(e.target.value);
                  if (exportError) setExportError("");
                }}
                placeholder="请再次输入加密密码"
              />
            </Field>
            <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-[12px] leading-relaxed text-muted-foreground">
              文件使用 PBKDF2-SHA256 派生密钥 + AES-256-GCM 加密，请牢记密码；忘记密码将无法解密恢复。
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeExport}>
              取消
            </Button>
            <Button loading={exporting} onClick={handleExport}>
              <Download className="size-3.5" />
              选择保存位置并导出
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 解密导入服务器弹窗 */}
      <Dialog
        open={importOpen}
        onOpenChange={(next) => {
          if (!next) closeImport();
        }}
      >
        <DialogContent className="max-w-[480px]">
          <DialogHeader>
            <DialogTitle>导入服务器</DialogTitle>
            <DialogDescription>
              选择加密导出的服务器配置文件，并输入导出时设置的密码进行解密。
            </DialogDescription>
          </DialogHeader>
          {importPayloadData && importPreview ? (
            <>
              <div className="flex flex-col gap-3 pt-1">
                <div className="text-[13px] text-foreground/85">
                  解密成功，共 {importPreview.total} 条服务器配置。
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="success">覆盖 {importPreview.updated} 条</Badge>
                  <Badge variant="info">新增 {importPreview.added} 条</Badge>
                </div>
                <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-[12px] leading-relaxed text-muted-foreground">
                  合并规则：主机 + 端口 + 用户名完全相同的服务器将覆盖现有配置（保留原 id 与任务引用），不同的作为新服务器新增。
                </div>
              </div>
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => {
                    setImportPayloadData(null);
                    setImportError("");
                  }}
                >
                  返回修改密码
                </Button>
                <Button loading={importing} onClick={handleConfirmImport}>
                  确认导入
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <div className="flex flex-col gap-3 pt-1">
                <Field label="导入密码" required error={importError}>
                  <Input
                    type="password"
                    value={importPassword}
                    onChange={(e) => {
                      setImportPassword(e.target.value);
                      if (importError) setImportError("");
                    }}
                    placeholder="请输入导出时设置的密码"
                    autoFocus
                  />
                </Field>
                {importFileName && (
                  <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-[12px] text-muted-foreground">
                    <span className="min-w-0 truncate" title={importFileName}>
                      已选择文件：{importFileName}
                    </span>
                    <button
                      type="button"
                      className="shrink-0 cursor-pointer border-0 bg-transparent p-0 text-[12px] text-primary underline"
                      onClick={() => {
                        setImportFileText("");
                        setImportFileName("");
                        setImportError("");
                      }}
                    >
                      重新选择
                    </button>
                  </div>
                )}
                <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-[12px] leading-relaxed text-muted-foreground">
                  合并规则：主机 + 端口 + 用户名完全相同的服务器将覆盖现有配置，不同的作为新服务器新增。
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={closeImport}>
                  取消
                </Button>
                <Button loading={importing} onClick={handlePickImport}>
                  <Upload className="size-3.5" />
                  {importFileText ? "解密" : "选择文件并解密"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
