import { newId } from "../db";
import { profileHasNotifyHook } from "../constants/hooks";
import { useDataStore } from "../stores/dataStore";
import { isTaskRunning, useRuntimeStore } from "../stores/runtimeStore";
import type {
  BackupRecord,
  DeployTask,
  HookProfile,
  Project,
  RunHistory,
  RunMode,
  RunStatus,
  Server,
  Settings,
  TaskRuntime,
} from "../types";
import * as bridge from "./bridge";
import type { DeployRequest, DeployResult, HookPlan, HookSpec, SSHTarget } from "./bridge";
import { basename, formatDuration } from "./format";

export function computeBackupVersion(task: DeployTask): string {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(2);
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const base = Number(`${yy}${mm}${dd}00`);
  const stored = Number(task.runtime?.backupVersion || 0);
  return String(Math.max(stored + 1, base + 1));
}

export function buildSSHTarget(server: Server): SSHTarget {
  return {
    host: server.host,
    port: server.port || 22,
    username: server.username,
    authType: server.authType,
    password: server.password || "",
    privateKey: server.privateKey || "",
    passphrase: server.passphrase || "",
    rootPassword: server.rootPassword || "",
  };
}

export function buildHookPlan(profile: HookProfile): HookPlan {
  const stages: Record<string, HookSpec[]> = {};
  for (const [stage, list] of Object.entries(profile.stages || {})) {
    if (!Array.isArray(list) || list.length === 0) continue;
    stages[stage] = list.map((item) => ({
      kind: item.kind,
      builtin: item.builtin || "",
      name: item.name || item.builtin || "",
      description: item.description || "",
      command: item.command || "",
      cwd: item.cwd || "",
      target: item.target || "auto",
      timeout: Number(item.timeout) || 0,
      continueOnError: Boolean(item.continueOnError),
      allowFailure: Boolean(item.allowFailure),
    }));
  }
  return { stages };
}

export interface BuildRequestParams {
  runId: string;
  task: DeployTask;
  project: Project;
  server: Server;
  settings: Settings;
  profile?: HookProfile | null;
  skipBuild?: boolean;
  connectTest?: boolean;
}

export function buildDeployRequest(params: BuildRequestParams): DeployRequest {
  const { runId, task, project, server, settings, profile, skipBuild, connectTest } = params;
  const base: DeployRequest = {
    runId,
    taskId: task.id,
    taskName: task.name,
    projectPath: project.path,
    type: task.type,
    server: buildSSHTarget(server),
    buildCommand: task.buildCommand || "",
    buildEnv: task.env && Object.keys(task.env).length > 0 ? { ...task.env } : null,
    artifactPath: task.artifactPath || "",
    backupMode: task.backup || "none",
    backupDir: settings.backupDir || "",
    backupVersion: task.backup && task.backup !== "none" ? computeBackupVersion(task) : "",
    autoCreateDir: Boolean(task.autoCreateDir),
    skipBuild: Boolean(skipBuild),
    connectTest: Boolean(connectTest),
    zipName: "",
    deployDirs: null,
    autoExtract: false,
    stripComponents: 0,
    remotePath: "",
    restartCommand: "",
    elevateToRoot: false,
    hooks: profile ? buildHookPlan(profile) : null,
  };
  if (task.type === "frontend") {
    base.zipName = task.zipName || "dist.tar.gz";
    base.deployDirs = (task.deployDirs || []).map((d) => d.trim()).filter(Boolean);
    base.autoExtract = task.autoExtract !== false;
    base.stripComponents = Number.isFinite(Number(task.stripComponents)) ? Number(task.stripComponents) : 1;
  } else {
    base.remotePath = task.remotePath || "";
    base.restartCommand = task.restartCommand || "./restart.sh";
    base.elevateToRoot = Boolean(task.elevateToRoot);
  }
  return base;
}

export interface LaunchOptions {
  mode: RunMode;
  batchId: string;
  skipBuild?: boolean;
  connectTest?: boolean;
  runId?: string;
}

export interface LaunchResult {
  status: RunStatus;
  error?: string;
  backupVersion?: string;
  backupPath?: string;
  startedAt?: number;
  endedAt?: number;
  durationMs?: number;
}

export interface AsyncRunStart {
  runId: string;
  promise: Promise<LaunchResult>;
}

function sendNotify(title: string, body: string): void {
  bridge.notify(title, body).catch(() => {
    // 系统通知失败不影响部署流程。
  });
}

async function persistRunFinish(params: {
  result: DeployResult;
  runId: string;
  batchId: string;
  mode: RunMode;
  task: DeployTask;
  project: Project;
  server: Server;
  profile?: HookProfile | null;
  settings: Settings;
  connectTest: boolean;
}): Promise<void> {
  const { result, runId, batchId, mode, task, project, server, profile, settings, connectTest } = params;
  const runtimeStore = useRuntimeStore.getState();
  const run = runtimeStore.runs[runId];

  const status = (result.status as RunStatus) || "failed";
  const startedAt = result.startedAt || run?.startedAt || Date.now();
  const endedAt = result.endedAt || Date.now();
  const durationMs = result.durationMs || Math.max(0, endedAt - startedAt);

  if (run) {
    runtimeStore.setRunStatus(runId, status, {
      startedAt,
      endedAt,
      error: result.error,
      step: run.step || "prepare",
    });
    const latest = useRuntimeStore.getState().runs[runId];
    const lastText = latest?.logs[latest.logs.length - 1]?.text || "";
    const hasFinalLog = lastText.includes("完成") || lastText.includes("失败") || lastText.includes("已取消");
    if (!hasFinalLog) {
      const finalText =
        status === "success"
          ? `${connectTest ? "连接测试" : "部署"}完成，耗时 ${formatDuration(durationMs)}`
          : status === "canceled"
            ? "任务已取消"
            : `部署失败：${result.error || "未知错误"}`;
      runtimeStore.appendLog(runId, {
        ts: endedAt,
        level: status === "success" ? "success" : status === "canceled" ? "warn" : "error",
        step: latest?.step || "prepare",
        stream: "system",
        text: finalText,
      });
    }
  }

  // 回写任务运行态与备份版本号。
  const runtimePatch: Partial<TaskRuntime> = {
    lastRun: { status, startedAt, endedAt },
  };
  if (result.status === "success" && result.backupVersion) {
    const versionNumber = Number(result.backupVersion);
    if (Number.isFinite(versionNumber) && versionNumber > 0) {
      runtimePatch.backupVersion = versionNumber;
    }
  }
  await useDataStore.getState().updateTaskRuntime(task.id, runtimePatch);

  if (result.status === "success" && result.backupPath && result.backupVersion) {
    const record: BackupRecord = {
      id: newId(),
      taskId: task.id,
      taskName: task.name,
      projectName: project.name,
      version: result.backupVersion,
      fileName: basename(result.backupPath),
      filePath: result.backupPath,
      size: result.backupSize || 0,
      createdAt: Date.now(),
    };
    await useDataStore.getState().addBackupRecord(record);
  }

  // 写入历史记录（含日志）。
  const finalRun = useRuntimeStore.getState().runs[runId];
  let logs = finalRun?.logs ? [...finalRun.logs] : [];
  if (finalRun?.logsTruncated) {
    logs = [
      {
        ts: startedAt,
        level: "warn",
        step: "prepare",
        stream: "system",
        text: "日志超出单条上限 20000 行，已丢弃最早的部分日志",
      },
      ...logs,
    ];
  }
  const history: RunHistory = {
    runId,
    batchId,
    taskId: task.id,
    taskName: task.name,
    projectName: project.name,
    serverLabel: `${server.name}（${server.host}:${server.port || 22}）`,
    mode,
    status: status === "success" ? "success" : status === "canceled" ? "canceled" : "failed",
    startedAt,
    endedAt,
    durationMs,
    error: result.error,
    logs,
  };
  await useDataStore.getState().addRunHistory(history);

  useRuntimeStore
    .getState()
    .setLastStatus(
      `${task.name}：${status === "success" ? "成功" : status === "canceled" ? "已取消" : "失败"}${
        status === "success" ? `（${formatDuration(durationMs)}）` : result.error ? ` - ${result.error}` : ""
      }`,
    );

  // 任务级系统通知（钩子方案已包含 notify 钩子时不重复发送）。
  if (settings.notifyOnFinish && !connectTest && !profileHasNotifyHook(profile)) {
    const action = connectTest ? "连接测试" : "部署";
    const title =
      status === "success"
        ? `CodeDeploy · ${action}成功`
        : status === "canceled"
          ? `CodeDeploy · ${action}已取消`
          : `CodeDeploy · ${action}失败`;
    const body =
      status === "success"
        ? `${project.name} / ${task.name}（耗时 ${formatDuration(durationMs)}）`
        : `${project.name} / ${task.name}：${result.error || "未知错误"}`;
    sendNotify(title, body);
  }
}

/**
 * 启动单次运行（单任务 / 批量中的一个任务），阻塞到任务结束。
 */
export async function launchRun(taskId: string, opts: LaunchOptions): Promise<LaunchResult> {
  const data = useDataStore.getState();
  const runtime = useRuntimeStore.getState();
  const task = data.tasks.find((t) => t.id === taskId);
  if (!task) {
    runtime.updateBatch(opts.batchId, {});
    runtime.incrementBatchDone(opts.batchId);
    return { status: "failed", error: "任务不存在" };
  }
  if (isTaskRunning(taskId)) {
    runtime.incrementBatchDone(opts.batchId);
    return { status: "failed", error: "任务正在运行中，请等待结束后再试" };
  }
  const project = data.projects.find((p) => p.id === task.projectId);
  const server = data.servers.find((s) => s.id === task.serverId);
  if (!project) {
    runtime.incrementBatchDone(opts.batchId);
    return { status: "failed", error: "任务所属项目不存在" };
  }
  if (!server) {
    runtime.incrementBatchDone(opts.batchId);
    return { status: "failed", error: "任务所选服务器不存在" };
  }
  const profile = task.hookProfileId
    ? data.hookProfiles.find((p) => p.id === task.hookProfileId) || null
    : null;
  if (task.type === "java" && task.elevateToRoot && !server.rootPassword) {
    runtime.incrementBatchDone(opts.batchId);
    return { status: "failed", error: "任务开启了提权切换 root，但所选服务器未配置 root 密码" };
  }

  const runId = opts.runId || newId();
  runtime.createRun({
    runId,
    batchId: opts.batchId,
    taskId: task.id,
    taskName: task.name,
    projectName: project.name,
    serverLabel: `${server.name}（${server.host}:${server.port || 22}）`,
    mode: opts.mode,
    status: "pending",
    step: "prepare",
    logs: [],
  });
  const batch = runtime.batches[opts.batchId];
  if (batch) {
    runtime.updateBatch(opts.batchId, { runIds: [...(batch.runIds || []), runId] });
  }
  runtime.setRunStatus(runId, "running", { startedAt: Date.now() });
  runtime.setActiveRun(runId);
  runtime.setLastStatus(`开始${opts.connectTest ? "连接测试" : "部署"}：${task.name}`);

  const req = buildDeployRequest({
    runId,
    task,
    project,
    server,
    settings: data.settings,
    profile,
    skipBuild: opts.skipBuild,
    connectTest: opts.connectTest,
  });

  const startedAt = Date.now();
  let result: DeployResult;
  try {
    result = await bridge.runDeploy(req);
  } catch (error) {
    result = {
      runId,
      taskId: task.id,
      status: "failed",
      startedAt,
      endedAt: Date.now(),
      durationMs: Date.now() - startedAt,
      error: bridge.errorMessage(error),
    };
  }

  try {
    await persistRunFinish({
      result,
      runId,
      batchId: opts.batchId,
      mode: opts.mode,
      task,
      project,
      server,
      profile,
      settings: data.settings,
      connectTest: Boolean(opts.connectTest),
    });
  } finally {
    useRuntimeStore.getState().incrementBatchDone(opts.batchId);
  }

  return {
    status: (result.status as RunStatus) || "failed",
    error: result.error,
    backupVersion: result.backupVersion,
    backupPath: result.backupPath,
    startedAt: result.startedAt,
    endedAt: result.endedAt,
    durationMs: result.durationMs,
  };
}

/**
 * 异步启动单任务部署：立即返回 runId 与完成 Promise，供 MCP 等外部调用方使用。
 */
export function startSingleRunAsync(
  taskId: string,
  opts: { skipBuild?: boolean; connectTest?: boolean } = {},
): AsyncRunStart {
  const batchId = newId();
  const runtime = useRuntimeStore.getState();
  runtime.createBatch({
    batchId,
    mode: "single",
    total: 1,
    done: 0,
    status: "running",
    startedAt: Date.now(),
    runIds: [],
  });
  runtime.setPage("console");
  const runId = newId();
  const promise = (async () => {
    let result: LaunchResult;
    try {
      result = await launchRun(taskId, {
        mode: "single",
        batchId,
        skipBuild: opts.skipBuild,
        connectTest: opts.connectTest,
        runId,
      });
    } finally {
      const batch = useRuntimeStore.getState().batches[batchId];
      useRuntimeStore.getState().updateBatch(batchId, {
        status: batch?.canceled ? "canceled" : "finished",
        endedAt: Date.now(),
      });
    }
    return result;
  })();
  return { runId, promise };
}

export async function startSingleRun(
  taskId: string,
  opts: { skipBuild?: boolean; connectTest?: boolean } = {},
): Promise<LaunchResult> {
  return startSingleRunAsync(taskId, opts).promise;
}

export interface BatchOptions {
  mode: "serial" | "parallel";
  concurrency?: number;
  failFast?: boolean;
}

export async function startBatch(taskIds: string[], opts: BatchOptions): Promise<void> {
  if (taskIds.length === 0) return;
  const settings = useDataStore.getState().settings;
  const batchId = newId();
  const runtime = useRuntimeStore.getState();
  runtime.createBatch({
    batchId,
    mode: opts.mode,
    total: taskIds.length,
    done: 0,
    status: "running",
    startedAt: Date.now(),
    runIds: [],
  });
  runtime.setPage("console");

  if (opts.mode === "serial") {
    const failFast = opts.failFast !== undefined ? opts.failFast : settings.serialFailFast;
    for (const taskId of taskIds) {
      const batch = useRuntimeStore.getState().batches[batchId];
      if (batch?.canceled) break;
      const result = await launchRun(taskId, { mode: "serial", batchId });
      if (result.status === "failed" && failFast) break;
    }
  } else {
    const configured = opts.concurrency || settings.parallelConcurrency || 3;
    const concurrency = Math.max(1, Math.min(Math.floor(configured), taskIds.length));
    let nextIndex = 0;
    const worker = async () => {
      while (true) {
        const batch = useRuntimeStore.getState().batches[batchId];
        if (batch?.canceled) return;
        const index = nextIndex;
        nextIndex += 1;
        if (index >= taskIds.length) return;
        await launchRun(taskIds[index], { mode: "parallel", batchId });
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  }

  const batch = useRuntimeStore.getState().batches[batchId];
  useRuntimeStore.getState().updateBatch(batchId, {
    status: batch?.canceled ? "canceled" : "finished",
    endedAt: Date.now(),
  });

  // 批次汇总通知。
  const latestSettings = useDataStore.getState().settings;
  if (latestSettings.notifyOnFinish && taskIds.length > 1) {
    const runs = useRuntimeStore.getState();
    const batchRuns = (batch?.runIds || [])
      .map((id) => runs.runs[id])
      .filter(Boolean);
    const success = batchRuns.filter((r) => r.status === "success").length;
    const failed = batchRuns.filter((r) => r.status === "failed").length;
    const canceled = batchRuns.filter((r) => r.status === "canceled").length;
    const notRun = taskIds.length - success - failed - canceled;
    const parts = [`成功 ${success}`, `失败 ${failed}`];
    if (canceled > 0) parts.push(`取消 ${canceled}`);
    if (notRun > 0) parts.push(`未执行 ${notRun}`);
    sendNotify("CodeDeploy · 批量部署完成", parts.join(" / "));
  }
}

export async function cancelRun(runId: string): Promise<void> {
  await bridge.cancelDeploy(runId);
}

export async function cancelBatch(batchId: string): Promise<void> {
  const runtime = useRuntimeStore.getState();
  const batch = runtime.batches[batchId];
  if (!batch) return;
  runtime.updateBatch(batchId, { canceled: true });
  for (const runId of batch.runIds || []) {
    const run = runtime.runs[runId];
    if (run && (run.status === "pending" || run.status === "running")) {
      try {
        await bridge.cancelDeploy(runId);
      } catch {
        // 运行可能刚好已结束。
      }
    }
  }
}

export async function cancelAllRuns(): Promise<void> {
  const runtime = useRuntimeStore.getState();
  const batchIds = Object.values(runtime.batches)
    .filter((b) => b.status === "running")
    .map((b) => b.batchId);
  await Promise.all(batchIds.map((id) => cancelBatch(id)));
}
