import { useEffect, useMemo, useState } from "react";
import {
  App,
  Button,
  Empty,
  Input,
  Modal,
  Progress,
  Segmented,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import {
  CheckCircleOutlined,
  ClearOutlined,
  CloseCircleOutlined,
  ClockCircleOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EyeOutlined,
  LoadingOutlined,
  StopOutlined,
  SyncOutlined,
} from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import TerminalView from "../components/TerminalView";
import * as bridge from "../services/bridge";
import { cancelAllRuns, cancelBatch, cancelRun } from "../services/deploy";
import {
  formatDuration,
  formatTime,
  modeLabel,
  statusColor,
  statusLabel,
  stepLabel,
} from "../services/format";
import { useDataStore } from "../stores/dataStore";
import { useRuntimeStore } from "../stores/runtimeStore";
import type { LogLine, RunHistory, RunState } from "../types";

function StatusIcon({ status }: { status: string }) {
  switch (status) {
    case "success":
      return <CheckCircleOutlined className="text-[#187b53]" />;
    case "failed":
      return <CloseCircleOutlined className="text-[#e5484d]" />;
    case "canceled":
      return <StopOutlined className="text-[#d98a16]" />;
    case "running":
      return <LoadingOutlined className="text-[#187b53]" />;
    case "pending":
      return <ClockCircleOutlined className="text-[#8a9a93]" />;
    default:
      return <ClockCircleOutlined className="text-[#8a9a93]" />;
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

export default function ConsolePage() {
  const { message, modal } = App.useApp();
  const runs = useRuntimeStore((s) => s.runs);
  const runOrder = useRuntimeStore((s) => s.runOrder);
  const batches = useRuntimeStore((s) => s.batches);
  const batchOrder = useRuntimeStore((s) => s.batchOrder);
  const activeBatchId = useRuntimeStore((s) => s.activeBatchId);
  const activeRunId = useRuntimeStore((s) => s.activeRunId);
  const consoleView = useRuntimeStore((s) => s.consoleView);
  const setActiveRun = useRuntimeStore((s) => s.setActiveRun);
  const setActiveBatch = useRuntimeStore((s) => s.setActiveBatch);
  const setConsoleView = useRuntimeStore((s) => s.setConsoleView);
  const clearRuns = useRuntimeStore((s) => s.clearRuns);
  const removeRun = useRuntimeStore((s) => s.removeRun);

  const runHistory = useDataStore((s) => s.runHistory);
  const deleteRunHistory = useDataStore((s) => s.deleteRunHistory);
  const clearRunHistory = useDataStore((s) => s.clearRunHistory);

  const [tab, setTab] = useState("current");
  const [autoScroll, setAutoScroll] = useState(true);
  const [search, setSearch] = useState("");
  const [historySearch, setHistorySearch] = useState("");
  const [viewingHistory, setViewingHistory] = useState<RunHistory | null>(null);

  const orderedRuns = useMemo(
    () => runOrder.map((id) => runs[id]).filter((r): r is RunState => Boolean(r)),
    [runs, runOrder],
  );

  const activeBatch = activeBatchId ? batches[activeBatchId] : null;
  const activeRun = activeRunId ? runs[activeRunId] : null;
  const activeBatchRuns = useMemo(() => {
    if (!activeBatch) return [];
    return (activeBatch.runIds || [])
      .map((id) => runs[id])
      .filter((r): r is RunState => Boolean(r));
  }, [activeBatch, runs]);

  // 自动切到最新运行的批次
  useEffect(() => {
    if (!activeBatchId && orderedRuns.length > 0) {
      const last = orderedRuns[orderedRuns.length - 1];
      setActiveBatch(last.batchId);
      setActiveRun(last.runId);
    }
  }, [activeBatchId, orderedRuns, setActiveBatch, setActiveRun]);

  const runningCount = orderedRuns.filter((r) => r.status === "running" || r.status === "pending").length;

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
    const logs = currentLogs;
    if (logs.length === 0) {
      message.info("当前没有可导出的日志");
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
          ? logsToText(logs, (line) => mergedTaskNameMap.get(line) || "")
          : logsToText(logs);
      await bridge.writeTextFile(path, text + "\n");
      message.success("日志已导出");
    } catch (error) {
      message.error(`导出失败：${bridge.errorMessage(error)}`);
    }
  };

  const handleCopyLogs = async () => {
    if (currentLogs.length === 0) {
      message.info("当前没有可复制的日志");
      return;
    }
    const text =
      consoleView === "merged" && activeBatch
        ? logsToText(currentLogs, (line) => mergedTaskNameMap.get(line) || "")
        : logsToText(currentLogs);
    try {
      await navigator.clipboard.writeText(text);
      message.success("日志已复制到剪贴板");
    } catch {
      message.error("复制失败，请检查剪贴板权限");
    }
  };

  const handleClearCurrent = () => {
    modal.confirm({
      title: "清空当前运行记录",
      content: "将清空已结束的运行记录（运行中的任务会保留），历史记录不受影响。",
      okText: "清空",
      cancelText: "取消",
      onOk: () => {
        clearRuns();
        message.success("已清空已结束的运行记录");
      },
    });
  };

  const handleCancelAll = async () => {
    if (runningCount === 0) return;
    try {
      await cancelAllRuns();
      message.info("已发送取消指令");
    } catch (error) {
      message.error(`取消失败：${bridge.errorMessage(error)}`);
    }
  };

  const handleCancelRun = async (runId: string) => {
    try {
      await cancelRun(runId);
      message.info("已发送取消指令");
    } catch (error) {
      message.error(`取消失败：${bridge.errorMessage(error)}`);
    }
  };

  const handleDeleteHistory = (record: RunHistory) => {
    modal.confirm({
      title: "删除历史记录",
      content: `确定删除「${record.taskName}」在 ${formatTime(record.startedAt)} 的运行记录及日志吗？`,
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        await deleteRunHistory(record.runId);
        message.success("历史记录已删除");
      },
    });
  };

  const handleClearHistory = () => {
    if (runHistory.length === 0) return;
    modal.confirm({
      title: "清空历史记录",
      content: `确定清空全部 ${runHistory.length} 条部署历史记录及日志吗？删除后不可恢复。`,
      okText: "清空",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        await clearRunHistory();
        message.success("历史记录已清空");
      },
    });
  };

  const filteredHistory = useMemo(() => {
    const keyword = historySearch.trim().toLowerCase();
    const sorted = [...runHistory].sort((a, b) => b.startedAt - a.startedAt);
    if (!keyword) return sorted;
    return sorted.filter(
      (r) =>
        r.taskName.toLowerCase().includes(keyword) ||
        r.projectName.toLowerCase().includes(keyword) ||
        r.serverLabel.toLowerCase().includes(keyword),
    );
  }, [runHistory, historySearch]);

  const historyColumns: ColumnsType<RunHistory> = [
    {
      title: "任务",
      dataIndex: "taskName",
      width: 170,
      render: (value: string) => <span className="font-medium">{value}</span>,
    },
    { title: "项目", dataIndex: "projectName", width: 130 },
    { title: "服务器", dataIndex: "serverLabel", width: 190, ellipsis: true },
    {
      title: "模式",
      dataIndex: "mode",
      width: 84,
      render: (value: string) => <Tag bordered={false}>{modeLabel(value)}</Tag>,
    },
    {
      title: "状态",
      dataIndex: "status",
      width: 88,
      render: (value: string) => (
        <Tag color={statusColor(value)} bordered={false}>
          {statusLabel(value)}
        </Tag>
      ),
    },
    {
      title: "耗时",
      dataIndex: "durationMs",
      width: 90,
      render: (value: number) => formatDuration(value),
    },
    {
      title: "开始时间",
      dataIndex: "startedAt",
      width: 165,
      render: (value: number) => <span className="text-[#5c6f66]">{formatTime(value)}</span>,
    },
    {
      title: "操作",
      key: "actions",
      width: 150,
      fixed: "right",
      render: (_, record) => (
        <Space size={2}>
          <Button type="text" size="small" icon={<EyeOutlined />} onClick={() => setViewingHistory(record)}>
            查看日志
          </Button>
          <Button type="text" size="small" danger icon={<DeleteOutlined />} onClick={() => handleDeleteHistory(record)}>
            删除
          </Button>
        </Space>
      ),
    },
  ];

  const activeBatchDone = activeBatch?.done ?? 0;
  const activeBatchTotal = activeBatch?.total ?? 0;

  return (
    <div className="mx-auto flex h-full max-w-[1400px] flex-col px-6 py-5">
      <div className="mb-3 flex items-end justify-between gap-3">
        <div>
          <h1 className="m-0 text-[20px] font-bold text-[#14432f]">控制台</h1>
          <p className="mb-0 mt-1 text-[13px] text-[#6b7c74]">
            统一查看多任务部署的实时输出、上传进度与历史运行记录。
          </p>
        </div>
      </div>

      <Tabs
        activeKey={tab}
        onChange={setTab}
        className="min-h-0 flex-1"
        items={[
          {
            key: "current",
            label: `当前运行${runningCount > 0 ? `（${runningCount} 运行中）` : ""}`,
            children: (
              <div className="flex h-full min-h-[540px] flex-col gap-3">
                {/* 批次信息 */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#e3eae6] bg-white px-4 py-3">
                  {activeBatch ? (
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <Tag color={activeBatch.mode === "parallel" ? "blue" : "green"} bordered={false}>
                        {modeLabel(activeBatch.mode)}
                      </Tag>
                      <span className="text-[13px] text-[#33443c]">
                        完成 <span className="font-semibold text-[#187b53]">{activeBatchDone}</span> / {activeBatchTotal}
                      </span>
                      <div className="w-[180px]">
                        <Progress
                          percent={activeBatchTotal > 0 ? Math.round((activeBatchDone / activeBatchTotal) * 100) : 0}
                          size="small"
                          strokeColor="#187b53"
                          showInfo={false}
                        />
                      </div>
                      <Tag color={statusColor(activeBatch.status === "finished" ? "success" : activeBatch.status === "canceled" ? "canceled" : "running")} bordered={false}>
                        {activeBatch.status === "finished" ? "已完成" : activeBatch.status === "canceled" ? "已取消" : "执行中"}
                      </Tag>
                      <span className="text-[12px] text-[#8a9a93]">批次 {activeBatch.batchId.slice(0, 8)}</span>
                    </div>
                  ) : (
                    <span className="text-[13px] text-[#7b8f85]">暂无运行中的批次</span>
                  )}
                  <Space size={6}>
                    <Button
                      size="small"
                      danger
                      icon={<StopOutlined />}
                      disabled={runningCount === 0}
                      onClick={handleCancelAll}
                    >
                      取消全部
                    </Button>
                    <Button size="small" icon={<DownloadOutlined />} onClick={handleExportCurrent}>
                      导出日志
                    </Button>
                    <Button size="small" icon={<ClearOutlined />} onClick={handleClearCurrent}>
                      清空
                    </Button>
                  </Space>
                </div>

                {orderedRuns.length === 0 ? (
                  <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-[#cfdcd6] bg-white">
                    <Empty description={<Typography.Text type="secondary">还没有运行记录，去「部署任务」发起一次部署吧</Typography.Text>} />
                  </div>
                ) : (
                  <div className="flex min-h-0 flex-1 gap-3">
                    {/* 左侧运行列表 */}
                    <aside className="flex w-[290px] shrink-0 flex-col overflow-auto rounded-lg border border-[#e3eae6] bg-white p-2">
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
                              onClick={() => setActiveBatch(batchId)}
                              className={`flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-left text-[12px] ${
                                activeBatchId === batchId ? "bg-[#e7f4ee] text-[#187b53]" : "text-[#6b7c74] hover:bg-[#f4f8f6]"
                              }`}
                            >
                              <span className="font-semibold">
                                {modeLabel(batch.mode)}批次 · {batch.done}/{batch.total}
                              </span>
                              <span>{batch.status === "running" ? "执行中" : batch.status === "canceled" ? "已取消" : "已完成"}</span>
                            </button>
                            <div className="mt-1 flex flex-col gap-1">
                              {batchRuns.map((run) => {
                                const active = activeRunId === run.runId;
                                const duration =
                                  run.startedAt && run.endedAt
                                    ? run.endedAt - run.startedAt
                                    : run.startedAt
                                      ? Date.now() - run.startedAt
                                      : 0;
                                return (
                                  <div
                                    key={run.runId}
                                    onClick={() => {
                                      setActiveBatch(batchId);
                                      setActiveRun(run.runId);
                                    }}
                                    className={`cursor-pointer rounded-[6px] border px-2.5 py-2 transition-colors ${
                                      active
                                        ? "border-[#9fd3bd] bg-[#f2faf6]"
                                        : "border-transparent hover:border-[#e3eae6] hover:bg-[#f8fbf9]"
                                    }`}
                                  >
                                    <div className="flex items-center gap-2">
                                      <StatusIcon status={run.status} />
                                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[#2b3a33]" title={run.taskName}>
                                        {run.taskName}
                                      </span>
                                      <span className="shrink-0 text-[11px] text-[#8a9a93]">
                                        {run.status === "running" || run.status === "pending" ? formatDuration(duration) : formatDuration(duration)}
                                      </span>
                                    </div>
                                    <div className="mt-0.5 flex items-center justify-between gap-2 pl-5 text-[11.5px] text-[#7b8f85]">
                                      <span className="truncate">{run.projectName}</span>
                                      <span className="shrink-0">{statusLabel(run.status)}</span>
                                    </div>
                                    {run.status === "running" && (
                                      <div className="mt-1.5 pl-5">
                                        <Progress
                                          percent={run.progress ?? 0}
                                          size="small"
                                          strokeColor="#187b53"
                                          status="active"
                                          showInfo={false}
                                        />
                                        <div className="mt-0.5 text-[11px] text-[#187b53]">{stepLabel(run.step)}</div>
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

                    {/* 右侧终端输出 */}
                    <section className="flex min-w-0 flex-1 flex-col rounded-lg border border-[#e3eae6] bg-white p-3">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-[13.5px] font-semibold text-[#1f2937]">
                            {consoleView === "merged"
                              ? `合并视图 · ${activeBatch ? modeLabel(activeBatch.mode) : ""}批次`
                              : activeRun
                                ? `${activeRun.projectName} / ${activeRun.taskName}`
                                : "当前任务"}
                          </span>
                          {activeRun && consoleView === "single" && (
                            <Tag color={statusColor(activeRun.status)} bordered={false}>
                              {statusLabel(activeRun.status)}
                            </Tag>
                          )}
                          {activeRun && consoleView === "single" && (
                            <span className="text-[12px] text-[#7b8f85]">{stepLabel(activeRun.step)}</span>
                          )}
                        </div>
                        <Space size={6} wrap>
                          <Segmented
                            size="small"
                            value={consoleView}
                            onChange={(value) => setConsoleView(value as "single" | "merged")}
                            options={[
                              { label: "当前任务", value: "single" },
                              { label: "合并全部", value: "merged" },
                            ]}
                          />
                          <Tooltip title="自动滚动到最新日志">
                            <span className="flex items-center gap-1 text-[12px] text-[#5c6f66]">
                              <SyncOutlined />
                              <Switch size="small" checked={autoScroll} onChange={setAutoScroll} />
                            </span>
                          </Tooltip>
                          <Input
                            size="small"
                            allowClear
                            prefix={<span className="text-[11px] text-[#8a9a93]">搜索</span>}
                            placeholder="关键字高亮"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            className="!w-[160px]"
                          />
                          <Button size="small" icon={<CopyOutlined />} onClick={handleCopyLogs}>
                            复制
                          </Button>
                          <Button size="small" icon={<DownloadOutlined />} onClick={handleExportCurrent}>
                            导出
                          </Button>
                          {activeRun && (activeRun.status === "running" || activeRun.status === "pending") && (
                            <Button
                              size="small"
                              danger
                              icon={<StopOutlined />}
                              onClick={() => handleCancelRun(activeRun.runId)}
                            >
                              取消任务
                            </Button>
                          )}
                        </Space>
                      </div>
                      <TerminalView
                        logs={currentLogs}
                        autoScroll={autoScroll}
                        search={search}
                        showTaskName={
                          consoleView === "merged" ? (line) => mergedTaskNameMap.get(line) || "" : undefined
                        }
                        emptyText={activeRun ? "等待输出..." : "请选择左侧任务查看日志"}
                      />
                    </section>
                  </div>
                )}
              </div>
            ),
          },
          {
            key: "history",
            label: `历史记录（${runHistory.length}）`,
            children: (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#e3eae6] bg-white px-3 py-2">
                  <Input
                    allowClear
                    placeholder="按任务名 / 项目 / 服务器搜索历史"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    className="!max-w-[300px]"
                  />
                  <Space size={6}>
                    <span className="text-[12px] text-[#7b8f85]">
                      共 {runHistory.length} 条，历史日志保存在本机 IndexedDB，不参与数据导出
                    </span>
                    <Button
                      size="small"
                      danger
                      icon={<DeleteOutlined />}
                      disabled={runHistory.length === 0}
                      onClick={handleClearHistory}
                    >
                      清空历史
                    </Button>
                  </Space>
                </div>
                <div className="overflow-hidden rounded-lg border border-[#e3eae6] bg-white">
                  <Table<RunHistory>
                    rowKey="runId"
                    columns={historyColumns}
                    dataSource={filteredHistory}
                    pagination={{ pageSize: 12, showSizeChanger: false, hideOnSinglePage: true }}
                    scroll={{ x: 1080 }}
                    locale={{ emptyText: <Empty description="暂无历史记录" /> }}
                  />
                </div>
              </div>
            ),
          },
        ]}
      />

      <Modal
        open={Boolean(viewingHistory)}
        title={
          viewingHistory
            ? `${viewingHistory.projectName} / ${viewingHistory.taskName} · ${formatTime(viewingHistory.startedAt)}`
            : "历史日志"
        }
        width={900}
        onCancel={() => setViewingHistory(null)}
        footer={
          <Space>
            <Button
              icon={<DownloadOutlined />}
              onClick={async () => {
                if (!viewingHistory) return;
                try {
                  const path = await bridge.selectSavePath(
                    "导出历史日志",
                    `codedeploy-history-${viewingHistory.runId.slice(0, 8)}.log`,
                  );
                  if (!path) return;
                  await bridge.writeTextFile(path, logsToText(viewingHistory.logs) + "\n");
                  message.success("历史日志已导出");
                } catch (error) {
                  message.error(`导出失败：${bridge.errorMessage(error)}`);
                }
              }}
            >
              导出日志
            </Button>
            <Button type="primary" onClick={() => setViewingHistory(null)}>
              关闭
            </Button>
          </Space>
        }
      >
        {viewingHistory && (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-[#5c6f66]">
              <Tag color={statusColor(viewingHistory.status)} bordered={false}>
                {statusLabel(viewingHistory.status)}
              </Tag>
              <span>模式：{modeLabel(viewingHistory.mode)}</span>
              <span>服务器：{viewingHistory.serverLabel}</span>
              <span>耗时：{formatDuration(viewingHistory.durationMs)}</span>
              <span>日志：{viewingHistory.logs.length} 行</span>
            </div>
            {viewingHistory.error && (
              <div className="rounded-[6px] border border-[#f5c2c2] bg-[#fff3f3] px-3 py-2 text-[12.5px] text-[#b42318]">
                {viewingHistory.error}
              </div>
            )}
            <div className="flex h-[460px] flex-col">
              <TerminalView logs={viewingHistory.logs} autoScroll={false} emptyText="该次运行没有日志" />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
