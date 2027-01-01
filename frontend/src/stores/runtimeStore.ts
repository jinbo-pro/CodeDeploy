import { create } from "zustand";
import type {
  AppPage,
  BatchState,
  DeployEventLog,
  DeployEventProgress,
  DeployEventStatus,
  LogLine,
  RunState,
  RunStatus,
  WorkflowEventLog,
  WorkflowEventNode,
  WorkflowEventProgress,
  WorkflowEventStatus,
  WorkflowNodeState,
  WorkflowNodeType,
  WorkflowRunState,
} from "../types";

export const MAX_LOGS_PER_RUN = 20000;

interface RuntimeState {
  page: AppPage;
  runs: Record<string, RunState>;
  runOrder: string[];
  batches: Record<string, BatchState>;
  batchOrder: string[];
  activeBatchId: string | null;
  activeRunId: string | null;
  workflowRuns: Record<string, WorkflowRunState>;
  workflowRunOrder: string[];
  activeWorkflowRunId: string | null;
  consoleView: "single" | "merged";
  lastStatusText: string;

  setPage: (page: AppPage) => void;
  setActiveBatch: (batchId: string | null) => void;
  setActiveRun: (runId: string | null) => void;
  setActiveWorkflowRun: (runId: string | null) => void;
  setConsoleView: (view: "single" | "merged") => void;
  setLastStatus: (text: string) => void;

  createRun: (run: RunState) => void;
  createBatch: (batch: BatchState) => void;
  updateBatch: (batchId: string, patch: Partial<BatchState>) => void;
  incrementBatchDone: (batchId: string) => void;

  handleLog: (ev: DeployEventLog) => void;
  handleStatus: (ev: DeployEventStatus) => void;
  handleProgress: (ev: DeployEventProgress) => void;

  createWorkflowRun: (run: WorkflowRunState) => void;
  handleWorkflowLog: (ev: WorkflowEventLog) => void;
  handleWorkflowNode: (ev: WorkflowEventNode) => void;
  handleWorkflowStatus: (ev: WorkflowEventStatus) => void;
  handleWorkflowProgress: (ev: WorkflowEventProgress) => void;
  setWorkflowRunPatch: (runId: string, patch: Partial<WorkflowRunState>) => void;
  removeWorkflowRun: (runId: string) => void;

  appendLog: (runId: string, line: LogLine) => void;
  setRunStatus: (runId: string, status: RunStatus, patch?: Partial<RunState>) => void;
  setRunProgress: (runId: string, progress: number) => void;
  clearRuns: () => void;
  removeRun: (runId: string) => void;
}

const LEVEL_SET = new Set(["info", "warn", "error", "success", "step"]);

function normalizeLevel(level: string): LogLine["level"] {
  return (LEVEL_SET.has(level) ? level : "info") as LogLine["level"];
}

export const useRuntimeStore = create<RuntimeState>((set, get) => ({
  page: "deploy",
  runs: {},
  runOrder: [],
  batches: {},
  batchOrder: [],
  activeBatchId: null,
  activeRunId: null,
  workflowRuns: {},
  workflowRunOrder: [],
  activeWorkflowRunId: null,
  consoleView: "single",
  lastStatusText: "就绪",

  setPage: (page) => set({ page }),
  setActiveBatch: (batchId) => set({ activeBatchId: batchId }),
  setActiveRun: (runId) => set({ activeRunId: runId }),
  setActiveWorkflowRun: (runId) => set({ activeWorkflowRunId: runId }),
  setConsoleView: (consoleView) => set({ consoleView }),
  setLastStatus: (lastStatusText) => set({ lastStatusText }),

  createRun: (run) =>
    set((state) => ({
      runs: { ...state.runs, [run.runId]: run },
      runOrder: state.runOrder.includes(run.runId) ? state.runOrder : [...state.runOrder, run.runId],
      activeRunId: state.activeRunId ?? run.runId,
    })),

  createBatch: (batch) =>
    set((state) => ({
      batches: { ...state.batches, [batch.batchId]: batch },
      batchOrder: state.batchOrder.includes(batch.batchId) ? state.batchOrder : [batch.batchId, ...state.batchOrder],
      activeBatchId: batch.batchId,
    })),

  updateBatch: (batchId, patch) =>
    set((state) => {
      const batch = state.batches[batchId];
      if (!batch) return state;
      return { batches: { ...state.batches, [batchId]: { ...batch, ...patch } } };
    }),

  incrementBatchDone: (batchId) =>
    set((state) => {
      const batch = state.batches[batchId];
      if (!batch) return state;
      return { batches: { ...state.batches, [batchId]: { ...batch, done: Math.min(batch.done + 1, batch.total) } } };
    }),

  handleLog: (ev) => {
    if (!ev?.runId) return;
    const state = get();
    if (!state.runs[ev.runId]) return;
    state.appendLog(ev.runId, {
      ts: ev.ts || Date.now(),
      level: normalizeLevel(ev.level),
      step: ev.step || "",
      stream: ev.stream === "stderr" || ev.stream === "stdout" ? ev.stream : "system",
      text: ev.text ?? "",
    });
  },

  handleStatus: (ev) => {
    if (!ev?.runId) return;
    const state = get();
    if (!state.runs[ev.runId]) return;
    if (ev.status === "running") {
      state.setRunStatus(ev.runId, "running", {
        step: ev.step || state.runs[ev.runId].step,
        startedAt: state.runs[ev.runId].startedAt || ev.startedAt,
      });
      return;
    }
    state.setRunStatus(ev.runId, ev.status, {
      step: ev.step || state.runs[ev.runId].step,
      startedAt: ev.startedAt || state.runs[ev.runId].startedAt,
      endedAt: ev.endedAt,
      error: ev.error,
    });
  },

  handleProgress: (ev) => {
    if (!ev?.runId) return;
    const state = get();
    if (!state.runs[ev.runId]) return;
    if (ev.percent !== state.runs[ev.runId].progress) {
      state.setRunProgress(ev.runId, ev.percent);
    }
  },

  createWorkflowRun: (run) =>
    set((state) => ({
      workflowRuns: { ...state.workflowRuns, [run.runId]: run },
      workflowRunOrder: state.workflowRunOrder.includes(run.runId)
        ? state.workflowRunOrder
        : [run.runId, ...state.workflowRunOrder],
      activeWorkflowRunId: run.runId,
      activeBatchId: null,
      activeRunId: null,
    })),

  handleWorkflowLog: (ev) => {
    if (!ev?.runId) return;
    const state = get();
    const run = state.workflowRuns[ev.runId];
    if (!run) return;
    let logs = run.logs;
    let truncated = run.logsTruncated;
    if (logs.length >= MAX_LOGS_PER_RUN) {
      logs = logs.slice(logs.length - MAX_LOGS_PER_RUN + 1);
      truncated = true;
    }
    const line: LogLine = {
      ts: ev.ts || Date.now(),
      level: normalizeLevel(ev.level),
      step: ev.nodeName || "系统",
      stream: ev.stream === "stderr" || ev.stream === "stdout" ? ev.stream : "system",
      text: ev.text ?? "",
      nodeId: ev.nodeId,
      nodeName: ev.nodeName,
    };
    set({
      workflowRuns: {
        ...state.workflowRuns,
        [ev.runId]: { ...run, logs: [...logs, line], logsTruncated: truncated },
      },
    });
  },

  handleWorkflowNode: (ev) => {
    if (!ev?.runId) return;
    const state = get();
    const run = state.workflowRuns[ev.runId];
    if (!run) return;
    const prev = run.nodeStates[ev.nodeId];
    const next: WorkflowNodeState = {
      nodeId: ev.nodeId,
      stageId: ev.stageId,
      stageName: ev.stageName ?? prev?.stageName,
      nodeName: ev.nodeName || prev?.nodeName || ev.nodeId,
      nodeType: (ev.nodeType as WorkflowNodeType) || prev?.nodeType || "build",
      status: ev.status,
      summary: ev.summary ?? prev?.summary,
      error: ev.error ?? prev?.error,
      startedAt: ev.startedAt ?? prev?.startedAt,
      endedAt: ev.endedAt ?? (ev.status === "running" ? undefined : prev?.endedAt),
      durationMs: ev.durationMs ?? prev?.durationMs,
      progress: ev.status === "running" ? prev?.progress : undefined,
      targets: prev?.targets,
    };
    set({
      workflowRuns: {
        ...state.workflowRuns,
        [ev.runId]: {
          ...run,
          startedAt: run.startedAt || (ev.startedAt && ev.status !== "running" ? ev.startedAt : run.startedAt),
          nodeStates: { ...run.nodeStates, [ev.nodeId]: next },
        },
      },
    });
  },

  handleWorkflowStatus: (ev) => {
    if (!ev?.runId) return;
    const state = get();
    const run = state.workflowRuns[ev.runId];
    if (!run) return;
    const patch: Partial<WorkflowRunState> = {
      status: ev.status === "running" ? "running" : ev.status,
      startedAt: run.startedAt || ev.startedAt,
      error: ev.error,
    };
    if (ev.status !== "running") {
      patch.endedAt = ev.endedAt || Date.now();
    }
    set({ workflowRuns: { ...state.workflowRuns, [ev.runId]: { ...run, ...patch } } });
  },

  handleWorkflowProgress: (ev) => {
    if (!ev?.runId) return;
    const state = get();
    const run = state.workflowRuns[ev.runId];
    if (!run) return;
    const prev = run.nodeStates[ev.nodeId];
    if (!prev) return;
    const progress = Math.max(prev.progress ?? 0, ev.percent ?? 0);
    set({
      workflowRuns: {
        ...state.workflowRuns,
        [ev.runId]: {
          ...run,
          nodeStates: { ...run.nodeStates, [ev.nodeId]: { ...prev, progress } },
        },
      },
    });
  },

  setWorkflowRunPatch: (runId, patch) =>
    set((state) => {
      const run = state.workflowRuns[runId];
      if (!run) return state;
      return { workflowRuns: { ...state.workflowRuns, [runId]: { ...run, ...patch } } };
    }),

  removeWorkflowRun: (runId) =>
    set((state) => {
      if (!state.workflowRuns[runId]) return state;
      const workflowRuns = { ...state.workflowRuns };
      delete workflowRuns[runId];
      const workflowRunOrder = state.workflowRunOrder.filter((id) => id !== runId);
      return {
        workflowRuns,
        workflowRunOrder,
        activeWorkflowRunId:
          state.activeWorkflowRunId === runId ? (workflowRunOrder[0] ?? null) : state.activeWorkflowRunId,
      };
    }),

  appendLog: (runId, line) =>
    set((state) => {
      const run = state.runs[runId];
      if (!run) return state;
      let logs = run.logs;
      let truncated = run.logsTruncated;
      if (logs.length >= MAX_LOGS_PER_RUN) {
        // 超出行数上限时丢弃最早的行，避免内存持续增长。
        logs = logs.slice(logs.length - MAX_LOGS_PER_RUN + 1);
        truncated = true;
      }
      logs = [...logs, line];
      return {
        runs: {
          ...state.runs,
          [runId]: { ...run, logs, logsTruncated: truncated },
        },
      };
    }),

  setRunStatus: (runId, status, patch) =>
    set((state) => {
      const run = state.runs[runId];
      if (!run) return state;
      return { runs: { ...state.runs, [runId]: { ...run, ...patch, status } } };
    }),

  setRunProgress: (runId, progress) =>
    set((state) => {
      const run = state.runs[runId];
      if (!run) return state;
      return { runs: { ...state.runs, [runId]: { ...run, progress } } };
    }),

  clearRuns: () =>
    set((state) => {
      // 只清理已结束的运行，保留正在运行的任务。
      const kept: Record<string, RunState> = {};
      const order: string[] = [];
      for (const id of state.runOrder) {
        const run = state.runs[id];
        if (run && (run.status === "pending" || run.status === "running")) {
          kept[id] = run;
          order.push(id);
        }
      }
      const batches: Record<string, BatchState> = {};
      for (const [id, batch] of Object.entries(state.batches)) {
        if (batch.status === "running") batches[id] = batch;
      }
      const wfKept: Record<string, WorkflowRunState> = {};
      const wfOrder: string[] = [];
      for (const id of state.workflowRunOrder) {
        const run = state.workflowRuns[id];
        if (run && (run.status === "pending" || run.status === "running")) {
          wfKept[id] = run;
          wfOrder.push(id);
        }
      }
      const activeWorkflowRunId =
        state.activeWorkflowRunId && wfKept[state.activeWorkflowRunId]
          ? state.activeWorkflowRunId
          : (wfOrder[0] ?? null);
      const hasActiveWorkflow = activeWorkflowRunId !== null;
      return {
        runs: kept,
        runOrder: order,
        batches,
        batchOrder: state.batchOrder.filter((id) => batches[id]),
        workflowRuns: wfKept,
        workflowRunOrder: wfOrder,
        activeWorkflowRunId,
        activeRunId: order[0] ?? null,
        activeBatchId: !hasActiveWorkflow && order.length > 0 ? kept[order[0]].batchId : null,
      };
    }),

  removeRun: (runId) =>
    set((state) => {
      if (!state.runs[runId]) return state;
      const runs = { ...state.runs };
      delete runs[runId];
      const runOrder = state.runOrder.filter((id) => id !== runId);
      return {
        runs,
        runOrder,
        activeRunId: state.activeRunId === runId ? (runOrder[0] ?? null) : state.activeRunId,
      };
    }),
}));

export function isTaskRunning(taskId: string): boolean {
  const { runs, runOrder } = useRuntimeStore.getState();
  return runOrder.some((id) => {
    const run = runs[id];
    return run && run.taskId === taskId && (run.status === "pending" || run.status === "running");
  });
}

export function getRunningRunId(taskId: string): string | null {
  const { runs, runOrder } = useRuntimeStore.getState();
  for (const id of runOrder) {
    const run = runs[id];
    if (run && run.taskId === taskId && (run.status === "pending" || run.status === "running")) return id;
  }
  return null;
}

export function isWorkflowRunning(workflowId: string): boolean {
  return getRunningWorkflowRunId(workflowId) !== null;
}

export function getRunningWorkflowRunId(workflowId: string): string | null {
  const { workflowRuns, workflowRunOrder } = useRuntimeStore.getState();
  for (const id of workflowRunOrder) {
    const run = workflowRuns[id];
    if (run && run.workflowId === workflowId && (run.status === "pending" || run.status === "running")) return id;
  }
  return null;
}

export function getRunningWorkflowRunIds(): string[] {
  const { workflowRuns, workflowRunOrder } = useRuntimeStore.getState();
  return workflowRunOrder.filter((id) => {
    const run = workflowRuns[id];
    return run && (run.status === "pending" || run.status === "running");
  });
}
