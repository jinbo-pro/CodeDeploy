import { useEffect, useMemo, useState } from "react";
import {
  CircleCheck,
  CircleSlash,
  CircleStop,
  CircleX,
  Clock,
  Copy,
  Download,
  Eraser,
  Eye,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { Clipboard } from "@wailsio/runtime";
import { toast } from "sonner";
import TerminalView from "../components/TerminalView";
import WorkflowRunPanel from "../components/WorkflowRunPanel";
import { Badge, type BadgeProps } from "../components/ui/badge";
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
import { Input } from "../components/ui/input";
import { Progress } from "../components/ui/progress";
import { Segmented } from "../components/ui/segmented";
import { Switch } from "../components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import { Tip } from "../components/ui/tooltip";
import * as bridge from "../services/bridge";
import { cancelAllRuns, cancelRun, startSingleRun } from "../services/deploy";
import { cancelAllWorkflowRuns, startWorkflowRun } from "../services/workflow";
import { formatDuration, formatTime, modeLabel, statusLabel, stepLabel } from "../services/format";
import { workflowNodeTypeLabel } from "../constants/workflow";
import { useDataStore } from "../stores/dataStore";
import { isTaskRunning, isWorkflowRunning, useRuntimeStore } from "../stores/runtimeStore";
import type { LogLine, RunHistory, RunState, WorkflowRunHistory } from "../types";
import { cn } from "../lib/utils";

const PAGE_SIZE = 12;

function statusVariant(status?: string): BadgeProps["variant"] {
  switch (status) {
    case "success":
      return "success";
    case "failed":
      return "destructive";
    case "canceled":
      return "warning";
    case "running":
      return "info";
    default:
      return "muted";
  }
}

function StatusIcon({ status }: { status: string }) {
  switch (status) {
    case "success":
      return <CircleCheck className="size-4 shrink-0 text-primary" />;
    case "failed":
      return <CircleX className="size-4 shrink-0 text-destructive" />;
    case "canceled":
      return <CircleStop className="size-4 shrink-0 text-amber-600" />;
    case "warning":
      return <TriangleAlert className="size-4 shrink-0 text-amber-600" />;
    case "skipped":
      return <CircleSlash className="size-4 shrink-0 text-muted-foreground" />;
    case "running":
      return <Loader2 className="size-4 shrink-0 animate-spin text-primary" />;
    default:
      return <Clock className="size-4 shrink-0 text-muted-foreground" />;
  }
}

function logsToText(logs: LogLine[], prefix?: (line: LogLine) => string): string {
  return logs
    .map((line) => {
      const time = new Date(line.ts).toLocaleTimeString("zh-CN", { hour12: false });
      const task = prefix ? prefix(line) : "";
      return `[${time}]${task ? ` [${task}]` : ""} [${line.step || "-"}] [${line.level}] ${line.text}`;
    })
    .join("\n");
}

type HistoryRow =
  | { kind: "deploy"; startedAt: number; record: RunHistory }
  | { kind: "workflow"; startedAt: number; record: WorkflowRunHistory };

export default function ConsolePage() {
  const runs = useRuntimeStore((s) => s.runs);
  const runOrder = useRuntimeStore((s) => s.runOrder);
  const batches = useRuntimeStore((s) => s.batches);
  const batchOrder = useRuntimeStore((s) => s.batchOrder);
  const activeBatchId = useRuntimeStore((s) => s.activeBatchId);
  const activeRunId = useRuntimeStore((s) => s.activeRunId);
  const workflowRuns = useRuntimeStore((s) => s.workflowRuns);
  const workflowRunOrder = useRuntimeStore((s) => s.workflowRunOrder);
  const activeWorkflowRunId = useRuntimeStore((s) => s.activeWorkflowRunId);
  const consoleView = useRuntimeStore((s) => s.consoleView);
  const setActiveRun = useRuntimeStore((s) => s.setActiveRun);
  const setActiveBatch = useRuntimeStore((s) => s.setActiveBatch);
  const setActiveWorkflowRun = useRuntimeStore((s) => s.setActiveWorkflowRun);
  const setConsoleView = useRuntimeStore((s) => s.setConsoleView);
  const clearRuns = useRuntimeStore((s) => s.clearRuns);

  const runHistory = useDataStore((s) => s.runHistory);
  const deleteRunHistory = useDataStore((s) => s.deleteRunHistory);
  const clearRunHistory = useDataStore((s) => s.clearRunHistory);
  const workflowRunHistory = useDataStore((s) => s.workflowRunHistory);
  const deleteWorkflowRunHistory = useDataStore((s) => s.deleteWorkflowRunHistory);
  const clearWorkflowRunHistory = useDataStore((s) => s.clearWorkflowRunHistory);

  const [tab, setTab] = useState("current");
  const [autoScroll, setAutoScroll] = useState(true);
  const [search, setSearch] = useState("");
  const [historySearch, setHistorySearch] = useState("");
  const [historyKind, setHistoryKind] = useState<"all" | "deploy" | "workflow">("all");
  const [historyPage, setHistoryPage] = useState(1);
  const [viewingHistory, setViewingHistory] = useState<RunHistory | null>(null);
  const [viewingWorkflowHistory, setViewingWorkflowHistory] = useState<WorkflowRunHistory | null>(null);

  const orderedRuns = useMemo(
    () => runOrder.map((id) => runs[id]).filter((r): r is RunState => Boolean(r)),
    [runs, runOrder],
  );

  const activeBatch = activeBatchId ? batches[activeBatchId] : null;
  const activeRun = activeRunId ? runs[activeRunId] : null;
  const activeWorkflowRun = activeWorkflowRunId ? workflowRuns[activeWorkflowRunId] : null;
  const activeBatchRuns = useMemo(() => {
    if (!activeBatch) return [];
    return (activeBatch.runIds || []).map((id) => runs[id]).filter((r): r is RunState => Boolean(r));
  }, [activeBatch, runs]);

  useEffect(() => {
    if (!activeBatchId && !activeWorkflowRunId && orderedRuns.length > 0) {
      const last = orderedRuns[orderedRuns.length - 1];
      setActiveBatch(last.batchId);
      setActiveRun(last.runId);
    }
  }, [activeBatchId, activeWorkflowRunId, orderedRuns, setActiveBatch, setActiveRun]);

  const deployRunningCount = orderedRuns.filter((r) => r.status === "running" || r.status === "pending").length;
  const workflowRunningCount = workflowRunOrder.filter((id) => {
    const run = workflowRuns[id];
    return run && (run.status === "running" || run.status === "pending");
  }).length;
  const runningCount = deployRunningCount + workflowRunningCount;

  const currentLogs = useMemo(() => {
    if (consoleView === "merged" && activeBatch) {
      const combined: Array<{ line: LogLine; taskName: string }> = [];
      for (const run of activeBatchRuns) {
        for (const line of run.logs) combined.push({ line, taskName: run.taskName });
      }
      combined.sort((a, b) => a.line.ts - b.line.ts);
      return combined.map((c) => c.line);
    }
    return activeRun?.logs || [];
  }, [consoleView, activeBatch, activeBatchRuns, activeRun]);

  const mergedTaskNameMap = useMemo(() => {
    const map = new Map<LogLine, string>();
    if (consoleView === "merged" && activeBatch) {
      for (const run of activeBatchRuns) {
        for (const line of run.logs) map.set(line, run.taskName);
      }
    }
    return map;
  }, [consoleView, activeBatch, activeBatchRuns]);

  const handleExportCurrent = async () => {
    if (currentLogs.length === 0) {
      toast.info("当前没有可导出的日志");
      return;
    }
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const defaultName = `codedeploy-logs-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
      now.getHours(),
    )}${pad(now.getMinutes())}${pad(now.getSeconds())}.log`;
    try {
      const path = await bridge.selectSavePath("导出当前日志", defaultName);
      if (!path) return;
      const text =
        consoleView === "merged" && activeBatch
          ? logsToText(currentLogs, (line) => mergedTaskNameMap.get(line) || "")
          : logsToText(currentLogs);
      await bridge.writeTextFile(path, text + "\n");
      toast.success("日志已导出");
    } catch (error) {
      toast.error(`导出失败：${bridge.errorMessage(error)}`);
    }
  };

  const handleCopyLogs = async () => {
    if (currentLogs.length === 0) {
      toast.info("当前没有可复制的日志");
      return;
    }
    const text =
      consoleView === "merged" && activeBatch
        ? logsToText(currentLogs, (line) => mergedTaskNameMap.get(line) || "")
        : logsToText(currentLogs);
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

  const handleClearCurrent = () => {
    confirm({
      title: "清空当前运行记录",
      content: "将清空已结束的运行记录（运行中的任务会保留），历史记录不受影响。",
      okText: "清空",
      onOk: () => {
        clearRuns();
        toast.success("已清空已结束的运行记录");
      },
    });
  };

  const handleCancelAll = async () => {
    if (runningCount === 0) return;
    try {
      await cancelAllRuns();
      await cancelAllWorkflowRuns();
      toast.info("已发送取消指令");
    } catch (error) {
      toast.error(`取消失败：${bridge.errorMessage(error)}`);
    }
  };

  const handleCancelRun = async (runId: string) => {
    try {
      await cancelRun(runId);
      toast.info("已发送取消指令");
    } catch (error) {
      toast.error(`取消失败：${bridge.errorMessage(error)}`);
    }
  };

  const handleRerun = (taskId: string, taskName: string) => {
    const task = useDataStore.getState().tasks.find((t) => t.id === taskId);
    if (!task) {
      toast.error(`任务「${taskName}」不存在，可能已被删除`);
      return;
    }
    if (isTaskRunning(taskId)) {
      toast.info(`任务「${taskName}」正在运行中，请等待结束`);
      return;
    }
    startSingleRun(taskId).catch((error) => {
      toast.error(`启动失败：${bridge.errorMessage(error)}`);
    });
  };

  const handleDeleteHistory = (record: RunHistory) => {
    confirm({
      title: "删除历史记录",
      content: `确定删除「${record.taskName}」在 ${formatTime(record.startedAt)} 的运行记录及日志吗？`,
      okText: "删除",
      danger: true,
      onOk: async () => {
        await deleteRunHistory(record.runId);
        toast.success("历史记录已删除");
      },
    });
  };

  const handleRerunWorkflow = (workflowId: string, workflowName: string) => {
    const workflow = useDataStore.getState().workflows.find((w) => w.id === workflowId);
    if (!workflow) {
      toast.error(`工作流「${workflowName}」不存在，可能已被删除`);
      return;
    }
    if (isWorkflowRunning(workflowId)) {
      toast.info(`工作流「${workflowName}」正在运行中，请等待结束`);
      return;
    }
    startWorkflowRun(workflowId).catch((error) => {
      toast.error(`启动失败：${bridge.errorMessage(error)}`);
    });
  };

  const handleDeleteWorkflowHistory = (record: WorkflowRunHistory) => {
    confirm({
      title: "删除历史记录",
      content: `确定删除工作流「${record.workflowName}」在 ${formatTime(record.startedAt)} 的运行记录及日志吗？`,
      okText: "删除",
      danger: true,
      onOk: async () => {
        await deleteWorkflowRunHistory(record.runId);
        toast.success("历史记录已删除");
      },
    });
  };

  const handleClearHistory = () => {
    const total = runHistory.length + workflowRunHistory.length;
    if (total === 0) return;
    confirm({
      title: "清空历史记录",
      content: `确定清空全部 ${runHistory.length} 条部署历史与 ${workflowRunHistory.length} 条工作流历史记录及日志吗？删除后不可恢复。`,
      okText: "清空",
      danger: true,
      onOk: async () => {
        await clearRunHistory();
        await clearWorkflowRunHistory();
        toast.success("历史记录已清空");
      },
    });
  };

  const workflowTargetLabel = (record: WorkflowRunHistory) => {
    const hosts = Array.from(
      new Set(record.nodes.flatMap((n) => (n.targets || []).map((t) => t.serverHost || "")).filter(Boolean)),
    );
    if (hosts.length > 0) return hosts.join("、");
    return `${record.nodes.length} 个节点`;
  };

  const mergedHistory = useMemo<HistoryRow[]>(() => {
    const rows: HistoryRow[] = [
      ...runHistory.map((record) => ({ kind: "deploy" as const, startedAt: record.startedAt, record })),
      ...workflowRunHistory.map((record) => ({ kind: "workflow" as const, startedAt: record.startedAt, record })),
    ];
    rows.sort((a, b) => b.startedAt - a.startedAt);
    const keyword = historySearch.trim().toLowerCase();
    return rows.filter((row) => {
      if (historyKind !== "all" && row.kind !== historyKind) return false;
      if (!keyword) return true;
      if (row.kind === "deploy") {
        const r = row.record;
        return (
          r.taskName.toLowerCase().includes(keyword) ||
          r.projectName.toLowerCase().includes(keyword) ||
          r.serverLabel.toLowerCase().includes(keyword)
        );
      }
      const w = row.record;
      const serverText = w.nodes
        .flatMap((n) => (n.targets || []).map((t) => t.serverHost || ""))
        .join(" ")
        .toLowerCase();
      return (
        w.workflowName.toLowerCase().includes(keyword) ||
        w.projectName.toLowerCase().includes(keyword) ||
        serverText.includes(keyword)
      );
    });
  }, [runHistory, workflowRunHistory, historySearch, historyKind]);

  useEffect(() => {
    setHistoryPage(1);
  }, [historySearch, historyKind, runHistory.length, workflowRunHistory.length]);

  const totalHistoryPages = Math.max(1, Math.ceil(mergedHistory.length / PAGE_SIZE));
  const safePage = Math.min(historyPage, totalHistoryPages);
  const pagedHistory = mergedHistory.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const exportWorkflowHistoryLogs = async () => {
    if (!viewingWorkflowHistory) return;
    try {
      const path = await bridge.selectSavePath(
        "导出工作流历史日志",
        `codedeploy-workflow-history-${viewingWorkflowHistory.runId.slice(0, 12)}.log`,
      );
      if (!path) return;
      await bridge.writeTextFile(path, logsToText(viewingWorkflowHistory.logs) + "\n");
      toast.success("历史日志已导出");
    } catch (error) {
      toast.error(`导出失败：${bridge.errorMessage(error)}`);
    }
  };

  const activeBatchDone = activeBatch?.done ?? 0;
  const activeBatchTotal = activeBatch?.total ?? 0;

  return (
    <div className="mx-auto flex h-full max-w-[1400px] flex-col px-6 py-5">
      <div className="mb-3 flex items-end justify-between gap-3">
        <div>
          <h1 className="m-0 text-[20px] font-bold text-foreground">控制台</h1>
          <p className="mb-0 mt-1 text-[13px] text-muted-foreground">
            统一查看多任务部署的实时输出、上传进度与历史运行记录。
          </p>
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
        <TabsList className="mb-3">
          <TabsTrigger value="current">当前运行{runningCount > 0 ? `（${runningCount} 运行中）` : ""}</TabsTrigger>
          <TabsTrigger value="history">历史记录（{runHistory.length + workflowRunHistory.length}）</TabsTrigger>
        </TabsList>

        <TabsContent value="current" className="min-h-0 flex-1">
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            {/* 批次信息（选中工作流运行时由工作流面板展示自身工具栏） */}
            {!activeWorkflowRun && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-xs">
              {activeBatch ? (
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
                  <Badge variant={activeBatch.mode === "parallel" ? "info" : "success"}>
                    {modeLabel(activeBatch.mode)}
                  </Badge>
                  <span className="text-[13px] text-foreground/85">
                    完成 <span className="font-semibold text-primary">{activeBatchDone}</span> / {activeBatchTotal}
                  </span>
                  <div className="w-[180px]">
                    <Progress
                      value={activeBatchTotal > 0 ? Math.round((activeBatchDone / activeBatchTotal) * 100) : 0}
                    />
                  </div>
                  <Badge
                    variant={
                      activeBatch.status === "finished"
                        ? "success"
                        : activeBatch.status === "canceled"
                          ? "warning"
                          : "info"
                    }
                  >
                    {activeBatch.status === "finished" ? "已完成" : activeBatch.status === "canceled" ? "已取消" : "执行中"}
                  </Badge>
                  <span className="text-[12px] text-muted-foreground">批次 {activeBatch.batchId.slice(0, 8)}</span>
                </div>
              ) : (
                <span className="text-[13px] text-muted-foreground">暂无运行中的批次</span>
              )}
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  disabled={runningCount === 0}
                  onClick={handleCancelAll}
                >
                  <CircleStop className="size-3.5" />
                  取消全部
                </Button>
                <Button size="sm" variant="outline" onClick={handleExportCurrent}>
                  <Download className="size-3.5" />
                  导出日志
                </Button>
                <Button size="sm" variant="outline" onClick={handleClearCurrent}>
                  <Eraser className="size-3.5" />
                  清空
                </Button>
              </div>
            </div>
            )}

            {orderedRuns.length === 0 && workflowRunOrder.length === 0 ? (
              <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-border bg-card">
                <div className="text-[13px] text-muted-foreground py-4">
                  还没有运行记录，去「部署任务」或「工作流」发起一次部署吧
                </div>
              </div>
            ) : (
              <div className="flex h-[560px] min-h-0 gap-3">
                {/* 左侧运行列表 */}
                <aside className="flex w-[290px] shrink-0 flex-col overflow-auto rounded-xl border border-border bg-card p-2 shadow-xs">
                  {workflowRunOrder.length > 0 && (
                    <div className="mb-2">
                      <div className="px-2 pb-1 text-[11.5px] font-semibold text-muted-foreground">工作流运行</div>
                      <div className="flex flex-col gap-1">
                        {workflowRunOrder.map((runId) => {
                          const wfRun = workflowRuns[runId];
                          if (!wfRun) return null;
                          const active = activeWorkflowRunId === runId;
                          const duration = (wfRun.endedAt || Date.now()) - (wfRun.startedAt || Date.now());
                          const states = Object.values(wfRun.nodeStates);
                          const done = states.filter((n) => n.status === "success" || n.status === "warning").length;
                          const isRunning = wfRun.status === "pending" || wfRun.status === "running";
                          const percent = states.length > 0 ? Math.round((done / states.length) * 100) : 0;
                          return (
                            <div
                              key={runId}
                              onClick={() => {
                                setActiveBatch(null);
                                setActiveRun(null);
                                setActiveWorkflowRun(runId);
                              }}
                              className={cn(
                                "cursor-pointer rounded-md border px-2.5 py-2 transition-colors",
                                active
                                  ? "border-primary/30 bg-primary/5"
                                  : "border-transparent hover:border-border hover:bg-accent/40",
                              )}
                            >
                              <div className="flex items-center gap-2">
                                <StatusIcon status={wfRun.status} />
                                <span
                                  className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground"
                                  title={wfRun.workflowName}
                                >
                                  {wfRun.workflowName}
                                </span>
                                <span className="shrink-0 text-[11px] text-muted-foreground">
                                  {formatDuration(Math.max(0, duration))}
                                </span>
                              </div>
                              <div className="mt-0.5 flex items-center justify-between gap-2 pl-6 text-[11.5px] text-muted-foreground">
                                <span className="truncate">{wfRun.projectName}</span>
                                <span className="shrink-0">
                                  {statusLabel(wfRun.status)} · {done}/{states.length}
                                </span>
                              </div>
                              {isRunning && (
                                <div className="mt-1.5 pl-6">
                                  <Progress value={percent} />
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {batchOrder.map((batchId) => {
                    const batch = batches[batchId];
                    if (!batch) return null;
                    const batchRuns = (batch.runIds || [])
                      .map((id) => runs[id])
                      .filter((r): r is RunState => Boolean(r));
                    if (batchRuns.length === 0) return null;
                    return (
                      <div key={batchId} className="mb-2">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveWorkflowRun(null);
                            setActiveBatch(batchId);
                          }}
                          className={cn(
                            "flex w-full cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-left text-[12px]",
                            activeBatchId === batchId && !activeWorkflowRun
                              ? "bg-primary/10 text-primary"
                              : "text-muted-foreground hover:bg-accent",
                          )}
                        >
                          <span className="font-semibold">
                            {modeLabel(batch.mode)}批次 · {batch.done}/{batch.total}
                          </span>
                          <span>
                            {batch.status === "running" ? "执行中" : batch.status === "canceled" ? "已取消" : "已完成"}
                          </span>
                        </button>
                        <div className="mt-1 flex flex-col gap-1">
                          {batchRuns.map((run) => {
                            const active = activeRunId === run.runId;
                            const duration = run.startedAt
                              ? (run.endedAt || Date.now()) - run.startedAt
                              : 0;
                            return (
                              <div
                                key={run.runId}
                                onClick={() => {
                                  setActiveWorkflowRun(null);
                                  setActiveBatch(batchId);
                                  setActiveRun(run.runId);
                                }}
                                className={cn(
                                  "cursor-pointer rounded-md border px-2.5 py-2 transition-colors",
                                  active && !activeWorkflowRun
                                    ? "border-primary/30 bg-primary/5"
                                    : "border-transparent hover:border-border hover:bg-accent/40",
                                )}
                              >
                                <div className="flex items-center gap-2">
                                  <StatusIcon status={run.status} />
                                  <span
                                    className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground"
                                    title={run.taskName}
                                  >
                                    {run.taskName}
                                  </span>
                                  <span className="shrink-0 text-[11px] text-muted-foreground">
                                    {formatDuration(duration)}
                                  </span>
                                </div>
                                <div className="mt-0.5 flex items-center justify-between gap-2 pl-6 text-[11.5px] text-muted-foreground">
                                  <span className="truncate">{run.projectName}</span>
                                  <div className="flex shrink-0 items-center gap-1">
                                    <span>{statusLabel(run.status)}</span>
                                    <Tip content="再次执行">
                                      <span
                                        className="inline-flex"
                                        onClick={(e) => e.stopPropagation()}
                                      >
                                        <Button
                                          variant="ghost"
                                          size="icon-sm"
                                          className="size-6 text-muted-foreground hover:text-primary"
                                          disabled={run.status === "pending" || run.status === "running"}
                                          onClick={() => handleRerun(run.taskId, run.taskName)}
                                        >
                                          <RotateCcw className="size-3.5" />
                                        </Button>
                                      </span>
                                    </Tip>
                                  </div>
                                </div>
                                {run.status === "running" && (
                                  <div className="mt-1.5 pl-6">
                                    <Progress value={run.progress ?? 0} />
                                    <div className="mt-0.5 text-[11px] text-primary">{stepLabel(run.step)}</div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </aside>

                {/* 右侧终端输出 / 工作流运行面板 */}
                {activeWorkflowRun ? (
                  <WorkflowRunPanel run={activeWorkflowRun} />
                ) : (
                <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card p-3 shadow-xs">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-[13.5px] font-semibold text-foreground">
                        {consoleView === "merged"
                          ? `合并视图 · ${activeBatch ? modeLabel(activeBatch.mode) : ""}批次`
                          : activeRun
                            ? `${activeRun.projectName} / ${activeRun.taskName}`
                            : "当前任务"}
                      </span>
                      {activeRun && consoleView === "single" && (
                        <>
                          <Badge variant={statusVariant(activeRun.status)}>{statusLabel(activeRun.status)}</Badge>
                          <span className="text-[12px] text-muted-foreground">{stepLabel(activeRun.step)}</span>
                        </>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Segmented
                        value={consoleView}
                        onChange={setConsoleView}
                        options={[
                          { label: "当前任务", value: "single" },
                          { label: "合并全部", value: "merged" },
                        ]}
                      />
                      <Tip content="自动滚动到最新日志">
                        <span className="flex items-center gap-1 text-[12px] text-muted-foreground">
                          <RefreshCw className="size-3.5" />
                          <Switch checked={autoScroll} onCheckedChange={setAutoScroll} />
                        </span>
                      </Tip>
                      <div className="relative w-[160px]">
                        <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          value={search}
                          onChange={(e) => setSearch(e.target.value)}
                          placeholder="关键字高亮"
                          className="h-8 pl-7 text-[12px]"
                        />
                      </div>
                      <Button size="sm" variant="outline" onClick={handleCopyLogs}>
                        <Copy className="size-3.5" />
                        复制
                      </Button>
                      <Button size="sm" variant="outline" onClick={handleExportCurrent}>
                        <Download className="size-3.5" />
                        导出
                      </Button>
                      {activeRun && (activeRun.status === "running" || activeRun.status === "pending") && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => handleCancelRun(activeRun.runId)}
                        >
                          <CircleStop className="size-3.5" />
                          取消任务
                        </Button>
                      )}
                    </div>
                  </div>
                  <TerminalView
                    logs={currentLogs}
                    autoScroll={autoScroll}
                    search={search}
                    showTaskName={consoleView === "merged" ? (line) => mergedTaskNameMap.get(line) || "" : undefined}
                    emptyText={activeRun ? "等待输出..." : "请选择左侧任务查看日志"}
                  />
                </section>
                )}
              </div>
            )}
          </div>
        </TabsContent>

        <TabsContent value="history" className="flex min-h-0 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 shadow-xs">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-[300px] max-w-full">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="按任务 / 工作流、项目、服务器搜索历史"
                  className="pl-8"
                />
              </div>
              <Segmented
                value={historyKind}
                onChange={(v) => setHistoryKind(v as "all" | "deploy" | "workflow")}
                options={[
                  { label: "全部", value: "all" },
                  { label: "部署", value: "deploy" },
                  { label: "工作流", value: "workflow" },
                ]}
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[12px] text-muted-foreground">
                共 {runHistory.length + workflowRunHistory.length} 条，历史日志保存在本机 IndexedDB，不参与数据导出
              </span>
              <Button
                size="sm"
                variant="outline"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                disabled={runHistory.length + workflowRunHistory.length === 0}
                onClick={handleClearHistory}
              >
                <Trash2 className="size-3.5" />
                清空历史
              </Button>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-border bg-card shadow-xs">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-[110px]">类型</TableHead>
                  <TableHead className="w-[170px]">名称</TableHead>
                  <TableHead className="w-[130px]">项目</TableHead>
                  <TableHead className="w-[190px]">服务器 / 节点</TableHead>
                  <TableHead className="w-[88px]">状态</TableHead>
                  <TableHead className="w-[90px]">耗时</TableHead>
                  <TableHead className="w-[165px]">开始时间</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pagedHistory.length === 0 ? (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={8} className="py-12 text-center text-[13px] text-muted-foreground">
                      暂无历史记录
                    </TableCell>
                  </TableRow>
                ) : (
                  pagedHistory.map((row) => {
                    if (row.kind === "deploy") {
                      const record = row.record;
                      return (
                        <TableRow key={`deploy-${record.runId}`}>
                          <TableCell>
                            <Badge variant="muted">部署 · {modeLabel(record.mode)}</Badge>
                          </TableCell>
                          <TableCell className="font-medium text-foreground">{record.taskName}</TableCell>
                          <TableCell>{record.projectName}</TableCell>
                          <TableCell className="max-w-[190px] truncate" title={record.serverLabel}>
                            {record.serverLabel}
                          </TableCell>
                          <TableCell>
                            <Badge variant={statusVariant(record.status)}>{statusLabel(record.status)}</Badge>
                          </TableCell>
                          <TableCell>{formatDuration(record.durationMs)}</TableCell>
                          <TableCell className="text-[12.5px] text-muted-foreground">
                            {formatTime(record.startedAt)}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center justify-end gap-0.5">
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-[12.5px]"
                                onClick={() => handleRerun(record.taskId, record.taskName)}
                              >
                                <RotateCcw className="size-3.5" />
                                再次执行
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-[12.5px]"
                                onClick={() => setViewingHistory(record)}
                              >
                                <Eye className="size-3.5" />
                                查看日志
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-[12.5px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                                onClick={() => handleDeleteHistory(record)}
                              >
                                <Trash2 className="size-3.5" />
                                删除
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    }
                    const record = row.record;
                    const targetText = workflowTargetLabel(record);
                    return (
                      <TableRow key={`workflow-${record.runId}`}>
                        <TableCell>
                          <Badge variant="info">工作流</Badge>
                        </TableCell>
                        <TableCell className="font-medium text-foreground">{record.workflowName}</TableCell>
                        <TableCell>{record.projectName}</TableCell>
                        <TableCell className="max-w-[190px] truncate" title={targetText}>
                          {targetText}
                        </TableCell>
                        <TableCell>
                          <Badge variant={statusVariant(record.status)}>{statusLabel(record.status)}</Badge>
                        </TableCell>
                        <TableCell>{formatDuration(record.durationMs)}</TableCell>
                        <TableCell className="text-[12.5px] text-muted-foreground">
                          {formatTime(record.startedAt)}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center justify-end gap-0.5">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-[12.5px]"
                              onClick={() => handleRerunWorkflow(record.workflowId, record.workflowName)}
                            >
                              <RotateCcw className="size-3.5" />
                              再次执行
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-[12.5px]"
                              onClick={() => setViewingWorkflowHistory(record)}
                            >
                              <Eye className="size-3.5" />
                              查看日志
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-[12.5px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                              onClick={() => handleDeleteWorkflowHistory(record)}
                            >
                              <Trash2 className="size-3.5" />
                              删除
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
            {mergedHistory.length > PAGE_SIZE && (
              <div className="flex items-center justify-between border-t border-border/70 px-3 py-2 text-[12.5px] text-muted-foreground">
                <span>
                  第 {safePage} / {totalHistoryPages} 页，共 {mergedHistory.length} 条
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={safePage <= 1}
                    onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                  >
                    上一页
                  </Button>
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={safePage >= totalHistoryPages}
                    onClick={() => setHistoryPage((p) => Math.min(totalHistoryPages, p + 1))}
                  >
                    下一页
                  </Button>
                </div>
              </div>
            )}
          </div>
        </TabsContent>
      </Tabs>

      <Dialog open={Boolean(viewingHistory)} onOpenChange={(next) => !next && setViewingHistory(null)}>
        <DialogContent className="max-w-[900px]">
          <DialogHeader>
            <DialogTitle className="truncate text-[15px]">
              {viewingHistory
                ? `${viewingHistory.projectName} / ${viewingHistory.taskName} · ${formatTime(viewingHistory.startedAt)}`
                : "历史日志"}
            </DialogTitle>
            <DialogDescription className="sr-only">历史运行日志</DialogDescription>
          </DialogHeader>
          {viewingHistory && (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
                <Badge variant={statusVariant(viewingHistory.status)}>{statusLabel(viewingHistory.status)}</Badge>
                <span>模式：{modeLabel(viewingHistory.mode)}</span>
                <span>服务器：{viewingHistory.serverLabel}</span>
                <span>耗时：{formatDuration(viewingHistory.durationMs)}</span>
                <span>日志：{viewingHistory.logs.length} 行</span>
              </div>
              {viewingHistory.error && (
                <div className="rounded-md border border-destructive/25 bg-destructive/5 px-3 py-2 text-[12.5px] text-destructive">
                  {viewingHistory.error}
                </div>
              )}
              <div className="flex h-[460px] flex-col">
                <TerminalView logs={viewingHistory.logs} autoScroll={false} emptyText="该次运行没有日志" />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={async () => {
                if (!viewingHistory) return;
                try {
                  const path = await bridge.selectSavePath(
                    "导出历史日志",
                    `codedeploy-history-${viewingHistory.runId.slice(0, 8)}.log`,
                  );
                  if (!path) return;
                  await bridge.writeTextFile(path, logsToText(viewingHistory.logs) + "\n");
                  toast.success("历史日志已导出");
                } catch (error) {
                  toast.error(`导出失败：${bridge.errorMessage(error)}`);
                }
              }}
            >
              <Download className="size-3.5" />
              导出日志
            </Button>
            <Button onClick={() => setViewingHistory(null)}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(viewingWorkflowHistory)}
        onOpenChange={(next) => !next && setViewingWorkflowHistory(null)}
      >
        <DialogContent className="max-w-[980px]">
          <DialogHeader>
            <DialogTitle className="truncate text-[15px]">
              {viewingWorkflowHistory
                ? `${viewingWorkflowHistory.projectName} / ${viewingWorkflowHistory.workflowName} · ${formatTime(
                    viewingWorkflowHistory.startedAt,
                  )}`
                : "工作流历史日志"}
            </DialogTitle>
            <DialogDescription className="sr-only">工作流历史运行日志</DialogDescription>
          </DialogHeader>
          {viewingWorkflowHistory && (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
                <Badge variant={statusVariant(viewingWorkflowHistory.status)}>
                  {statusLabel(viewingWorkflowHistory.status)}
                </Badge>
                <span>节点：{viewingWorkflowHistory.nodes.length} 个</span>
                <span>耗时：{formatDuration(viewingWorkflowHistory.durationMs)}</span>
                <span>日志：{viewingWorkflowHistory.logs.length} 行</span>
              </div>
              {viewingWorkflowHistory.error && (
                <div className="rounded-md border border-destructive/25 bg-destructive/5 px-3 py-2 text-[12.5px] text-destructive">
                  {viewingWorkflowHistory.error}
                </div>
              )}
              <div className="max-h-[220px] overflow-auto rounded-md border border-border/70 bg-muted/20">
                {viewingWorkflowHistory.nodes.length === 0 ? (
                  <div className="px-3 py-4 text-center text-[12.5px] text-muted-foreground">没有节点记录</div>
                ) : (
                  viewingWorkflowHistory.nodes.map((node) => (
                    <div
                      key={`${node.stageId}-${node.nodeId}`}
                      className="flex items-start gap-2 border-b border-border/50 px-3 py-1.5 text-[12.5px] last:border-b-0"
                    >
                      <StatusIcon status={node.status} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-foreground">{node.nodeName}</span>
                          <Badge variant="muted">{workflowNodeTypeLabel(node.nodeType)}</Badge>
                          {node.stageName && (
                            <span className="text-[11.5px] text-muted-foreground">{node.stageName}</span>
                          )}
                          {typeof node.durationMs === "number" && node.durationMs > 0 && (
                            <span className="text-[11.5px] text-muted-foreground">
                              {formatDuration(node.durationMs)}
                            </span>
                          )}
                        </div>
                        {(node.error || node.summary) && (
                          <div
                            className={cn(
                              "mt-0.5 break-all text-[12px]",
                              node.error ? "text-destructive" : "text-muted-foreground",
                            )}
                          >
                            {node.error || node.summary}
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
              <div className="flex h-[380px] flex-col">
                <TerminalView
                  logs={viewingWorkflowHistory.logs}
                  autoScroll={false}
                  emptyText="该次运行没有日志"
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={exportWorkflowHistoryLogs}>
              <Download className="size-3.5" />
              导出日志
            </Button>
            <Button onClick={() => setViewingWorkflowHistory(null)}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
