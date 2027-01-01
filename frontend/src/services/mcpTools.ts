import { toast } from "sonner";
import { validateWorkflow } from "../constants/workflow";
import { newId } from "../db";
import { useDataStore } from "../stores/dataStore";
import { isTaskRunning, isWorkflowRunning, useRuntimeStore } from "../stores/runtimeStore";
import type {
  BackupMode,
  DeployTask,
  LogLine,
  Project,
  RestartStrategy,
  Server,
  ServerAuthType,
  TaskType,
  Workflow,
  WorkflowDeployTarget,
  WorkflowHealthCheck,
  WorkflowNode,
  WorkflowNodeState,
  WorkflowRunCondition,
  WorkflowStage,
} from "../types";
import * as bridge from "./bridge";
import type { WorkflowResult } from "./bridge";
import { startSingleRunAsync } from "./deploy";
import type { LaunchResult } from "./deploy";
import { startWorkflowRunAsync } from "./workflow";

type Args = Record<string, unknown>;

export class McpToolError extends Error {
  code: string;
  details?: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = "McpToolError";
    this.code = code;
    this.details = details;
  }
}

function fail(code: string, message: string, details?: unknown): never {
  throw new McpToolError(code, message, details);
}

function hasArg(args: Args, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(args, key) && args[key] !== undefined;
}

function stringArg(args: Args, key: string): string | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") fail("VALIDATION_ERROR", `参数 ${key} 必须为字符串`);
  return value;
}

function optionalTrimmed(args: Args, key: string): string | undefined {
  const value = stringArg(args, key);
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function requireTrimmed(args: Args, key: string, label: string): string {
  const value = stringArg(args, key);
  const trimmed = (value ?? "").trim();
  if (!trimmed) fail("VALIDATION_ERROR", `${label}不能为空`);
  return trimmed;
}

function numberArg(args: Args, key: string): number | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) fail("VALIDATION_ERROR", `参数 ${key} 必须为数字`);
  return num;
}

function booleanArg(args: Args, key: string): boolean | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") fail("VALIDATION_ERROR", `参数 ${key} 必须为布尔值`);
  return value;
}

function booleanOr(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") fail("VALIDATION_ERROR", "布尔参数格式不正确");
  return value;
}

function numberOr(value: unknown, fallback: number): number {
  if (value === undefined || value === null) return fallback;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) fail("VALIDATION_ERROR", "数字参数格式不正确");
  return num;
}

function parsePort(value: unknown, fallback: number): number {
  if (value === undefined || value === null) return fallback;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(num) || num < 1 || num > 65535) fail("VALIDATION_ERROR", "端口范围为 1-65535");
  return num;
}

function parseStringArray(value: unknown, label: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail("VALIDATION_ERROR", `${label} 必须为字符串数组`);
  return value
    .map((item) => {
      if (typeof item !== "string") fail("VALIDATION_ERROR", `${label} 必须为字符串数组`);
      return item.trim();
    })
    .filter(Boolean);
}

function parseEnv(value: unknown): Record<string, string> | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) fail("VALIDATION_ERROR", "env 必须为键值对象");
  const out: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(value as Record<string, unknown>)) {
    const key = rawKey.trim();
    if (!key) continue;
    if (typeof rawValue === "string") out[key] = rawValue;
    else if (typeof rawValue === "number" || typeof rawValue === "boolean") out[key] = String(rawValue);
    else if (rawValue !== null && rawValue !== undefined) fail("VALIDATION_ERROR", `环境变量 ${key} 的值必须为字符串`);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function requireConfirm(args: Args): void {
  if (args.confirm !== true) fail("VALIDATION_ERROR", "该操作具有破坏性，请显式传入 confirm: true");
}

function parseAuthType(value: unknown, fallback?: ServerAuthType): ServerAuthType {
  if (value === undefined || value === null) return fallback ?? "password";
  if (value === "password" || value === "privateKey") return value;
  fail("VALIDATION_ERROR", "authType 必须为 password 或 privateKey");
}

function parseBackup(value: unknown, fallback: BackupMode = "none"): BackupMode {
  if (value === undefined || value === null) return fallback;
  if (value === "none" || value === "local" || value === "remote") return value;
  fail("VALIDATION_ERROR", "backup 必须为 none / local / remote");
}

function publicServer(server: Server) {
  return {
    id: server.id,
    name: server.name,
    host: server.host,
    port: server.port || 22,
    username: server.username,
    authType: server.authType,
    hasPassword: Boolean(server.password),
    hasPrivateKey: Boolean(server.privateKey),
    hasRootPassword: Boolean(server.rootPassword),
    createdAt: server.createdAt,
    updatedAt: server.updatedAt,
  };
}

// ---------------------------------------------------------------- 服务器

async function createServer(args: Args) {
  const now = Date.now();
  const name = requireTrimmed(args, "name", "服务器名称");
  const host = requireTrimmed(args, "host", "主机地址");
  const username = requireTrimmed(args, "username", "SSH 用户名");
  const port = parsePort(args.port, 22);
  const authType = parseAuthType(args.authType);
  const password = stringArg(args, "password") ?? "";
  let privateKey = stringArg(args, "privateKey") ?? "";
  const privateKeyPath = optionalTrimmed(args, "privateKeyPath");
  if (!privateKey && privateKeyPath) {
    try {
      privateKey = await bridge.readTextFile(privateKeyPath);
    } catch (error) {
      fail("VALIDATION_ERROR", `读取私钥文件失败：${bridge.errorMessage(error)}`);
    }
  }
  const passphrase = stringArg(args, "passphrase") ?? "";
  const rootInput = stringArg(args, "rootPassword") ?? "";
  if (authType === "password" && !password) fail("VALIDATION_ERROR", "密码认证需要提供 password");
  if (authType === "privateKey" && !privateKey.trim()) {
    fail("VALIDATION_ERROR", "私钥认证需要提供 privateKey 或 privateKeyPath");
  }
  const isRootUser = username === "root";
  const effectiveRoot = isRootUser ? (authType === "password" ? password : rootInput) : rootInput;
  const server: Server = {
    id: newId(),
    name,
    host,
    port,
    username,
    authType,
    password: authType === "password" ? password : undefined,
    privateKey: authType === "privateKey" ? privateKey : undefined,
    passphrase: authType === "privateKey" ? passphrase || undefined : undefined,
    rootPassword: effectiveRoot || undefined,
    createdAt: now,
    updatedAt: now,
  };
  await useDataStore.getState().saveServer(server);
  return publicServer(server);
}

async function updateServer(args: Args) {
  const id = requireTrimmed(args, "id", "服务器 ID");
  const data = useDataStore.getState();
  const existing = data.servers.find((server) => server.id === id);
  if (!existing) fail("NOT_FOUND", `服务器不存在：${id}`);
  const now = Date.now();
  const name = hasArg(args, "name") ? requireTrimmed(args, "name", "服务器名称") : existing.name;
  const host = hasArg(args, "host") ? requireTrimmed(args, "host", "主机地址") : existing.host;
  const username = hasArg(args, "username") ? requireTrimmed(args, "username", "SSH 用户名") : existing.username;
  const port = hasArg(args, "port") ? parsePort(args.port, 22) : existing.port || 22;
  const authType = parseAuthType(args.authType, existing.authType);

  let password =
    authType === "password" ? (existing.authType === "password" ? existing.password || "" : "") : "";
  if (hasArg(args, "password") && authType === "password") password = stringArg(args, "password") ?? "";

  let privateKey =
    authType === "privateKey" ? (existing.authType === "privateKey" ? existing.privateKey || "" : "") : "";
  if (hasArg(args, "privateKey") && authType === "privateKey") privateKey = stringArg(args, "privateKey") ?? "";
  const privateKeyPath = optionalTrimmed(args, "privateKeyPath");
  if (authType === "privateKey" && privateKeyPath && !hasArg(args, "privateKey")) {
    try {
      privateKey = await bridge.readTextFile(privateKeyPath);
    } catch (error) {
      fail("VALIDATION_ERROR", `读取私钥文件失败：${bridge.errorMessage(error)}`);
    }
  }
  let passphrase =
    authType === "privateKey" ? (existing.authType === "privateKey" ? existing.passphrase || "" : "") : "";
  if (hasArg(args, "passphrase") && authType === "privateKey") passphrase = stringArg(args, "passphrase") ?? "";

  if (authType === "password" && !password) fail("VALIDATION_ERROR", "密码认证需要提供 password");
  if (authType === "privateKey" && !privateKey.trim()) {
    fail("VALIDATION_ERROR", "私钥认证需要提供 privateKey 或 privateKeyPath");
  }

  let rootInput = existing.rootPassword || "";
  if (hasArg(args, "rootPassword")) rootInput = stringArg(args, "rootPassword") ?? "";
  const isRootUser = username === "root";
  const effectiveRoot = isRootUser ? (authType === "password" ? password : rootInput) : rootInput;

  const server: Server = {
    id: existing.id,
    name,
    host,
    port,
    username,
    authType,
    password: authType === "password" ? password : undefined,
    privateKey: authType === "privateKey" ? privateKey : undefined,
    passphrase: authType === "privateKey" ? passphrase || undefined : undefined,
    rootPassword: effectiveRoot || undefined,
    createdAt: existing.createdAt,
    updatedAt: now,
  };
  await useDataStore.getState().saveServer(server);
  return publicServer(server);
}

async function deleteServer(args: Args) {
  requireConfirm(args);
  const id = requireTrimmed(args, "id", "服务器 ID");
  const data = useDataStore.getState();
  const existing = data.servers.find((server) => server.id === id);
  if (!existing) fail("NOT_FOUND", `服务器不存在：${id}`);
  const usedBy = data.tasks.filter((task) => task.serverId === id);
  if (usedBy.length > 0) {
    fail("CONFLICT", `有 ${usedBy.length} 个部署任务正在引用「${existing.name}」，请先修改这些任务使用的服务器`, {
      tasks: usedBy.map((task) => ({ id: task.id, name: task.name })),
    });
  }
  await data.deleteServer(id);
  return { id, deleted: true };
}

// ---------------------------------------------------------------- 项目

async function validateProjectPath(path: string): Promise<void> {
  try {
    const kind = await bridge.pathKind(path);
    if (kind !== "dir") fail("VALIDATION_ERROR", `项目路径不是目录：${path}`);
  } catch (error) {
    if (error instanceof McpToolError) throw error;
    fail("VALIDATION_ERROR", `项目路径不存在：${path}`);
  }
}

async function createProject(args: Args) {
  const name = requireTrimmed(args, "name", "项目名称");
  const path = requireTrimmed(args, "path", "本地代码根目录");
  await validateProjectPath(path);
  const now = Date.now();
  const project: Project = {
    id: newId(),
    name,
    path,
    description: optionalTrimmed(args, "description"),
    sort: numberArg(args, "sort"),
    createdAt: now,
    updatedAt: now,
  };
  await useDataStore.getState().saveProject(project);
  return project;
}

async function updateProject(args: Args) {
  const id = requireTrimmed(args, "id", "项目 ID");
  const data = useDataStore.getState();
  const existing = data.projects.find((project) => project.id === id);
  if (!existing) fail("NOT_FOUND", `项目不存在：${id}`);
  const name = hasArg(args, "name") ? requireTrimmed(args, "name", "项目名称") : existing.name;
  const path = hasArg(args, "path") ? requireTrimmed(args, "path", "本地代码根目录") : existing.path;
  if (hasArg(args, "path") && path !== existing.path) await validateProjectPath(path);
  const description = hasArg(args, "description")
    ? (stringArg(args, "description") ?? "").trim()
    : existing.description;
  const sort = hasArg(args, "sort") ? numberArg(args, "sort") : existing.sort;
  const project: Project = {
    ...existing,
    name,
    path,
    description: description || undefined,
    sort,
    updatedAt: Date.now(),
  };
  await useDataStore.getState().saveProject(project);
  return project;
}

async function deleteProject(args: Args) {
  requireConfirm(args);
  const id = requireTrimmed(args, "id", "项目 ID");
  const data = useDataStore.getState();
  const existing = data.projects.find((project) => project.id === id);
  if (!existing) fail("NOT_FOUND", `项目不存在：${id}`);
  const deletedTasks = data.tasks.filter((task) => task.projectId === id).length;
  const deletedWorkflows = data.workflows.filter((workflow) => workflow.projectId === id).length;
  await data.deleteProject(id);
  return { id, deleted: true, deletedTasks, deletedWorkflows };
}

// ---------------------------------------------------------------- 部署任务

function validateTaskRecord(task: DeployTask): void {
  if (!task.name.trim()) fail("VALIDATION_ERROR", "任务名称不能为空");
  const data = useDataStore.getState();
  if (!data.projects.some((project) => project.id === task.projectId)) {
    fail("VALIDATION_ERROR", "任务所属项目不存在");
  }
  const server = data.servers.find((item) => item.id === task.serverId);
  if (!server) fail("VALIDATION_ERROR", "任务所选服务器不存在");
  if (task.hookProfileId && !data.hookProfiles.some((profile) => profile.id === task.hookProfileId)) {
    fail("VALIDATION_ERROR", "钩子方案不存在");
  }
  if (!task.artifactPath.trim()) fail("VALIDATION_ERROR", "产物路径不能为空");
  if (!["none", "local", "remote"].includes(task.backup)) {
    fail("VALIDATION_ERROR", "backup 必须为 none / local / remote");
  }
  if (task.type === "frontend") {
    if (!Array.isArray(task.deployDirs) || task.deployDirs.length === 0) {
      fail("VALIDATION_ERROR", "前端任务至少需要一个部署目录");
    }
    if (!Number.isInteger(task.stripComponents) || task.stripComponents < 0) {
      fail("VALIDATION_ERROR", "stripComponents 必须为不小于 0 的整数");
    }
    if (!task.zipName.trim()) task.zipName = "dist.tar.gz";
  } else {
    if (!task.remotePath.trim()) fail("VALIDATION_ERROR", "远端 jar 完整路径不能为空");
    if (!task.restartCommand.trim()) task.restartCommand = "./restart.sh";
    if (task.elevateToRoot && !server.rootPassword) {
      fail("VALIDATION_ERROR", "任务开启了提权切换 root，但所选服务器未配置 root 密码");
    }
  }
}

async function createTask(args: Args) {
  const typeValue = stringArg(args, "type");
  if (typeValue !== "frontend" && typeValue !== "java") {
    fail("VALIDATION_ERROR", "type 必须为 frontend 或 java");
  }
  const type: TaskType = typeValue;
  const projectId = requireTrimmed(args, "projectId", "所属项目 ID");
  const serverId = requireTrimmed(args, "serverId", "目标服务器 ID");
  const name = requireTrimmed(args, "name", "任务名称");
  const buildCommand = hasArg(args, "buildCommand")
    ? stringArg(args, "buildCommand") ?? ""
    : type === "frontend"
      ? "npm run build"
      : "mvn clean package";
  const artifactPath = hasArg(args, "artifactPath")
    ? requireTrimmed(args, "artifactPath", "产物路径")
    : type === "frontend"
      ? "dist"
      : "";
  if (!artifactPath) fail("VALIDATION_ERROR", "产物路径不能为空");
  const now = Date.now();
  const base = {
    id: newId(),
    projectId,
    name,
    sort: numberArg(args, "sort"),
    serverId,
    buildCommand: buildCommand.trim(),
    artifactPath,
    env: parseEnv(args.env),
    backup: parseBackup(args.backup),
    autoCreateDir: booleanArg(args, "autoCreateDir") ?? false,
    hookProfileId: optionalTrimmed(args, "hookProfileId"),
    runtime: undefined,
    createdAt: now,
    updatedAt: now,
  };
  let task: DeployTask;
  if (type === "java") {
    const remotePath = hasArg(args, "remotePath") ? requireTrimmed(args, "remotePath", "远端 jar 完整路径") : "";
    if (!remotePath) fail("VALIDATION_ERROR", "远端 jar 完整路径不能为空");
    task = {
      ...base,
      type: "java",
      remotePath,
      restartCommand: optionalTrimmed(args, "restartCommand") || "./restart.sh",
      elevateToRoot: booleanArg(args, "elevateToRoot") ?? false,
    };
  } else {
    task = {
      ...base,
      type: "frontend",
      deployDirs: parseStringArray(args.deployDirs, "deployDirs"),
      zipName: optionalTrimmed(args, "zipName") || "dist.tar.gz",
      autoExtract: booleanArg(args, "autoExtract") ?? true,
      stripComponents: numberArg(args, "stripComponents") ?? 1,
    };
  }
  validateTaskRecord(task);
  await useDataStore.getState().saveTask(task);
  return task;
}

async function updateTask(args: Args) {
  const id = requireTrimmed(args, "id", "任务 ID");
  const data = useDataStore.getState();
  const existing = data.tasks.find((task) => task.id === id);
  if (!existing) fail("NOT_FOUND", `任务不存在：${id}`);
  const typeValue = hasArg(args, "type") ? stringArg(args, "type") : existing.type;
  if (typeValue !== "frontend" && typeValue !== "java") {
    fail("VALIDATION_ERROR", "type 必须为 frontend 或 java");
  }
  const type: TaskType = typeValue;
  const projectId = hasArg(args, "projectId")
    ? requireTrimmed(args, "projectId", "所属项目 ID")
    : existing.projectId;
  const serverId = hasArg(args, "serverId") ? requireTrimmed(args, "serverId", "目标服务器 ID") : existing.serverId;
  const name = hasArg(args, "name") ? requireTrimmed(args, "name", "任务名称") : existing.name;
  const buildCommand = hasArg(args, "buildCommand")
    ? (stringArg(args, "buildCommand") ?? "").trim()
    : existing.buildCommand;
  const artifactPath = hasArg(args, "artifactPath")
    ? requireTrimmed(args, "artifactPath", "产物路径")
    : existing.artifactPath;
  const env = hasArg(args, "env") ? parseEnv(args.env) : existing.env;
  const backup = hasArg(args, "backup") ? parseBackup(args.backup) : existing.backup;
  const autoCreateDir = hasArg(args, "autoCreateDir")
    ? Boolean(booleanArg(args, "autoCreateDir"))
    : existing.autoCreateDir;
  const hookProfileId = hasArg(args, "hookProfileId")
    ? optionalTrimmed(args, "hookProfileId")
    : existing.hookProfileId;
  const sort = hasArg(args, "sort") ? numberArg(args, "sort") : existing.sort;
  const base = {
    id: existing.id,
    projectId,
    name,
    sort,
    type,
    serverId,
    buildCommand,
    artifactPath,
    env,
    backup,
    autoCreateDir,
    hookProfileId,
    runtime: existing.runtime,
    createdAt: existing.createdAt,
    updatedAt: Date.now(),
  };
  let task: DeployTask;
  if (type === "java") {
    const prev = existing.type === "java" ? existing : null;
    const remotePath = hasArg(args, "remotePath")
      ? requireTrimmed(args, "remotePath", "远端 jar 完整路径")
      : prev?.remotePath ?? "";
    if (!remotePath) fail("VALIDATION_ERROR", "远端 jar 完整路径不能为空");
    task = {
      ...base,
      type: "java",
      remotePath,
      restartCommand: hasArg(args, "restartCommand")
        ? optionalTrimmed(args, "restartCommand") || "./restart.sh"
        : prev?.restartCommand || "./restart.sh",
      elevateToRoot: hasArg(args, "elevateToRoot")
        ? Boolean(booleanArg(args, "elevateToRoot"))
        : prev?.elevateToRoot ?? false,
    };
  } else {
    const prev = existing.type === "frontend" ? existing : null;
    task = {
      ...base,
      type: "frontend",
      deployDirs: hasArg(args, "deployDirs") ? parseStringArray(args.deployDirs, "deployDirs") : prev?.deployDirs ?? [],
      zipName: hasArg(args, "zipName")
        ? optionalTrimmed(args, "zipName") || "dist.tar.gz"
        : prev?.zipName || "dist.tar.gz",
      autoExtract: hasArg(args, "autoExtract")
        ? Boolean(booleanArg(args, "autoExtract"))
        : prev?.autoExtract ?? true,
      stripComponents: hasArg(args, "stripComponents")
        ? numberArg(args, "stripComponents") ?? 1
        : prev?.stripComponents ?? 1,
    };
  }
  validateTaskRecord(task);
  await useDataStore.getState().saveTask(task);
  return task;
}

async function deleteTask(args: Args) {
  requireConfirm(args);
  const id = requireTrimmed(args, "id", "任务 ID");
  const data = useDataStore.getState();
  const existing = data.tasks.find((task) => task.id === id);
  if (!existing) fail("NOT_FOUND", `任务不存在：${id}`);
  if (isTaskRunning(id)) fail("CONFLICT", "任务正在运行中，请等待结束或先取消");
  await data.deleteTask(id);
  return { id, deleted: true };
}

// ---------------------------------------------------------------- 工作流

function normalizeRunOn(value: unknown): WorkflowRunCondition {
  if (value === undefined || value === null) return "success";
  if (value === "success" || value === "failure" || value === "always") return value;
  fail("VALIDATION_ERROR", "runOn 必须为 success / failure / always");
}

function normalizeRestartStrategy(value: unknown): RestartStrategy {
  if (value === undefined || value === null) return "rolling_strict";
  if (value === "rolling_strict" || value === "rolling_any" || value === "batch") return value;
  fail("VALIDATION_ERROR", "restartStrategy 必须为 rolling_strict / rolling_any / batch");
}

function normalizeWorkflowNode(raw: unknown, label: string): WorkflowNode {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    fail("VALIDATION_ERROR", `第 ${label} 个节点格式不正确`);
  }
  const node = raw as Record<string, unknown>;
  const typeValue = stringArg(node, "type");
  if (typeValue !== "build" && typeValue !== "deploy" && typeValue !== "command" && typeValue !== "notify") {
    fail("VALIDATION_ERROR", `第 ${label} 个节点类型必须为 build / deploy / command / notify`);
  }
  const idValue = optionalTrimmed(node, "id") || newId();
  const nodeName = typeof node.name === "string" ? node.name.trim() : "";
  const enabled = typeof node.enabled === "boolean" ? node.enabled : true;
  const base = { id: idValue, name: nodeName, enabled };

  if (typeValue === "build") {
    const command = typeof node.command === "string" ? node.command : "";
    const cwd = optionalTrimmed(node, "cwd");
    const env = parseEnv(node.env);
    return {
      ...base,
      type: "build",
      command,
      ...(cwd ? { cwd } : {}),
      ...(env ? { env } : {}),
    };
  }

  if (typeValue === "deploy") {
    const artifactType = stringArg(node, "artifactType");
    if (artifactType !== "java" && artifactType !== "frontend") {
      fail("VALIDATION_ERROR", `第 ${label} 个部署节点 artifactType 必须为 java 或 frontend`);
    }
    const serversRaw = node.servers;
    if (serversRaw !== undefined && serversRaw !== null && !Array.isArray(serversRaw)) {
      fail("VALIDATION_ERROR", `第 ${label} 个部署节点 servers 必须为数组`);
    }
    const servers: WorkflowDeployTarget[] = [];
    for (const item of Array.isArray(serversRaw) ? serversRaw : []) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        fail("VALIDATION_ERROR", `第 ${label} 个部署节点 servers 项格式不正确`);
      }
      const target = item as Record<string, unknown>;
      servers.push({
        serverId: typeof target.serverId === "string" ? target.serverId.trim() : "",
        remotePath: typeof target.remotePath === "string" ? target.remotePath.trim() : "",
      });
    }
    let healthCheck: WorkflowHealthCheck | undefined;
    const hcRaw = node.healthCheck;
    if (hcRaw && typeof hcRaw === "object" && !Array.isArray(hcRaw)) {
      const hc = hcRaw as Record<string, unknown>;
      const command = typeof hc.command === "string" ? hc.command.trim() : "";
      if (command) {
        healthCheck = {
          command,
          timeoutMs: numberOr(hc.timeoutMs, 60000),
          attempts: numberOr(hc.attempts, 1),
          intervalMs: numberOr(hc.intervalMs, 2000),
        };
      }
    }
    const zipName = optionalTrimmed(node, "zipName");
    return {
      ...base,
      type: "deploy",
      artifactType,
      artifactPath: typeof node.artifactPath === "string" ? node.artifactPath.trim() : "",
      servers,
      autoCreateDir: booleanOr(node.autoCreateDir, true),
      backup: parseBackup(node.backup),
      skipRestart: booleanOr(node.skipRestart, false),
      restartCommand: optionalTrimmed(node, "restartCommand") || "./restart.sh",
      elevateToRoot: booleanOr(node.elevateToRoot, false),
      restartStrategy: normalizeRestartStrategy(node.restartStrategy),
      ...(healthCheck ? { healthCheck } : {}),
      autoRollback: booleanOr(node.autoRollback, false),
      ...(zipName ? { zipName } : {}),
      autoExtract: booleanOr(node.autoExtract, true),
      stripComponents: numberOr(node.stripComponents, 1),
    };
  }

  if (typeValue === "command") {
    const target = stringArg(node, "target") ?? "local";
    if (target !== "local" && target !== "remote") {
      fail("VALIDATION_ERROR", `第 ${label} 个命令节点 target 必须为 local 或 remote`);
    }
    const serversRaw = node.servers;
    if (serversRaw !== undefined && serversRaw !== null && !Array.isArray(serversRaw)) {
      fail("VALIDATION_ERROR", `第 ${label} 个命令节点 servers 必须为字符串数组`);
    }
    const servers: string[] = [];
    for (const item of Array.isArray(serversRaw) ? serversRaw : []) {
      if (typeof item !== "string") fail("VALIDATION_ERROR", `第 ${label} 个命令节点 servers 必须为字符串数组`);
      servers.push(item);
    }
    const cwd = optionalTrimmed(node, "cwd");
    return {
      ...base,
      type: "command",
      command: typeof node.command === "string" ? node.command : "",
      target,
      servers,
      ...(cwd ? { cwd } : {}),
      timeoutMs: numberOr(node.timeoutMs, 0),
      runOn: normalizeRunOn(node.runOn),
    };
  }

  const title = optionalTrimmed(node, "title");
  const message = optionalTrimmed(node, "message");
  return {
    ...base,
    type: "notify",
    ...(title ? { title } : {}),
    ...(message ? { message } : {}),
    runOn: normalizeRunOn(node.runOn),
  };
}

function normalizeStagesInput(raw: unknown): WorkflowStage[] {
  if (!Array.isArray(raw)) fail("VALIDATION_ERROR", "stages 必须为数组");
  return raw.map((stageRaw, stageIndex) => {
    if (!stageRaw || typeof stageRaw !== "object" || Array.isArray(stageRaw)) {
      fail("VALIDATION_ERROR", `第 ${stageIndex + 1} 个阶段格式不正确`);
    }
    const stage = stageRaw as Record<string, unknown>;
    const stageName = typeof stage.name === "string" ? stage.name.trim() : "";
    if (!stageName) fail("VALIDATION_ERROR", `第 ${stageIndex + 1} 个阶段名称不能为空`);
    const nodesRaw = stage.nodes;
    if (nodesRaw !== undefined && nodesRaw !== null && !Array.isArray(nodesRaw)) {
      fail("VALIDATION_ERROR", `阶段「${stageName}」的 nodes 必须为数组`);
    }
    const nodes = (Array.isArray(nodesRaw) ? nodesRaw : []).map((nodeRaw, nodeIndex) =>
      normalizeWorkflowNode(nodeRaw, `${stageIndex + 1}-${nodeIndex + 1}`),
    );
    return {
      id: optionalTrimmed(stage, "id") || newId(),
      name: stageName,
      nodes,
    };
  });
}

function validateWorkflowRecord(workflow: Workflow): void {
  const data = useDataStore.getState();
  const project = data.projects.find((item) => item.id === workflow.projectId) || null;
  if (!project) fail("VALIDATION_ERROR", "工作流所属项目不存在");
  const issues = validateWorkflow(workflow, project, data.servers);
  if (issues.length > 0) {
    fail("VALIDATION_ERROR", issues.map((issue) => issue.message).join("；"), { issues });
  }
}

function parseConcurrency(args: Args): number {
  const value = numberArg(args, "concurrency");
  if (value === undefined) return 3;
  if (!Number.isInteger(value) || value < 1 || value > 20) {
    fail("VALIDATION_ERROR", "concurrency 必须为 1-20 的整数");
  }
  return value;
}

async function createWorkflow(args: Args) {
  const projectId = requireTrimmed(args, "projectId", "所属项目 ID");
  const name = requireTrimmed(args, "name", "工作流名称");
  const stages = normalizeStagesInput(args.stages);
  if (stages.length === 0) fail("VALIDATION_ERROR", "至少需要一个阶段");
  const now = Date.now();
  const workflow: Workflow = {
    id: newId(),
    projectId,
    name,
    description: optionalTrimmed(args, "description"),
    sort: numberArg(args, "sort"),
    stages,
    concurrency: parseConcurrency(args),
    failFast: booleanArg(args, "failFast") ?? true,
    createdAt: now,
    updatedAt: now,
  };
  validateWorkflowRecord(workflow);
  await useDataStore.getState().saveWorkflow(workflow);
  return workflow;
}

async function updateWorkflow(args: Args) {
  const id = requireTrimmed(args, "id", "工作流 ID");
  const data = useDataStore.getState();
  const existing = data.workflows.find((workflow) => workflow.id === id);
  if (!existing) fail("NOT_FOUND", `工作流不存在：${id}`);
  const workflow: Workflow = {
    ...existing,
    projectId: hasArg(args, "projectId") ? requireTrimmed(args, "projectId", "所属项目 ID") : existing.projectId,
    name: hasArg(args, "name") ? requireTrimmed(args, "name", "工作流名称") : existing.name,
    description: hasArg(args, "description")
      ? optionalTrimmed(args, "description")
      : existing.description,
    sort: hasArg(args, "sort") ? numberArg(args, "sort") : existing.sort,
    concurrency: hasArg(args, "concurrency") ? parseConcurrency(args) : existing.concurrency,
    failFast: hasArg(args, "failFast") ? Boolean(booleanArg(args, "failFast")) : existing.failFast,
    stages: hasArg(args, "stages") ? normalizeStagesInput(args.stages) : existing.stages,
    updatedAt: Date.now(),
  };
  if (workflow.stages.length === 0) fail("VALIDATION_ERROR", "至少需要一个阶段");
  validateWorkflowRecord(workflow);
  await useDataStore.getState().saveWorkflow(workflow);
  return workflow;
}

async function deleteWorkflow(args: Args) {
  requireConfirm(args);
  const id = requireTrimmed(args, "id", "工作流 ID");
  const data = useDataStore.getState();
  const existing = data.workflows.find((workflow) => workflow.id === id);
  if (!existing) fail("NOT_FOUND", `工作流不存在：${id}`);
  if (isWorkflowRunning(id)) fail("CONFLICT", "该工作流正在运行中，请等待结束或先取消");
  await data.deleteWorkflow(id);
  return { id, deleted: true };
}

// ---------------------------------------------------------------- 执行与运行态

function parseTimeoutSeconds(args: Args): number {
  const value = numberArg(args, "timeoutSeconds");
  if (value === undefined) return 60;
  if (!Number.isInteger(value) || value < 1 || value > 300) {
    fail("VALIDATION_ERROR", "timeoutSeconds 必须为 1-300 的整数");
  }
  return value;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForSettlement(promise: Promise<unknown>, timeoutSeconds: number): Promise<void> {
  await Promise.race([promise, sleep(timeoutSeconds * 1000)]);
}

async function deployTask(args: Args) {
  const taskId = requireTrimmed(args, "taskId", "任务 ID");
  const data = useDataStore.getState();
  const task = data.tasks.find((item) => item.id === taskId);
  if (!task) fail("NOT_FOUND", `任务不存在：${taskId}`);
  const project = data.projects.find((item) => item.id === task.projectId);
  if (!project) fail("VALIDATION_ERROR", "任务所属项目不存在");
  const server = data.servers.find((item) => item.id === task.serverId);
  if (!server) fail("VALIDATION_ERROR", "任务所选服务器不存在");
  if (task.type === "java" && task.elevateToRoot && !server.rootPassword) {
    fail("VALIDATION_ERROR", "任务开启了提权切换 root，但所选服务器未配置 root 密码");
  }
  if (isTaskRunning(taskId)) fail("CONFLICT", "任务正在运行中，请等待结束后再试");
  const skipBuild = booleanArg(args, "skipBuild") ?? false;
  const connectTest = booleanArg(args, "connectTest") ?? false;
  const wait = booleanArg(args, "wait") ?? true;
  const timeoutSeconds = parseTimeoutSeconds(args);

  const start = startSingleRunAsync(taskId, { skipBuild, connectTest });
  const runId = start.runId;
  useRuntimeStore.getState().setActiveRun(runId);
  toast.info(`AI 已发起${connectTest ? "连接测试" : "部署"}：${task.name}`);
  let finalResult: LaunchResult | undefined;
  const tracked = start.promise
    .then((value) => {
      finalResult = value;
      return value;
    })
    .catch(() => undefined);
  if (wait) await waitForSettlement(tracked, timeoutSeconds);
  return buildTaskRunSnapshot(runId, task, finalResult);
}

function buildTaskRunSnapshot(runId: string, task: DeployTask, result?: LaunchResult) {
  const runtime = useRuntimeStore.getState();
  const run = runtime.runs[runId];
  const history = useDataStore.getState().runHistory.find((item) => item.runId === runId);
  if (!run && !history) {
    const message = result?.error || "部署启动失败";
    fail(message.includes("运行中") ? "CONFLICT" : "INTERNAL", message);
  }
  const logs: LogLine[] = run ? run.logs : history?.logs || [];
  const status = run?.status || history?.status || "running";
  const startedAt = run?.startedAt ?? history?.startedAt;
  const endedAt = run?.endedAt ?? history?.endedAt;
  const durationMs =
    result?.durationMs ?? (startedAt && endedAt ? Math.max(0, endedAt - startedAt) : undefined);
  return {
    runId,
    taskId: task.id,
    taskName: task.name,
    status,
    step: run?.step || "",
    progress: run?.progress ?? (status === "success" ? 100 : undefined),
    startedAt,
    endedAt,
    durationMs,
    error: run?.error || history?.error || result?.error || "",
    backupVersion: result?.backupVersion || "",
    backupPath: result?.backupPath || "",
    logTail: logs.slice(-20).map((line) => line.text),
    logsTruncated: Boolean(run?.logsTruncated),
  };
}

async function runWorkflowTool(args: Args) {
  const workflowId = requireTrimmed(args, "workflowId", "工作流 ID");
  const data = useDataStore.getState();
  const workflow = data.workflows.find((item) => item.id === workflowId);
  if (!workflow) fail("NOT_FOUND", `工作流不存在：${workflowId}`);
  const project = data.projects.find((item) => item.id === workflow.projectId) || null;
  if (!project) fail("VALIDATION_ERROR", "工作流所属项目不存在");
  const issues = validateWorkflow(workflow, project, data.servers);
  if (issues.length > 0) {
    fail("VALIDATION_ERROR", issues.map((issue) => issue.message).join("；"), { issues });
  }
  if (isWorkflowRunning(workflowId)) fail("CONFLICT", "该工作流正在运行中，请等待结束或先取消");
  const wait = booleanArg(args, "wait") ?? true;
  const timeoutSeconds = parseTimeoutSeconds(args);

  const start = startWorkflowRunAsync(workflowId);
  const runId = start.runId;
  useRuntimeStore.getState().setActiveWorkflowRun(runId);
  toast.info(`AI 已发起工作流：${workflow.name}`);
  let finalResult: WorkflowResult | undefined;
  const tracked = start.promise
    .then((value) => {
      finalResult = value;
      return value;
    })
    .catch(() => undefined);
  if (wait) await waitForSettlement(tracked, timeoutSeconds);
  return buildWorkflowRunSnapshot(runId, workflow, finalResult);
}

function buildWorkflowRunSnapshot(runId: string, workflow: Workflow, result?: WorkflowResult) {
  const runtime = useRuntimeStore.getState();
  const run = runtime.workflowRuns[runId];
  const history = useDataStore.getState().workflowRunHistory.find((item) => item.runId === runId);
  if (!run && !history) fail("INTERNAL", result?.error || "工作流启动失败");
  const logs: LogLine[] = run ? run.logs : history?.logs || [];
  const status = run?.status || history?.status || "running";
  const startedAt = run?.startedAt ?? history?.startedAt;
  const endedAt = run?.endedAt ?? history?.endedAt;
  const durationMs =
    result?.durationMs ?? (startedAt && endedAt ? Math.max(0, endedAt - startedAt) : undefined);
  const nodeStates: WorkflowNodeState[] = run ? Object.values(run.nodeStates) : history?.nodes || [];
  const nodes = nodeStates.map((node) => ({
    stageId: node.stageId,
    stageName: node.stageName || "",
    nodeId: node.nodeId,
    nodeName: node.nodeName,
    nodeType: node.nodeType,
    status: node.status,
    summary: node.summary || "",
    error: node.error || "",
    durationMs: node.durationMs,
    targets: node.targets || [],
  }));
  return {
    runId,
    workflowId: workflow.id,
    workflowName: workflow.name,
    status,
    startedAt,
    endedAt,
    durationMs,
    error: run?.error || history?.error || result?.error || "",
    backupVersion: result?.backupVersion || "",
    nodes,
    logTail: logs.slice(-20).map((line) => line.text),
    logsTruncated: Boolean(run?.logsTruncated),
  };
}

function findTaskRun(runId: string) {
  const run = useRuntimeStore.getState().runs[runId];
  const history = useDataStore.getState().runHistory.find((item) => item.runId === runId);
  if (!run && !history) fail("NOT_FOUND", `运行记录不存在：${runId}`);
  return { run, history };
}

function parseTailLines(args: Args, fallback: number): number {
  const value = numberArg(args, "tailLines");
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 0 || value > 500) {
    fail("VALIDATION_ERROR", "tailLines 必须为 0-500 的整数");
  }
  return value;
}

function parseFromIndex(args: Args): number | undefined {
  const value = numberArg(args, "fromIndex");
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < 0) fail("VALIDATION_ERROR", "fromIndex 必须为不小于 0 的整数");
  return value;
}

function parseLogLevel(args: Args): string | undefined {
  const value = optionalTrimmed(args, "level");
  if (value === undefined) return undefined;
  if (!["info", "warn", "error", "success", "step"].includes(value)) {
    fail("VALIDATION_ERROR", "level 必须为 info / warn / error / success / step");
  }
  return value;
}

function selectLogs(
  logs: LogLine[],
  options: { tailLines: number; fromIndex?: number; level?: string; nodeId?: string },
): { lines: LogLine[]; nextIndex: number } {
  let filtered = logs;
  if (options.level) filtered = filtered.filter((line) => line.level === options.level);
  if (options.nodeId) filtered = filtered.filter((line) => line.nodeId === options.nodeId);
  if (options.fromIndex !== undefined) {
    const start = Math.max(0, Math.min(Math.floor(options.fromIndex), filtered.length));
    return { lines: filtered.slice(start), nextIndex: filtered.length };
  }
  const count = Math.max(0, Math.min(Math.floor(options.tailLines), 500));
  return { lines: count > 0 ? filtered.slice(-count) : [], nextIndex: filtered.length };
}

function getDeployStatus(args: Args) {
  const runId = requireTrimmed(args, "runId", "运行 ID");
  const { run, history } = findTaskRun(runId);
  const selection = selectLogs(run ? run.logs : history?.logs || [], {
    tailLines: parseTailLines(args, 50),
    fromIndex: parseFromIndex(args),
  });
  const logs: LogLine[] = run ? run.logs : history?.logs || [];
  const startedAt = run?.startedAt ?? history?.startedAt;
  const endedAt = run?.endedAt ?? history?.endedAt;
  return {
    runId,
    taskId: run?.taskId || history?.taskId || "",
    taskName: run?.taskName || history?.taskName || "",
    status: run?.status || history?.status || "running",
    step: run?.step || "",
    progress: run?.progress,
    startedAt,
    endedAt,
    durationMs: history?.durationMs ?? (startedAt && endedAt ? Math.max(0, endedAt - startedAt) : undefined),
    error: run?.error || history?.error || "",
    nextIndex: selection.nextIndex,
    logs: selection.lines,
    logTail: logs.slice(-20).map((line) => line.text),
  };
}

function getDeployLogs(args: Args) {
  const runId = requireTrimmed(args, "runId", "运行 ID");
  const { run, history } = findTaskRun(runId);
  const tailLines = parseTailLines(args, 100);
  const level = parseLogLevel(args);
  const logs: LogLine[] = run ? run.logs : history?.logs || [];
  const filtered = level ? logs.filter((line) => line.level === level) : logs;
  const count = Math.max(0, Math.min(Math.floor(tailLines), 500));
  return {
    runId,
    total: filtered.length,
    lines: count > 0 ? filtered.slice(-count) : [],
  };
}

async function cancelDeploy(args: Args) {
  const runId = requireTrimmed(args, "runId", "运行 ID");
  const run = useRuntimeStore.getState().runs[runId];
  if (!run || (run.status !== "pending" && run.status !== "running")) {
    fail("CONFLICT", "该运行已结束或不存在正在运行的部署");
  }
  try {
    await bridge.cancelDeploy(runId);
  } catch (error) {
    fail("INTERNAL", bridge.errorMessage(error));
  }
  return { runId, canceled: true };
}

function findWorkflowRun(runId: string) {
  const run = useRuntimeStore.getState().workflowRuns[runId];
  const history = useDataStore.getState().workflowRunHistory.find((item) => item.runId === runId);
  if (!run && !history) fail("NOT_FOUND", `工作流运行记录不存在：${runId}`);
  return { run, history };
}

function getWorkflowStatus(args: Args) {
  const runId = requireTrimmed(args, "runId", "工作流运行 ID");
  const { run, history } = findWorkflowRun(runId);
  const logs: LogLine[] = run ? run.logs : history?.logs || [];
  const selection = selectLogs(logs, {
    tailLines: parseTailLines(args, 50),
    fromIndex: parseFromIndex(args),
  });
  const nodeStates: WorkflowNodeState[] = run ? Object.values(run.nodeStates) : history?.nodes || [];
  const nodes = nodeStates.map((node) => ({
    nodeId: node.nodeId,
    stageId: node.stageId,
    stageName: node.stageName || "",
    nodeName: node.nodeName,
    nodeType: node.nodeType,
    status: node.status,
    summary: node.summary || "",
    error: node.error || "",
    startedAt: node.startedAt,
    endedAt: node.endedAt,
    durationMs: node.durationMs,
    progress: node.progress,
    targets: node.targets || [],
  }));
  const startedAt = run?.startedAt ?? history?.startedAt;
  const endedAt = run?.endedAt ?? history?.endedAt;
  return {
    runId,
    workflowId: run?.workflowId || history?.workflowId || "",
    workflowName: run?.workflowName || history?.workflowName || "",
    status: run?.status || history?.status || "running",
    startedAt,
    endedAt,
    durationMs: history?.durationMs ?? (startedAt && endedAt ? Math.max(0, endedAt - startedAt) : undefined),
    error: run?.error || history?.error || "",
    nodes,
    nextIndex: selection.nextIndex,
    logs: selection.lines,
  };
}

function getWorkflowLogs(args: Args) {
  const runId = requireTrimmed(args, "runId", "工作流运行 ID");
  const { run, history } = findWorkflowRun(runId);
  const tailLines = parseTailLines(args, 100);
  const fromIndex = parseFromIndex(args);
  const level = parseLogLevel(args);
  const nodeId = optionalTrimmed(args, "nodeId");
  const logs: LogLine[] = run ? run.logs : history?.logs || [];
  const selection = selectLogs(logs, { tailLines, fromIndex, level, nodeId });
  return {
    runId,
    total: selection.nextIndex,
    lines: selection.lines,
    nextIndex: selection.nextIndex,
  };
}

async function cancelWorkflow(args: Args) {
  const runId = requireTrimmed(args, "runId", "工作流运行 ID");
  const run = useRuntimeStore.getState().workflowRuns[runId];
  if (!run || (run.status !== "pending" && run.status !== "running")) {
    fail("CONFLICT", "该工作流运行已结束或不存在正在运行的运行");
  }
  try {
    await bridge.cancelWorkflow(runId);
  } catch (error) {
    fail("INTERNAL", bridge.errorMessage(error));
  }
  return { runId, canceled: true };
}

// ---------------------------------------------------------------- 分发入口

const HANDLERS: Record<string, (args: Args) => unknown | Promise<unknown>> = {
  create_server: createServer,
  update_server: updateServer,
  delete_server: deleteServer,
  create_project: createProject,
  update_project: updateProject,
  delete_project: deleteProject,
  create_task: createTask,
  update_task: updateTask,
  delete_task: deleteTask,
  create_workflow: createWorkflow,
  update_workflow: updateWorkflow,
  delete_workflow: deleteWorkflow,
  deploy_task: deployTask,
  get_deploy_status: getDeployStatus,
  get_deploy_logs: getDeployLogs,
  cancel_deploy: cancelDeploy,
  run_workflow: runWorkflowTool,
  get_workflow_status: getWorkflowStatus,
  get_workflow_logs: getWorkflowLogs,
  cancel_workflow: cancelWorkflow,
};

export async function handleMcpTool(tool: string, args: Args): Promise<unknown> {
  const handler = HANDLERS[tool];
  if (!handler) fail("VALIDATION_ERROR", `未知工具：${tool}`);
  return await handler(args || {});
}
