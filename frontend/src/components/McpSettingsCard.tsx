import { useEffect, useState } from "react";
import { Copy, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import * as bridge from "../services/bridge";
import type { McpStatus } from "../services/bridge";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { InputNumber } from "./ui/input-number";
import { Switch } from "./ui/switch";

const TOOL_GROUPS: { label: string; tools: string[] }[] = [
  {
    label: "只读查询（Go 直读本机数据库）",
    tools: [
      "list_servers",
      "list_projects",
      "list_tasks",
      "get_task",
      "list_workflows",
      "get_workflow",
      "list_hook_profiles",
      "get_settings",
      "list_runs",
      "list_workflow_runs",
      "test_server_connection",
    ],
  },
  {
    label: "写入配置",
    tools: [
      "create_server",
      "update_server",
      "delete_server",
      "create_project",
      "update_project",
      "delete_project",
      "create_task",
      "update_task",
      "delete_task",
      "create_workflow",
      "update_workflow",
      "delete_workflow",
    ],
  },
  {
    label: "执行与运行态",
    tools: [
      "deploy_task",
      "get_deploy_status",
      "get_deploy_logs",
      "cancel_deploy",
      "run_workflow",
      "get_workflow_status",
      "get_workflow_logs",
      "cancel_workflow",
    ],
  },
];

function maskToken(token: string): string {
  if (!token) return "未生成";
  if (token.length <= 10) return "••••••••";
  return `${token.slice(0, 4)}••••••••${token.slice(-4)}`;
}

export default function McpSettingsCard() {
  const [status, setStatus] = useState<McpStatus | null>(null);
  const [port, setPort] = useState<number | undefined>(39217);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [toggling, setToggling] = useState(false);
  const [savingPort, setSavingPort] = useState(false);
  const [savingReadOnly, setSavingReadOnly] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  const applyStatus = (next: McpStatus, syncPort = true) => {
    setStatus(next);
    if (syncPort) setPort(next.port);
  };

  const refresh = async (syncPort = true) => {
    try {
      const next = await bridge.mcpGetStatus();
      applyStatus(next, syncPort);
      setLoadError("");
    } catch (error) {
      setLoadError(bridge.errorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const copyText = async (text: string, successMessage: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(successMessage);
    } catch {
      toast.error("复制失败，请手动复制");
    }
  };

  const handleToggleEnabled = async (checked: boolean) => {
    setToggling(true);
    try {
      const next = await bridge.mcpSetEnabled(checked);
      applyStatus(next);
      toast.success(checked ? "MCP 服务已启用" : "MCP 服务已停止");
    } catch (error) {
      toast.error(`操作失败：${bridge.errorMessage(error)}`);
      await refresh();
    } finally {
      setToggling(false);
    }
  };

  const handleSavePort = async () => {
    if (!status) return;
    if (port === undefined || !Number.isInteger(port) || port < 1 || port > 65535) {
      toast.error("端口范围为 1-65535");
      return;
    }
    if (port === status.port) {
      toast.info("端口未修改");
      return;
    }
    setSavingPort(true);
    try {
      const next = await bridge.mcpUpdateConfig({
        enabled: status.enabled,
        port,
        token: status.token,
        readOnly: status.readOnly,
      });
      applyStatus(next);
      toast.success(status.running ? "端口已更新并重新监听" : "端口已保存");
    } catch (error) {
      toast.error(`保存端口失败：${bridge.errorMessage(error)}`);
      await refresh();
    } finally {
      setSavingPort(false);
    }
  };

  const handleToggleReadOnly = async (checked: boolean) => {
    if (!status) return;
    setSavingReadOnly(true);
    try {
      const next = await bridge.mcpUpdateConfig({
        enabled: status.enabled,
        port: status.port,
        token: status.token,
        readOnly: checked,
      });
      applyStatus(next, false);
      toast.success(checked ? "已开启只读模式" : "已关闭只读模式");
    } catch (error) {
      toast.error(`保存失败：${bridge.errorMessage(error)}`);
      await refresh(false);
    } finally {
      setSavingReadOnly(false);
    }
  };

  const handleRegenerateToken = async () => {
    setRegenerating(true);
    try {
      const next = await bridge.mcpRegenerateToken();
      applyStatus(next, false);
      toast.success("访问令牌已重新生成，旧令牌立即失效");
    } catch (error) {
      toast.error(`重新生成失败：${bridge.errorMessage(error)}`);
      await refresh(false);
    } finally {
      setRegenerating(false);
    }
  };

  const endpoint = status?.url || `http://127.0.0.1:${port ?? 39217}/mcp`;
  const tokenForSnippet = status?.token || "<开启服务后生成的令牌>";
  const snippet = JSON.stringify({
    mcpServers: {
      codedeploy: {
        url: endpoint,
        headers: { Authorization: `Bearer ${tokenForSnippet}` },
      },
    },
  });

  const statusBadge = !status
    ? { text: loading ? "加载中" : "不可用", variant: "muted" as const }
    : status.running
      ? { text: "运行中", variant: "success" as const }
      : status.lastError
        ? { text: "启动失败", variant: "destructive" as const }
        : { text: "已停止", variant: "muted" as const };

  return (
    <Card className="gap-0 py-0">
      <div className="flex items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="text-[14px] font-semibold text-foreground">MCP 服务</div>
          <Badge variant={statusBadge.variant}>{statusBadge.text}</Badge>
        </div>
        {status?.running && (
          <span className="font-mono text-[11.5px] text-muted-foreground">{endpoint}</span>
        )}
      </div>

      {loadError && (
        <div className="border-b border-border/70 px-4 py-2.5 text-[12.5px] text-destructive">
          读取 MCP 状态失败：{loadError}
        </div>
      )}
      {status?.lastError && (
        <div className="border-b border-border/70 px-4 py-2.5 text-[12.5px] text-destructive">
          {status.lastError}
        </div>
      )}

      <div className="flex flex-col">
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div>
            <div className="text-[13.5px] font-medium text-foreground">启用 MCP 服务</div>
            <div className="mt-0.5 text-[12.5px] text-muted-foreground">
              仅监听本机 127.0.0.1，供 Trae / Cursor 等 AI 客户端通过 Streamable HTTP 调用 CodeDeploy；默认关闭。
            </div>
          </div>
          <Switch
            checked={status?.enabled ?? false}
            disabled={!status || loading || toggling}
            onCheckedChange={handleToggleEnabled}
          />
        </div>
        <div className="mx-4 h-px bg-border/70" />

        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div>
            <div className="text-[13.5px] font-medium text-foreground">监听端口</div>
            <div className="mt-0.5 text-[12.5px] text-muted-foreground">
              范围 1-65535，默认 39217；修改运行中的端口会先尝试监听新端口，失败时保留原配置。
            </div>
          </div>
          <div className="flex items-center gap-2">
            <InputNumber
              value={port}
              onChange={setPort}
              min={1}
              max={65535}
              disabled={!status || savingPort}
              className="w-[110px]"
            />
            <Button
              variant="outline"
              loading={savingPort}
              disabled={!status || loading}
              onClick={handleSavePort}
            >
              保存端口
            </Button>
          </div>
        </div>
        <div className="mx-4 h-px bg-border/70" />

        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div>
            <div className="text-[13.5px] font-medium text-foreground">访问令牌</div>
            <div className="mt-0.5 text-[12.5px] text-muted-foreground">
              客户端需携带 Authorization: Bearer 令牌；重新生成后旧令牌立即失效。令牌保存在本机 mcp.json，请勿提交到仓库。
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded-md border border-border bg-muted/50 px-2.5 py-1.5 font-mono text-[12px] text-foreground">
              {maskToken(status?.token || "")}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={!status?.token}
              onClick={() => copyText(status?.token || "", "访问令牌已复制")}
            >
              <Copy className="size-3.5" />
              复制
            </Button>
            <Button
              variant="outline"
              size="sm"
              loading={regenerating}
              disabled={!status}
              onClick={handleRegenerateToken}
            >
              <RefreshCw className="size-3.5" />
              重新生成
            </Button>
          </div>
        </div>
        <div className="mx-4 h-px bg-border/70" />

        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div>
            <div className="text-[13.5px] font-medium text-foreground">只读模式</div>
            <div className="mt-0.5 text-[12.5px] text-muted-foreground">
              开启后仅允许只读查询与连接测试，禁止所有写操作以及部署 / 工作流执行。
            </div>
          </div>
          <Switch
            checked={status?.readOnly ?? false}
            disabled={!status || savingReadOnly}
            onCheckedChange={handleToggleReadOnly}
          />
        </div>
      </div>

      <div className="border-t border-border/70 px-4 py-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[13.5px] font-medium text-foreground">客户端接入地址</div>
            <div className="mt-1 break-all font-mono text-[12px] text-muted-foreground">{endpoint}</div>
          </div>
          <Button variant="outline" size="sm" onClick={() => copyText(endpoint, "接入地址已复制")}>
            <Copy className="size-3.5" />
            复制地址
          </Button>
        </div>
        <div className="mt-3 rounded-lg border border-border bg-muted/40 px-3 py-2">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[12px] text-muted-foreground">Streamable HTTP 客户端配置示例</span>
            <Button variant="ghost" size="xs" onClick={() => copyText(snippet, "配置示例已复制")}>
              <Copy className="size-3.5" />
              复制配置
            </Button>
          </div>
          <pre className="mt-1.5 whitespace-pre-wrap break-all font-mono text-[11.5px] leading-relaxed text-foreground">
            {snippet}
          </pre>
        </div>
      </div>

      <details className="border-t border-border/70 px-4 py-3.5">
        <summary className="cursor-pointer text-[13px] font-medium text-foreground">
          可用工具（{TOOL_GROUPS.reduce((sum, group) => sum + group.tools.length, 0)} 个）
        </summary>
        <div className="mt-3 flex flex-col gap-2.5">
          {TOOL_GROUPS.map((group) => (
            <div key={group.label}>
              <div className="text-[12px] text-muted-foreground">{group.label}</div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {group.tools.map((tool) => (
                  <code key={tool} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11.5px] text-foreground">
                    {tool}
                  </code>
                ))}
              </div>
            </div>
          ))}
        </div>
      </details>
    </Card>
  );
}
