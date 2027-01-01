import { newId } from "../db";
import * as repo from "../db/repo";
import { normalizeStages, HOOK_STAGE_KEYS } from "../constants/hooks";
import { useDataStore } from "../stores/dataStore";
import * as bridge from "./bridge";
import type {
  BackupMode,
  DeployTask,
  HookItem,
  HookProfile,
  ImportSummary,
  Project,
  RestartStrategy,
  Server,
  Settings,
  Workflow,
  WorkflowDeployTarget,
  WorkflowNode,
  WorkflowRunCondition,
  WorkflowStage,
} from "../types";

export const EXPORT_APP = "CodeDeploy";
export const EXPORT_SCHEMA_VERSION = 1;

export interface ExportPayload {
  app: string;
  schemaVersion: number;
  exportedAt: number;
  data: {
    projects?: Project[];
    tasks?: DeployTask[];
    servers?: Server[];
    hookProfiles?: HookProfile[];
    workflows?: Workflow[];
    settings?: Settings;
  };
}

function nowTs(): number {
  return Date.now();
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => canonicalize(item));
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const v = record[key];
      if (v === undefined) continue;
      result[key] = canonicalize(v);
    }
    return result;
  }
  return value;
}

/** 纯 JS 实现的 SHA-256，在 crypto.subtle 不可用时兜底。 */
function sha256Fallback(text: string): string {
  const utf8 = new TextEncoder().encode(text);
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const bitLen = utf8.length * 8;
  const paddedLen = (((utf8.length + 9 + 63) >> 6) << 6);
  const data = new Uint8Array(paddedLen);
  data.set(utf8);
  data[utf8.length] = 0x80;
  const view = new DataView(data.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000));
  view.setUint32(paddedLen - 4, bitLen >>> 0);

  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }
  return Array.from(H)
    .map((v) => v.toString(16).padStart(8, "0"))
    .join("");
}

export async function hashConfig(value: unknown): Promise<string> {
  const text = JSON.stringify(canonicalize(value));
  if (typeof crypto !== "undefined" && crypto.subtle) {
    try {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    } catch {
      return sha256Fallback(text);
    }
  }
  return sha256Fallback(text);
}

export const SERVER_EXPORT_KIND = "servers";
export const SERVER_EXPORT_SCHEMA_VERSION = 1;

export interface ServerExportPayload {
  app: string;
  kind: "servers";
  schemaVersion: number;
  exportedAt: number;
  servers: Server[];
}

/** 构造服务器导出明文数据（调用方负责加密后再写入文件）。 */
export function buildServerExportPayload(servers: Server[]): string {
  const payload: ServerExportPayload = {
    app: EXPORT_APP,
    kind: SERVER_EXPORT_KIND,
    schemaVersion: SERVER_EXPORT_SCHEMA_VERSION,
    exportedAt: nowTs(),
    servers,
  };
  return JSON.stringify(payload, null, 2);
}

/** 使用密码加密当前全部服务器配置，返回加密信封 JSON。 */
export async function encryptServerExport(password: string): Promise<string> {
  const servers = useDataStore.getState().servers;
  const plaintext = buildServerExportPayload(servers);
  return bridge.encryptText(plaintext, password);
}

/** 校验解密后的服务器导入数据。 */
export function parseServerExportPayload(text: string): ServerExportPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`解密后的数据解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("服务器导入文件格式不正确");
  }
  const payload = parsed as ServerExportPayload;
  if (payload.app !== EXPORT_APP) {
    throw new Error(`导入文件不是 CodeDeploy 导出的数据（app=${String(payload.app)}）`);
  }
  if (payload.kind !== SERVER_EXPORT_KIND) {
    throw new Error("导入文件不是 CodeDeploy 导出的服务器配置");
  }
  if (Number(payload.schemaVersion) !== SERVER_EXPORT_SCHEMA_VERSION) {
    throw new Error(`不支持的服务器导入数据版本：${String(payload.schemaVersion)}`);
  }
  if (!Array.isArray(payload.servers)) {
    throw new Error("导入文件缺少 servers 字段");
  }
  return payload;
}

/** 用密码解密服务器导入文件并校验内容。 */
export async function decryptServerImport(envelopeText: string, password: string): Promise<ServerExportPayload> {
  const plaintext = await bridge.decryptText(envelopeText, password);
  return parseServerExportPayload(plaintext);
}

/** 服务器合并标识：主机 + 端口 + 用户名。 */
export function serverIdentityKey(server: Pick<Server, "host" | "port" | "username">): string {
  const host = String(server.host ?? "").trim().toLowerCase();
  const port = Number(server.port) || 22;
  const username = String(server.username ?? "").trim();
  return `${host}|${port}|${username}`;
}

/** 预览服务器导入的合并结果：IP+端口+用户名 相同覆盖，不同新增。 */
export function previewServerImport(payload: ServerExportPayload): { total: number; added: number; updated: number } {
  const keys = new Set(useDataStore.getState().servers.map((s) => serverIdentityKey(s)));
  let added = 0;
  let updated = 0;
  for (const raw of payload.servers as unknown[]) {
    if (!raw || typeof raw !== "object") continue;
    const key = serverIdentityKey(normalizeServer(raw as Record<string, unknown>));
    if (keys.has(key)) {
      updated += 1;
    } else {
      added += 1;
      keys.add(key);
    }
  }
  return { total: added + updated, added, updated };
}

/**
 * 导入服务器：主机 + 端口 + 用户名 相同的覆盖现有记录（保留原 id 与创建时间，任务引用不受影响），
 * 不同的作为新服务器新增。
 */
export async function importServersPayload(
  payload: ServerExportPayload,
): Promise<{ added: number; updated: number }> {
  const state = useDataStore.getState();
  const existingServers = [...state.servers];
  const byKey = new Map<string, Server>();
  const usedIds = new Set(existingServers.map((s) => s.id));
  for (const server of existingServers) {
    byKey.set(serverIdentityKey(server), server);
  }

  let added = 0;
  let updated = 0;
  const now = nowTs();
  for (const raw of payload.servers as unknown[]) {
    if (!raw || typeof raw !== "object") continue;
    const imported = normalizeServer(raw as Record<string, unknown>);
    const key = serverIdentityKey(imported);
    const existing = byKey.get(key);
    if (existing) {
      const record: Server = {
        ...imported,
        id: existing.id,
        createdAt: existing.createdAt,
        updatedAt: now,
      };
      byKey.set(key, record);
      await useDataStore.getState().saveServer(record);
      updated += 1;
    } else {
      let id = imported.id;
      if (usedIds.has(id)) id = newId();
      usedIds.add(id);
      const record: Server = { ...imported, id, createdAt: imported.createdAt || now, updatedAt: now };
      byKey.set(key, record);
      await useDataStore.getState().saveServer(record);
      added += 1;
    }
  }
  return { added, updated };
}

export async function buildExportPayload(includeServers: boolean): Promise<string> {
  const state = useDataStore.getState();
  const data: ExportPayload["data"] = {
    projects: state.projects,
    tasks: state.tasks,
    hookProfiles: state.hookProfiles,
    workflows: state.workflows,
    settings: state.settings,
  };
  if (includeServers) {
    data.servers = state.servers;
  }
  const payload: ExportPayload = {
    app: EXPORT_APP,
    schemaVersion: EXPORT_SCHEMA_VERSION,
    exportedAt: nowTs(),
    data,
  };
  return JSON.stringify(payload, null, 2);
}

function normalizeProject(raw: Record<string, unknown>): Project {
  const now = nowTs();
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : newId(),
    name: String(raw.name ?? "未命名项目"),
    path: String(raw.path ?? ""),
    description: raw.description === undefined || raw.description === null ? undefined : String(raw.description),
    sort: raw.sort === undefined || raw.sort === null || raw.sort === "" ? undefined : Number(raw.sort),
    createdAt: Number(raw.createdAt) || now,
    updatedAt: Number(raw.updatedAt) || now,
  };
}

function normalizeServer(raw: Record<string, unknown>): Server {
  const now = nowTs();
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : newId(),
    name: String(raw.name ?? "未命名服务器"),
    host: String(raw.host ?? ""),
    port: Number(raw.port) || 22,
    username: String(raw.username ?? ""),
    authType: raw.authType === "privateKey" ? "privateKey" : "password",
    password: raw.password ? String(raw.password) : undefined,
    privateKey: raw.privateKey ? String(raw.privateKey) : undefined,
    passphrase: raw.passphrase ? String(raw.passphrase) : undefined,
    rootPassword: raw.rootPassword ? String(raw.rootPassword) : undefined,
    createdAt: Number(raw.createdAt) || now,
    updatedAt: Number(raw.updatedAt) || now,
  };
}

function normalizeHookItem(raw: Record<string, unknown>, fallbackName = ""): HookItem {
  const kind = raw.kind === "builtin" ? "builtin" : "command";
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : newId(),
    kind,
    builtin: raw.builtin ? (String(raw.builtin) as HookItem["builtin"]) : undefined,
    name: String(raw.name ?? fallbackName ?? raw.builtin ?? ""),
    description: raw.description ? String(raw.description) : undefined,
    command: raw.command ? String(raw.command) : undefined,
    cwd: raw.cwd ? String(raw.cwd) : undefined,
    target: raw.target === "local" || raw.target === "remote" ? raw.target : "auto",
    timeout: Number(raw.timeout) || 0,
    continueOnError: Boolean(raw.continueOnError),
    allowFailure: Boolean(raw.allowFailure),
  };
}

function normalizeHookProfile(raw: Record<string, unknown>): HookProfile {
  const now = nowTs();
  const rawStages = (raw.stages || {}) as Record<string, unknown>;
  const stagesInput: Partial<Record<string, HookItem[]>> = {};
  for (const stage of HOOK_STAGE_KEYS) {
    const list = rawStages[stage];
    if (Array.isArray(list)) {
      stagesInput[stage] = list
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
        .map((item) => normalizeHookItem(item));
    }
  }
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : newId(),
    name: String(raw.name ?? "未命名方案"),
    description: raw.description ? String(raw.description) : undefined,
    stages: normalizeStages(stagesInput),
    createdAt: Number(raw.createdAt) || now,
    updatedAt: Number(raw.updatedAt) || now,
  };
}

function normalizeTask(raw: Record<string, unknown>): DeployTask {
  const now = nowTs();
  const type = raw.type === "java" ? "java" : "frontend";
  const envRaw = raw.env;
  let env: Record<string, string> | undefined;
  if (envRaw && typeof envRaw === "object" && !Array.isArray(envRaw)) {
    const entries = Object.entries(envRaw as Record<string, unknown>)
      .filter(([, v]) => v !== undefined && v !== null && String(v) !== "")
      .map(([k, v]) => [k, String(v)] as [string, string]);
    if (entries.length > 0) env = Object.fromEntries(entries);
  }
  const runtimeRaw = raw.runtime as Record<string, unknown> | undefined;
  const runtime =
    runtimeRaw && typeof runtimeRaw === "object"
      ? {
          backupVersion: Number(runtimeRaw.backupVersion) || undefined,
          lastRun:
            runtimeRaw.lastRun && typeof runtimeRaw.lastRun === "object"
              ? {
                  status: String((runtimeRaw.lastRun as Record<string, unknown>).status ?? ""),
                  startedAt: Number((runtimeRaw.lastRun as Record<string, unknown>).startedAt) || 0,
                  endedAt: Number((runtimeRaw.lastRun as Record<string, unknown>).endedAt) || 0,
                }
              : undefined,
        }
      : undefined;

  const backup: BackupMode = raw.backup === "local" || raw.backup === "remote" ? raw.backup : "none";
  const base = {
    id: typeof raw.id === "string" && raw.id ? raw.id : newId(),
    projectId: String(raw.projectId ?? ""),
    name: String(raw.name ?? "未命名任务"),
    sort: raw.sort === undefined || raw.sort === null || raw.sort === "" ? undefined : Number(raw.sort),
    serverId: String(raw.serverId ?? ""),
    buildCommand: String(raw.buildCommand ?? (type === "java" ? "mvn clean package" : "npm run build")),
    artifactPath: String(raw.artifactPath ?? (type === "java" ? "" : "dist")),
    env,
    backup,
    autoCreateDir: Boolean(raw.autoCreateDir),
    hookProfileId: raw.hookProfileId ? String(raw.hookProfileId) : undefined,
    runtime,
    createdAt: Number(raw.createdAt) || now,
    updatedAt: Number(raw.updatedAt) || now,
  };

  if (type === "java") {
    return {
      ...base,
      type: "java",
      remotePath: String(raw.remotePath ?? ""),
      restartCommand: String(raw.restartCommand ?? "./restart.sh"),
      elevateToRoot: Boolean(raw.elevateToRoot),
    };
  }
  const dirs = Array.isArray(raw.deployDirs)
    ? raw.deployDirs.map((d) => String(d))
    : typeof raw.deployDirs === "string" && raw.deployDirs
      ? String(raw.deployDirs).split(/\r?\n/)
      : [];
  return {
    ...base,
    type: "frontend",
    zipName: String(raw.zipName ?? "dist.tar.gz"),
    deployDirs: dirs,
    autoExtract: raw.autoExtract !== false,
    stripComponents: Number.isFinite(Number(raw.stripComponents)) ? Number(raw.stripComponents) : 1,
  };
}

function normalizeWorkflowNode(raw: Record<string, unknown>): WorkflowNode {
  const type = raw.type === "deploy" || raw.type === "command" || raw.type === "notify" ? raw.type : "build";
  const base = {
    id: typeof raw.id === "string" && raw.id ? raw.id : newId(),
    name: String(raw.name ?? ""),
    enabled: raw.enabled === undefined || raw.enabled === null ? true : Boolean(raw.enabled),
  };
  if (type === "build") {
    let env: Record<string, string> | undefined;
    if (raw.env && typeof raw.env === "object" && !Array.isArray(raw.env)) {
      const entries = Object.entries(raw.env as Record<string, unknown>)
        .filter(([, v]) => v !== undefined && v !== null && String(v) !== "")
        .map(([k, v]) => [k, String(v)] as [string, string]);
      if (entries.length > 0) env = Object.fromEntries(entries);
    }
    return {
      ...base,
      type: "build",
      command: String(raw.command ?? ""),
      cwd: raw.cwd ? String(raw.cwd) : undefined,
      env,
    };
  }
  if (type === "deploy") {
    const serversRaw = Array.isArray(raw.servers) ? raw.servers : [];
    const servers: WorkflowDeployTarget[] = [];
    for (const item of serversRaw) {
      if (typeof item === "string") {
        servers.push({ serverId: item, remotePath: String(raw.remotePath ?? "") });
      } else if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        servers.push({ serverId: String(rec.serverId ?? ""), remotePath: String(rec.remotePath ?? "") });
      }
    }
    const backup: BackupMode = raw.backup === "local" || raw.backup === "remote" ? raw.backup : "none";
    const strategy: RestartStrategy =
      raw.restartStrategy === "rolling_any" || raw.restartStrategy === "batch"
        ? raw.restartStrategy
        : "rolling_strict";
    const hcRaw = raw.healthCheck as Record<string, unknown> | undefined;
    const healthCheck =
      hcRaw && typeof hcRaw === "object"
        ? {
            command: String(hcRaw.command ?? ""),
            timeoutMs: Number(hcRaw.timeoutMs) || undefined,
            attempts: Number(hcRaw.attempts) || undefined,
            intervalMs: Number(hcRaw.intervalMs) || undefined,
          }
        : undefined;
    return {
      ...base,
      type: "deploy",
      artifactType: raw.artifactType === "frontend" ? "frontend" : "java",
      artifactPath: String(raw.artifactPath ?? ""),
      servers,
      autoCreateDir: Boolean(raw.autoCreateDir),
      backup,
      skipRestart: Boolean(raw.skipRestart),
      restartCommand: String(raw.restartCommand ?? "./restart.sh"),
      elevateToRoot: Boolean(raw.elevateToRoot),
      restartStrategy: strategy,
      healthCheck,
      autoRollback: Boolean(raw.autoRollback),
      zipName: raw.zipName ? String(raw.zipName) : undefined,
      autoExtract: raw.autoExtract === undefined ? undefined : Boolean(raw.autoExtract),
      stripComponents: Number.isFinite(Number(raw.stripComponents)) ? Number(raw.stripComponents) : undefined,
    };
  }
  const runOn: WorkflowRunCondition | undefined =
    raw.runOn === "failure" || raw.runOn === "always" || raw.runOn === "success"
      ? raw.runOn
      : undefined;
  if (type === "command") {
    return {
      ...base,
      type: "command",
      command: String(raw.command ?? ""),
      target: raw.target === "remote" ? "remote" : "local",
      servers: Array.isArray(raw.servers)
        ? raw.servers.map((s) => (typeof s === "string" ? s : String((s as Record<string, unknown>)?.serverId ?? "")))
        : [],
      cwd: raw.cwd ? String(raw.cwd) : undefined,
      timeoutMs: Number(raw.timeoutMs) || undefined,
      runOn,
    };
  }
  return {
    ...base,
    type: "notify",
    title: raw.title ? String(raw.title) : undefined,
    message: raw.message ? String(raw.message) : undefined,
    runOn,
  };
}

function normalizeWorkflow(raw: Record<string, unknown>): Workflow {
  const now = nowTs();
  const stagesRaw = Array.isArray(raw.stages) ? raw.stages : [];
  const stages: WorkflowStage[] = stagesRaw
    .filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === "object")
    .map((stage) => ({
      id: typeof stage.id === "string" && stage.id ? stage.id : newId(),
      name: String(stage.name ?? "阶段"),
      nodes: (Array.isArray(stage.nodes) ? stage.nodes : [])
        .filter((n): n is Record<string, unknown> => Boolean(n) && typeof n === "object")
        .map((n) => normalizeWorkflowNode(n)),
    }));
  const runtimeRaw = raw.runtime as Record<string, unknown> | undefined;
  const runtime =
    runtimeRaw && typeof runtimeRaw === "object"
      ? {
          backupVersion: Number(runtimeRaw.backupVersion) || undefined,
          lastRun:
            runtimeRaw.lastRun && typeof runtimeRaw.lastRun === "object"
              ? {
                  status: String((runtimeRaw.lastRun as Record<string, unknown>).status ?? ""),
                  startedAt: Number((runtimeRaw.lastRun as Record<string, unknown>).startedAt) || 0,
                  endedAt: Number((runtimeRaw.lastRun as Record<string, unknown>).endedAt) || 0,
                }
              : undefined,
        }
      : undefined;
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : newId(),
    projectId: String(raw.projectId ?? ""),
    name: String(raw.name ?? "未命名工作流"),
    description: raw.description ? String(raw.description) : undefined,
    sort: raw.sort === undefined || raw.sort === null || raw.sort === "" ? undefined : Number(raw.sort),
    stages,
    concurrency: Math.min(20, Math.max(1, Number(raw.concurrency) || 3)),
    failFast: raw.failFast === undefined ? true : Boolean(raw.failFast),
    runtime,
    createdAt: Number(raw.createdAt) || now,
    updatedAt: Number(raw.updatedAt) || now,
  };
}

function workflowHashFields(workflow: Workflow) {
  return {
    projectId: workflow.projectId,
    name: workflow.name,
    description: workflow.description ?? "",
    concurrency: workflow.concurrency,
    failFast: workflow.failFast,
    stages: workflow.stages.map((stage) => ({
      name: stage.name,
      nodes: stage.nodes.map((node) => ({ ...node, id: "" })),
    })),
  };
}

function projectHashFields(project: Project) {
  return { name: project.name, path: project.path, description: project.description ?? "" };
}

function serverHashFields(server: Server) {
  return {
    name: server.name,
    host: server.host,
    port: server.port,
    username: server.username,
    authType: server.authType,
    password: server.password ?? "",
    privateKey: server.privateKey ?? "",
    passphrase: server.passphrase ?? "",
    rootPassword: server.rootPassword ?? "",
  };
}

function hookItemHashFields(item: HookItem) {
  return {
    kind: item.kind,
    builtin: item.builtin ?? "",
    name: item.name,
    description: item.description ?? "",
    command: item.command ?? "",
    cwd: item.cwd ?? "",
    target: item.target ?? "auto",
    timeout: item.timeout ?? 0,
    continueOnError: Boolean(item.continueOnError),
    allowFailure: Boolean(item.allowFailure),
  };
}

function profileHashFields(profile: HookProfile) {
  const stages: Record<string, unknown> = {};
  for (const stage of HOOK_STAGE_KEYS) {
    stages[stage] = (profile.stages?.[stage] || []).map(hookItemHashFields);
  }
  return { name: profile.name, description: profile.description ?? "", stages };
}

function taskHashFields(task: DeployTask) {
  const common = {
    projectId: task.projectId,
    serverId: task.serverId,
    name: task.name,
    sort: task.sort ?? null,
    type: task.type,
    buildCommand: task.buildCommand,
    artifactPath: task.artifactPath,
    env: task.env ?? {},
    backup: task.backup,
    autoCreateDir: task.autoCreateDir,
    hookProfileId: task.hookProfileId ?? "",
  };
  if (task.type === "java") {
    return {
      ...common,
      remotePath: task.remotePath,
      restartCommand: task.restartCommand,
      elevateToRoot: task.elevateToRoot,
    };
  }
  return {
    ...common,
    zipName: task.zipName,
    deployDirs: task.deployDirs,
    autoExtract: task.autoExtract,
    stripComponents: task.stripComponents,
  };
}

export function validateImportPayload(text: string): ExportPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`JSON 解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("导入文件格式不正确");
  }
  const payload = parsed as ExportPayload;
  if (payload.app !== EXPORT_APP) {
    throw new Error(`导入文件不是 CodeDeploy 导出的数据（app=${String(payload.app)}）`);
  }
  if (Number(payload.schemaVersion) !== EXPORT_SCHEMA_VERSION) {
    throw new Error(`不支持的导入数据版本：${String(payload.schemaVersion)}`);
  }
  if (!payload.data || typeof payload.data !== "object") {
    throw new Error("导入文件缺少 data 字段");
  }
  return payload;
}

export function previewImportPayload(payload: ExportPayload) {
  const data = payload.data;
  return {
    projects: Array.isArray(data.projects) ? data.projects.length : 0,
    tasks: Array.isArray(data.tasks) ? data.tasks.length : 0,
    servers: Array.isArray(data.servers) ? data.servers.length : 0,
    hookProfiles: Array.isArray(data.hookProfiles) ? data.hookProfiles.length : 0,
    workflows: Array.isArray(data.workflows) ? data.workflows.length : 0,
    hasSettings: Boolean(data.settings && typeof data.settings === "object"),
  };
}

/**
 * 导入数据：按配置哈希去重，相同配置覆盖现有记录，不同配置新增。
 */
export async function importPayload(payload: ExportPayload): Promise<ImportSummary> {
  const data = payload.data;
  const summary: ImportSummary = {
    projects: { added: 0, updated: 0 },
    servers: { added: 0, updated: 0 },
    hookProfiles: { added: 0, updated: 0 },
    tasks: { added: 0, updated: 0 },
    workflows: { added: 0, updated: 0 },
    settings: false,
  };

  const state = useDataStore.getState();
  const existingProjects = [...state.projects];
  const existingServers = [...state.servers];
  const existingProfiles = [...state.hookProfiles];
  const existingTasks = [...state.tasks];
  const now = nowTs();

  const projectIdMap = new Map<string, string>();
  const serverIdMap = new Map<string, string>();
  const profileIdMap = new Map<string, string>();

  // 1. 项目
  const projectHashes = new Map<string, Project>();
  for (const p of existingProjects) projectHashes.set(await hashConfig(projectHashFields(p)), p);
  const usedProjectIds = new Set(existingProjects.map((p) => p.id));
  for (const raw of (Array.isArray(data.projects) ? data.projects : []) as unknown[]) {
    if (!raw || typeof raw !== "object") continue;
    const imported = normalizeProject(raw as Record<string, unknown>);
    const hash = await hashConfig(projectHashFields(imported));
    const existing = projectHashes.get(hash);
    if (existing) {
      const updated: Project = {
        ...existing,
        name: imported.name,
        path: imported.path,
        description: imported.description,
        sort: imported.sort,
        updatedAt: now,
      };
      existingProjects[existingProjects.findIndex((p) => p.id === existing.id)] = updated;
      await repo.putProject(updated);
      projectIdMap.set(imported.id, existing.id);
      summary.projects.updated += 1;
    } else {
      const id = usedProjectIds.has(imported.id) ? newId() : imported.id;
      usedProjectIds.add(id);
      const record: Project = { ...imported, id, createdAt: imported.createdAt, updatedAt: now };
      existingProjects.push(record);
      projectHashes.set(hash, record);
      await repo.putProject(record);
      projectIdMap.set(imported.id, id);
      summary.projects.added += 1;
    }
  }

  // 2. 服务器
  const serverHashes = new Map<string, Server>();
  for (const s of existingServers) serverHashes.set(await hashConfig(serverHashFields(s)), s);
  const usedServerIds = new Set(existingServers.map((s) => s.id));
  for (const raw of (Array.isArray(data.servers) ? data.servers : []) as unknown[]) {
    if (!raw || typeof raw !== "object") continue;
    const imported = normalizeServer(raw as Record<string, unknown>);
    const hash = await hashConfig(serverHashFields(imported));
    const existing = serverHashes.get(hash);
    if (existing) {
      const updated: Server = { ...imported, id: existing.id, createdAt: existing.createdAt, updatedAt: now };
      existingServers[existingServers.findIndex((s) => s.id === existing.id)] = updated;
      await repo.putServer(updated);
      serverIdMap.set(imported.id, existing.id);
      summary.servers.updated += 1;
    } else {
      const id = usedServerIds.has(imported.id) ? newId() : imported.id;
      usedServerIds.add(id);
      const record: Server = { ...imported, id, updatedAt: now };
      existingServers.push(record);
      serverHashes.set(hash, record);
      await repo.putServer(record);
      serverIdMap.set(imported.id, id);
      summary.servers.added += 1;
    }
  }

  // 3. 钩子方案
  const profileHashes = new Map<string, HookProfile>();
  for (const p of existingProfiles) profileHashes.set(await hashConfig(profileHashFields(p)), p);
  const usedProfileIds = new Set(existingProfiles.map((p) => p.id));
  for (const raw of (Array.isArray(data.hookProfiles) ? data.hookProfiles : []) as unknown[]) {
    if (!raw || typeof raw !== "object") continue;
    const imported = normalizeHookProfile(raw as Record<string, unknown>);
    const hash = await hashConfig(profileHashFields(imported));
    const existing = profileHashes.get(hash);
    if (existing) {
      const updated: HookProfile = {
        ...imported,
        id: existing.id,
        createdAt: existing.createdAt,
        updatedAt: now,
      };
      existingProfiles[existingProfiles.findIndex((p) => p.id === existing.id)] = updated;
      await repo.putHookProfile(updated);
      profileIdMap.set(imported.id, existing.id);
      summary.hookProfiles.updated += 1;
    } else {
      const id = usedProfileIds.has(imported.id) ? newId() : imported.id;
      usedProfileIds.add(id);
      const record: HookProfile = { ...imported, id, updatedAt: now };
      existingProfiles.push(record);
      profileHashes.set(hash, record);
      await repo.putHookProfile(record);
      profileIdMap.set(imported.id, id);
      summary.hookProfiles.added += 1;
    }
  }

  // 4. 任务：先重映射引用，再按哈希去重
  const taskHashes = new Map<string, DeployTask>();
  for (const t of existingTasks) taskHashes.set(await hashConfig(taskHashFields(t)), t);
  const usedTaskIds = new Set(existingTasks.map((t) => t.id));
  for (const raw of (Array.isArray(data.tasks) ? data.tasks : []) as unknown[]) {
    if (!raw || typeof raw !== "object") continue;
    const imported = normalizeTask(raw as Record<string, unknown>);
    imported.projectId = projectIdMap.get(imported.projectId) || imported.projectId;
    imported.serverId = serverIdMap.get(imported.serverId) || imported.serverId;
    if (imported.hookProfileId) {
      imported.hookProfileId = profileIdMap.get(imported.hookProfileId) || imported.hookProfileId;
    }
    const hash = await hashConfig(taskHashFields(imported));
    const existing = taskHashes.get(hash);
    if (existing) {
      const updated: DeployTask = {
        ...imported,
        id: existing.id,
        createdAt: existing.createdAt,
        updatedAt: now,
        runtime: existing.runtime,
      };
      existingTasks[existingTasks.findIndex((t) => t.id === existing.id)] = updated;
      await repo.putTask(updated);
      summary.tasks.updated += 1;
    } else {
      const id = usedTaskIds.has(imported.id) ? newId() : imported.id;
      usedTaskIds.add(id);
      const record: DeployTask = { ...imported, id, updatedAt: now };
      existingTasks.push(record);
      taskHashes.set(hash, record);
      await repo.putTask(record);
      summary.tasks.added += 1;
    }
  }

  // 5. 工作流：重映射引用后按哈希去重
  const existingWorkflows = [...state.workflows];
  const workflowHashes = new Map<string, Workflow>();
  for (const w of existingWorkflows) workflowHashes.set(await hashConfig(workflowHashFields(w)), w);
  const usedWorkflowIds = new Set(existingWorkflows.map((w) => w.id));
  for (const raw of (Array.isArray(data.workflows) ? data.workflows : []) as unknown[]) {
    if (!raw || typeof raw !== "object") continue;
    const imported = normalizeWorkflow(raw as Record<string, unknown>);
    imported.projectId = projectIdMap.get(imported.projectId) || imported.projectId;
    for (const stage of imported.stages) {
      for (const node of stage.nodes) {
        if (node.type === "deploy") {
          node.servers = node.servers.map((tgt) => ({
            ...tgt,
            serverId: serverIdMap.get(tgt.serverId) || tgt.serverId,
          }));
        } else if (node.type === "command") {
          node.servers = node.servers.map((id) => serverIdMap.get(id) || id);
        }
      }
    }
    const hash = await hashConfig(workflowHashFields(imported));
    const existing = workflowHashes.get(hash);
    if (existing) {
      const updated: Workflow = {
        ...imported,
        id: existing.id,
        createdAt: existing.createdAt,
        updatedAt: now,
        runtime: existing.runtime,
      };
      existingWorkflows[existingWorkflows.findIndex((w) => w.id === existing.id)] = updated;
      await useDataStore.getState().saveWorkflow(updated);
      summary.workflows.updated += 1;
    } else {
      const id = usedWorkflowIds.has(imported.id) ? newId() : imported.id;
      usedWorkflowIds.add(id);
      const record: Workflow = { ...imported, id, updatedAt: now };
      existingWorkflows.push(record);
      workflowHashes.set(hash, record);
      await useDataStore.getState().saveWorkflow(record);
      summary.workflows.added += 1;
    }
  }

  // 6. 设置
  if (data.settings && typeof data.settings === "object") {
    await repo.putSettings(repo.normalizeSettings(data.settings as Partial<Settings>));
    summary.settings = true;
  }

  await useDataStore.getState().loadAll();
  return summary;
}
