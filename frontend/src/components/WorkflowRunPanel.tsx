import { useMemo, useState } from "react";
import {
  Bell,
  CircleCheck,
  CircleSlash,
  CircleStop,
  CircleX,
  Clock,
  Copy,
  Download,
  Hammer,
  Loader2,
  Rocket,
  Search,
  Square,
  Terminal,
  TriangleAlert,
  X,
} from "lucide-react";
import { Clipboard } from "@wailsio/runtime";
import { toast } from "sonner";
import { workflowNodeTypeLabel } from "../constants/workflow";
import * as bridge from "../services/bridge";
import { formatDuration } from "../services/format";
import { cancelWorkflowRun } from "../services/workflow";
import type { LogLine, WorkflowNodeState, WorkflowNodeType, WorkflowRunState } from "../types";
import { cn } from "../lib/utils";
import TerminalView from "./TerminalView";
import { Badge, type BadgeProps } from "./ui/badge";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Progress } from "./ui/progress";
import { Switch } from "./ui/switch";

function statusVariant(status?: string): BadgeProps["variant"] {
  switch (status) {
    case "success":
      return "success";
    case "failed":
      return "destructive";
    case "canceled":
      return "warning";
    case "running":
    case "pending":
      return "info";
    default:
      return "muted";
  }
}

function statusText(status?: string): string {
  switch (status) {
    case "success":
      return "成功";
    case "failed":
      return "失败";
    case "canceled":
      return "已取消";
    case "warning":
      return "告警";
    case "running":
      return "运行中";
    case "pending":
      return "等待中";
    case "skipped":
      return "已跳过";
    default:
      return status || "未知";
  }
}

function StatusIcon({ status }: { status: string }) {
  switch (status) {
    case "success":
      return <CircleCheck className="size-4 shrink-0 text-primary" />;
    case "warning":
      return <TriangleAlert className="size-4 shrink-0 text-amber-600" />;
    case "failed":
      return <CircleX className="size-4 shrink-0 text-destructive" />;
    case "canceled":
      return <CircleStop className="size-4 shrink-0 text-amber-600" />;
    case "running":
      return <Loader2 className="size-4 shrink-0 animate-spin text-primary" />;
    case "skipped":
      return <CircleSlash className="size-4 shrink-0 text-muted-foreground" />;
    default:
      return <Clock className="size-4 shrink-0 text-muted-foreground" />;
  }
}

function nodeTypeIcon(type: WorkflowNodeType) {
  switch (type) {
    case "build":
      return <Hammer className="size-3.5 shrink-0 text-muted-foreground" />;
    case "deploy":
      return <Rocket className="size-3.5 shrink-0 text-muted-foreground" />;
    case "command":
      return <Terminal className="size-3.5 shrink-0 text-muted-foreground" />;
    default:
      return <Bell className="size-3.5 shrink-0 text-muted-foreground" />;
  }
}

function logsToText(logs: LogLine[]): string {
  return logs
    .map((line) => {
      const time = new Date(line.ts).toLocaleTimeString("zh-CN", { hour12: false });
      return `[${time}] [${line.step || "-"}] [${line.level}] ${line.text}`;
    })
    .join("\n");
}

export default function WorkflowRunPanel({ run }: { run: WorkflowRunState }) {
  const [autoScroll, setAutoScroll] = useState(true);
  const [search, setSearch] = useState("");
  const [filterNodeId, setFilterNodeId] = useState<string | null>(null);

  const running = run.status === "pending" || run.status === "running";
  const elapsed = (run.endedAt || Date.now()) - (run.startedAt || Date.now());
  const nodeStates = run.nodeStates;

  const filteredLogs = useMemo(() => {
    if (!filterNodeId) return run.logs;
    return run.logs.filter((line) => line.nodeId === filterNodeId);
  }, [run.logs, filterNodeId]);

  const counts = useMemo(() => {
    const values = Object.values(nodeStates);
    return {
      total: values.length,
      done: values.filter((n) => n.status === "success" || n.status === "warning").length,
      failed: values.filter((n) => n.status === "failed").length,
      warning: values.filter((n) => n.status === "warning").length,
    };
  }, [nodeStates]);

  const filterNodeName = filterNodeId ? nodeStates[filterNodeId]?.nodeName || filterNodeId : "";

  const handleCancel = async () => {
    await cancelWorkflowRun(run.runId);
    toast.info("已发送取消指令");
  };

  const handleCopy = async () => {
    if (filteredLogs.length === 0) {
      toast.info("当前没有可复制的日志");
      return;
    }
    const text = logsToText(filteredLogs);
    try {
      await Clipboard.SetText(text);
      toast.success("日志已复制到剪贴板");
    } catch {
      try {
        await navigator.clipboard.writeText(text);
        toast.success("日志已复制到剪贴板");
      } catch {
        toast.error("复制失败，请检查剪贴板权限");
      }
    }
  };

  const handleExport = async () => {
    if (filteredLogs.length === 0) {
      toast.info("当前没有可导出的日志");
      return;
    }
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const defaultName = `codedeploy-workflow-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
      now.getHours(),
    )}${pad(now.getMinutes())}${pad(now.getSeconds())}.log`;
    try {
      const path = await bridge.selectSavePath("导出工作流日志", defaultName);
      if (!path) return;
      await bridge.writeTextFile(path, logsToText(filteredLogs) + "\n");
      toast.success("日志已导出");
    } catch (error) {
      toast.error(`导出失败：${bridge.errorMessage(error)}`);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {/* 工作流摘要与工具栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 shadow-xs">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="truncate text-[13.5px] font-semibold text-foreground" title={run.workflowName}>
            {run.workflowName}
          </span>
          <Badge variant={statusVariant(run.status)}>{statusText(run.status)}</Badge>
          <span className="text-[12px] text-muted-foreground">
            耗时 {formatDuration(elapsed)} · 节点 {counts.done}/{counts.total}
            {counts.warning > 0 ? ` · 告警 ${counts.warning}` : ""}
            {counts.failed > 0 ? ` · 失败 ${counts.failed}` : ""}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索日志"
              className="h-8 w-40 pl-7 text-[12.5px]"
            />
          </div>
          <div className="flex items-center gap-1.5 px-1 text-[12px] text-muted-foreground">
            <Switch checked={autoScroll} onCheckedChange={setAutoScroll} />
            自动滚动
          </div>
          <Button variant="outline" size="sm" onClick={handleCopy}>
            <Copy className="size-3.5" />
            复制
          </Button>
          <Button variant="outline" size="sm" onClick={handleExport}>
            <Download className="size-3.5" />
            导出日志
          </Button>
          {running && (
            <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" onClick={handleCancel}>
              <Square className="size-3.5" />
              取消工作流
            </Button>
          )}
        </div>
      </div>

      {run.error && (
        <div className="rounded-md border border-destructive/25 bg-destructive/5 px-3 py-2 text-[12.5px] leading-relaxed text-destructive">
          {run.error}
        </div>
      )}

      {/* 节点流水线面板 */}
      <div className="rounded-xl border border-border bg-card px-3 py-2.5 shadow-xs">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="text-[12.5px] font-medium text-foreground/85">节点流水线</div>
          {filterNodeId ? (
            <button
              type="button"
              onClick={() => setFilterNodeId(null)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-[11.5px] text-primary hover:bg-primary/15"
            >
              仅查看节点：{filterNodeName}
              <X className="size-3" />
            </button>
          ) : (
            <span className="text-[11.5px] text-muted-foreground">点击节点可只看该节点日志</span>
          )}
        </div>
        <div className="flex max-h-[280px] flex-col gap-2.5 overflow-auto pr-1">
          {run.stages.map((stage, stageIndex) => {
            const stageNodes = stage.nodes
              .map((node) => nodeStates[node.id])
              .filter((state): state is WorkflowNodeState => Boolean(state));
            return (
              <div key={stage.id}>
                <div className="mb-1.5 flex items-center gap-2">
                  <Badge variant="secondary">阶段 {stageIndex + 1}</Badge>
                  <span className="text-[12px] font-medium text-muted-foreground">{stage.name}</span>
                  <span className="text-[11px] text-muted-foreground/80">
                    {stageNodes.length === 0 ? "无节点" : `${stageNodes.length} 个节点${stageIndex < run.stages.length - 1 ? " · 阶段内并行" : ""}`}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {stageNodes.map((state) => {
                    const selected = filterNodeId === state.nodeId;
                    const duration =
                      state.durationMs ??
                      (state.startedAt ? (state.endedAt || Date.now()) - state.startedAt : undefined);
                    return (
                      <button
                        key={state.nodeId}
                        type="button"
                        onClick={() => setFilterNodeId(selected ? null : state.nodeId)}
                        className={cn(
                          "flex min-w-[190px] max-w-[280px] flex-1 cursor-pointer flex-col gap-1 rounded-lg border bg-background/60 px-2.5 py-2 text-left transition-colors",
                          selected ? "border-primary ring-1 ring-primary/35" : "border-border hover:border-primary/40",
                          state.status === "skipped" && "opacity-60",
                        )}
                      >
                        <div className="flex items-center gap-1.5">
                          <StatusIcon status={state.status} />
                          {nodeTypeIcon(state.nodeType)}
                          <span className="truncate text-[12.5px] font-medium text-foreground" title={state.nodeName}>
                            {state.nodeName}
                          </span>
                          <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                            {statusText(state.status)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span>{workflowNodeTypeLabel(state.nodeType)}</span>
                          {typeof duration === "number" && state.status !== "pending" && (
                            <span>· {formatDuration(Math.max(0, duration))}</span>
                          )}
                          {state.status === "running" && typeof state.progress === "number" && (
                            <span>· 上传 {state.progress}%</span>
                          )}
                        </div>
                        {(state.error || state.summary) && (
                          <div
                            className={cn(
                              "line-clamp-2 text-[11px] leading-snug",
                              state.error ? "text-destructive" : "text-muted-foreground",
                            )}
                            title={state.error || state.summary}
                          >
                            {state.error || state.summary}
                          </div>
                        )}
                        {state.status === "running" && typeof state.progress === "number" && (
                          <Progress value={state.progress} className="h-1" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 日志终端 */}
      <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-border bg-card p-3 shadow-xs">
        <TerminalView
          logs={filteredLogs}
          autoScroll={autoScroll}
          search={search}
          emptyText={filterNodeId ? "该节点暂无日志输出" : "等待输出..."}
        />
      </div>
    </div>
  );
}
