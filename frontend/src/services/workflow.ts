import { newId } from "../db";
import { enabledWorkflowStages, validateWorkflow, workflowNodeTypeLabel } from "../constants/workflow";
import { useDataStore } from "../stores/dataStore";
import {
  getRunningWorkflowRunIds,
  isWorkflowRunning,
  useRuntimeStore,
} from "../stores/runtimeStore";
import type {
  Project,
  Server,
  Settings,
  Workflow,
  WorkflowNodeState,
  WorkflowNodeStatus,
  WorkflowNodeType,
  WorkflowRunHistory,
  WorkflowRunState,
  WorkflowRuntime,
  WorkflowTargetResult,
} from "../types";
import * as bridge from "./bridge";
import type { WorkflowRequest, WorkflowResult } from "./bridge";
import { buildSSHTarget } from "./deploy";
import { basename, formatDuration } from "./format";

const TEMPLATE_RE = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;

/** 渲染模板变量，如 {{project.path}}、{{server.host}}；未知变量保留原样。 */
export function renderTemplate(text: string | undefined | null, vars: Record<string, string>): string {
  const source = text ?? "";
  return source.replace(TEMPLATE_RE, (match, key: string) => (key in vars ? vars[key] : match));
}

export function computeWorkflowBackupVersion(workflow: Workflow): string {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(2);
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const base = Number(`${yy}${mm}${dd}00`);
  const stored = Number(workflow.runtime?.backupVersion || 0);
  return String(Math.max(stored + 1, base + 1));
}

interface BuildWorkflowRequestParams {
  workflow: Workflow;
  project: Project;
  servers: Server[];
  settings: Settings;
  runId: string;
  backupVersion: string;
}

export function buildWorkflowRequest(params: BuildWorkflowRequestParams): WorkflowRequest {
  const { workflow, project, servers, settings, runId, backupVersion } = params;
  const vars: Record<string, string> = {
    "project.name": project.name,
    "project.path": project.path,
    "workflow.name": workflow.name,
    "workflow.id": workflow.id,
    "workflow.backupVersion": backupVersion,
    "run.id": runId,
  };
  const serverById = new Map(servers.map((s) => [s.id, s]));
  const usedServerIds = new Set<string>();

  const stages = enabledWorkflowStages(workflow).map((stage) => ({
    id: stage.id,
    name: stage.name,
    nodes: stage.nodes.map((node) => {
      const common = {
        id: node.id,
        type: node.type,
        name: node.name || workflowNodeTypeLabel(node.type),
        enabled: true,
      };
      if (node.type === "build") {
        return {
          ...common,
          command: renderTemplate(node.command, vars),
          cwd: renderTemplate(node.cwd, vars),
          env: node.env || undefined,
        };
      }
      if (node.type === "deploy") {
        const targets = node.servers.map((target) => {
          usedServerIds.add(target.serverId);
          const server = serverById.get(target.serverId);
          const serverVars: Record<string, string> = server
            ? {
                ...vars,
                "server.name": server.name,
                "server.host": server.host,
                "server.port": String(server.port || 22),
                "server.username": server.username,
              }
            : vars;
          return {
            serverId: target.serverId,
            remotePath: renderTemplate(target.remotePath, serverVars),
          };
        });
        const healthCheck =
          node.healthCheck && node.healthCheck.command.trim()
            ? {
                command: renderTemplate(node.healthCheck.command, vars),
                timeout: node.healthCheck.timeoutMs || 0,
                attempts: node.healthCheck.attempts || 0,
                interval: node.healthCheck.intervalMs || 0,
              }
            : undefined;
        return {
          ...common,
          artifactType: node.artifactType,
          artifactPath: renderTemplate(node.artifactPath, vars),
          servers: targets,
          autoCreateDir: node.autoCreateDir,
          backupMode: node.backup,
          skipRestart: node.skipRestart,
          restartCommand: renderTemplate(node.restartCommand, vars) || "./restart.sh",
          elevateToRoot: node.elevateToRoot,
          restartStrategy: node.restartStrategy,
          healthCheck,
          autoRollback: Boolean(node.autoRollback),
          zipName: node.zipName ? renderTemplate(node.zipName, vars) : "",
          autoExtract: node.autoExtract !== false,
          stripComponents: node.stripComponents ?? 0,
        };
      }
      if (node.type === "command") {
        for (const id of node.servers) usedServerIds.add(id);
        return {
          ...common,
          command: renderTemplate(node.command, vars),
          cwd: renderTemplate(node.cwd, vars),
          target: node.target,
          servers: node.servers.map((id) => ({ serverId: id, remotePath: "" })),
          timeoutMs: node.timeoutMs || 0,
          runOn: node.runOn || "success",
        };
      }
      return {
        ...common,
        title: renderTemplate(node.title, vars),
        message: renderTemplate(node.message, vars),
        runOn: node.runOn || "success",
      };
    }),
  }));

  const usedServers = Array.from(usedServerIds)
    .map((id) => serverById.get(id))
    .filter((s): s is Server => Boolean(s));

  return {
    runId,
    workflowId: workflow.id,
    workflowName: workflow.name,
    projectPath: project.path,
    failFast: workflow.failFast,
    concurrency: workflow.concurrency || 3,
    servers: usedServers.map((server) => ({ id: server.id, target: buildSSHTarget(server) })),
    backupDir: settings.backupDir || "",
    backupVersion,
    stages,
  };
}

export interface AsyncWorkflowStart {
  runId: string;
  promise: Promise<WorkflowResult>;
}

/**
 * 异步启动工作流：校验与运行态创建同步完成，立即返回 runId 与完成 Promise。
 */
export function startWorkflowRunAsync(workflowId: string): AsyncWorkflowStart {
  const state = useDataStore.getState();
  const workflow = state.workflows.find((w) => w.id === workflowId);
  if (!workflow) throw new Error("工作流不存在");
  const project = state.projects.find((p) => p.id === workflow.projectId) || null;
  const issues = validateWorkflow(workflow, project, state.servers);
  if (issues.length > 0) throw new Error(issues.map((i) => i.message).join("；"));
  if (!project) throw new Error("工作流所属项目不存在");
  if (isWorkflowRunning(workflowId)) throw new Error("该工作流正在运行中，请等待结束或先取消");

  const runId = `wf-${newId()}`;
  const runStages = enabledWorkflowStages(workflow);
  const nodeStates: Record<string, WorkflowNodeState> = {};
  for (const stage of runStages) {
    for (const node of stage.nodes) {
      nodeStates[node.id] = {
        nodeId: node.id,
        stageId: stage.id,
        stageName: stage.name,
        nodeName: node.name || workflowNodeTypeLabel(node.type),
        nodeType: node.type,
        status: "pending",
      };
    }
  }
  const startedAt = Date.now();
  const run: WorkflowRunState = {
    runId,
    workflowId: workflow.id,
    workflowName: workflow.name,
    projectId: project.id,
    projectName: project.name,
    status: "pending",
    stages: runStages,
    nodeStates,
    logs: [],
    startedAt,
  };
  useRuntimeStore.getState().createWorkflowRun(run);
  useRuntimeStore.getState().setPage("console");
  useRuntimeStore.getState().setLastStatus(`${workflow.name} · 运行中`);

  const needsBackup = runStages.some((stage) =>
    stage.nodes.some((node) => node.type === "deploy" && node.backup !== "none"),
  );
  const backupVersion = needsBackup ? computeWorkflowBackupVersion(workflow) : "";
  const req = buildWorkflowRequest({
    workflow,
    project,
    servers: state.servers,
    settings: state.settings,
    runId,
    backupVersion,
  });

  const promise = (async () => {
    let result: WorkflowResult;
    try {
      result = await bridge.runWorkflow(req);
    } catch (error) {
      const message = bridge.errorMessage(error);
      result = {
        runId,
        workflowId: workflow.id,
        status: "failed",
        startedAt,
        endedAt: Date.now(),
        durationMs: Date.now() - startedAt,
        error: message,
        nodes: [],
      } as WorkflowResult;
    }
    await persistWorkflowFinish(workflow, project, result, runId);
    return result;
  })();
  return { runId, promise };
}

export async function startWorkflowRun(workflowId: string): Promise<void> {
  await startWorkflowRunAsync(workflowId).promise;
}

async function persistWorkflowFinish(
  workflow: Workflow,
  project: Project,
  result: WorkflowResult,
  runId: string,
): Promise<void> {
  const rt = useRuntimeStore.getState();
  const run = rt.workflowRuns[runId];
  const finalStatus: "success" | "failed" | "canceled" =
    result.status === "success" || result.status === "canceled" ? result.status : "failed";
  const endedAt = result.endedAt || Date.now();
  const startedAt = result.startedAt || run?.startedAt || endedAt;

  const finalizedNodes: Record<string, WorkflowNodeState> = { ...(run?.nodeStates || {}) };
  for (const node of result.nodes || []) {
    const prev = finalizedNodes[node.nodeId];
    finalizedNodes[node.nodeId] = {
      nodeId: node.nodeId,
      stageId: node.stageId,
      stageName: node.stageName ?? prev?.stageName,
      nodeName: node.nodeName || prev?.nodeName || node.nodeId,
      nodeType: (node.nodeType as WorkflowNodeType) || prev?.nodeType || "build",
      status: (node.status as WorkflowNodeStatus) || prev?.status || "pending",
      summary: node.summary ?? prev?.summary,
      error: node.error ?? prev?.error,
      startedAt: node.startedAt ?? prev?.startedAt,
      endedAt: node.endedAt ?? prev?.endedAt,
      durationMs: node.durationMs ?? prev?.durationMs,
      targets: (node.targets as WorkflowTargetResult[] | null) ?? prev?.targets ?? undefined,
    };
  }
  if (!result.nodes || result.nodes.length === 0) {
    for (const [id, nodeState] of Object.entries(finalizedNodes)) {
      if (nodeState.status === "pending" || nodeState.status === "running") {
        finalizedNodes[id] = {
          ...nodeState,
          status: "failed",
          error: result.error || "执行失败",
          endedAt,
        };
      }
    }
  }
  useRuntimeStore.getState().setWorkflowRunPatch(runId, {
    status: finalStatus,
    startedAt,
    endedAt,
    error: result.error,
    nodeStates: finalizedNodes,
  });

  const runtimePatch: Partial<WorkflowRuntime> = {
    lastRun: { status: finalStatus, startedAt, endedAt },
  };
  if (finalStatus === "success" && result.backupVersion) {
    const parsed = Number(result.backupVersion);
    if (Number.isFinite(parsed)) runtimePatch.backupVersion = parsed;
  }
  try {
    await useDataStore.getState().updateWorkflowRuntime(workflow.id, runtimePatch);
  } catch {
    // 忽略运行态回写失败
  }

  for (const node of result.nodes || []) {
    if (node.backupPath && node.backupVersion) {
      try {
        await useDataStore.getState().addBackupRecord({
          id: newId(),
          taskId: workflow.id,
          taskName: `${workflow.name} / ${node.nodeName}`,
          projectName: project.name,
          version: String(node.backupVersion),
          fileName: basename(node.backupPath),
          filePath: node.backupPath,
          size: node.backupSize || 0,
          createdAt: endedAt,
        });
      } catch {
        // 忽略备份记录写入失败
      }
    }
  }

  const latest = useRuntimeStore.getState().workflowRuns[runId];
  const historyLogs = latest ? [...latest.logs] : [];
  if (latest?.logsTruncated) {
    historyLogs.unshift({
      ts: startedAt,
      level: "warn",
      step: "系统",
      stream: "system",
      text: "日志行数超过上限，最早的日志已被截断",
    });
  }
  const history: WorkflowRunHistory = {
    runId,
    workflowId: workflow.id,
    workflowName: workflow.name,
    projectId: project.id,
    projectName: project.name,
    status: finalStatus,
    startedAt,
    endedAt,
    durationMs: Math.max(0, endedAt - startedAt),
    error: result.error,
    nodes: Object.values(finalizedNodes),
    logs: historyLogs,
  };
  try {
    await useDataStore.getState().addWorkflowRunHistory(history);
  } catch {
    // 忽略历史记录写入失败
  }

  const statusText =
    finalStatus === "success" ? "执行成功" : finalStatus === "canceled" ? "已取消" : "执行失败";
  useRuntimeStore.getState().setLastStatus(`${workflow.name} · ${statusText}`);
  const settings = useDataStore.getState().settings;
  if (settings.notifyOnFinish) {
    try {
      await bridge.notify(
        `CodeDeploy · ${workflow.name} ${statusText}`,
        `${project.name} / ${workflow.name}（耗时 ${formatDuration(history.durationMs)}）${
          finalStatus === "success" ? "" : `\n${result.error || ""}`
        }`,
      );
    } catch {
      // 忽略系统通知失败
    }
  }
}

export async function cancelWorkflowRun(runId: string): Promise<void> {
  try {
    await bridge.cancelWorkflow(runId);
  } catch {
    // 运行可能刚刚结束
  }
}

export async function cancelAllWorkflowRuns(): Promise<void> {
  for (const runId of getRunningWorkflowRunIds()) {
    await cancelWorkflowRun(runId);
  }
}
