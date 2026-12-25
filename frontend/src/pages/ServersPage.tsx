import { useState } from "react";
import { Copy, Pencil, PlugZap, Plus, Server as ServerIcon, Trash2 } from "lucide-react";
import { toast } from "sonner";
import ServerModal from "../components/ServerModal";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { confirm } from "../components/ui/confirm";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { Tip } from "../components/ui/tooltip";
import { newId } from "../db";
import * as bridge from "../services/bridge";
import { buildSSHTarget } from "../services/deploy";
import { formatTime } from "../services/format";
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

  const sorted = [...servers].sort((a, b) => a.createdAt - b.createdAt);

  return (
    <div className="mx-auto max-w-[1240px] px-6 py-5">
      <div className="mb-4 flex items-end justify-between gap-3">
        <div>
          <h1 className="m-0 flex items-center gap-2 text-[20px] font-bold text-foreground">
            <ServerIcon className="size-5 text-primary" />
            服务器管理
          </h1>
          <p className="mb-0 mt-1 text-[13px] text-muted-foreground">
            统一维护部署目标服务器，支持密码与私钥认证；凭据保存在本机 IndexedDB 中。
          </p>
        </div>
        <Button onClick={openAdd}>
          <Plus className="size-4" />
          新增服务器
        </Button>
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
    </div>
  );
}
