export type ServerAuthType = "password" | "privateKey";

export interface Server {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: ServerAuthType;
  password?: string;
  privateKey?: string;
  passphrase?: string;
  rootPassword?: string;
  createdAt: number;
  updatedAt: number;
}

export interface Project {
  id: string;
  name: string;
  path: string;
  description?: string;
  sort?: number;
  createdAt: number;
  updatedAt: number;
}

export type TaskType = "frontend" | "java";
export type BackupMode = "none" | "local" | "remote";

export interface TaskRuntime {
  backupVersion?: number;
  lastRun?: { status: string; startedAt: number; endedAt: number };
}

export interface TaskBase {
  id: string;
  projectId: string;
  name: string;
  sort?: number;
  type: TaskType;
  serverId: string;
  buildCommand: string;
  artifactPath: string;
  env?: Record<string, string>;
  backup: BackupMode;
  autoCreateDir: boolean;
  hookProfileId?: string;
  runtime?: TaskRuntime;
  createdAt: number;
  updatedAt: number;
}

export interface FrontendTask extends TaskBase {
  type: "frontend";
  zipName: string;
  deployDirs: string[];
  autoExtract: boolean;
  stripComponents: number;
}

export interface JavaTask extends TaskBase {
  type: "java";
  remotePath: string;
  restartCommand: string;
  elevateToRoot: boolean;
}

export type DeployTask = FrontendTask | JavaTask;

export type HookStage = "beforeUpload" | "afterConnect" | "upload" | "afterUpload" | "onSuccess" | "onError";
export type HookTarget = "local" | "remote";
export type BuiltinHookName = "compress" | "backup" | "upload" | "extract" | "restart" | "notify";

export interface HookItem {
  id: string;
  kind: "builtin" | "command";
  builtin?: BuiltinHookName;
  name: string;
  description?: string;
  command?: string;
  cwd?: string;
  target?: HookTarget | "auto";
  timeout?: number;
  continueOnError?: boolean;
  allowFailure?: boolean;
}

export interface HookProfile {
  id: string;
  name: string;
  description?: string;
  stages: Record<HookStage, HookItem[]>;
  createdAt: number;
  updatedAt: number;
}

export interface LogLine {
  ts: number;
  level: "info" | "warn" | "error" | "success" | "step";
  step: string;
  stream: "stdout" | "stderr" | "system";
  text: string;
}

export interface RunHistory {
  runId: string;
  batchId: string;
  taskId: string;
  taskName: string;
  projectName: string;
  serverLabel: string;
  mode: "single" | "serial" | "parallel";
  status: "success" | "failed" | "canceled";
  startedAt: number;
  endedAt: number;
  durationMs: number;
  error?: string;
  logs: LogLine[];
}

export interface Settings {
  key: "app";
  backupDir: string;
  parallelConcurrency: number;
  serialFailFast: boolean;
  notifyOnFinish: boolean;
}

export interface BackupRecord {
  id: string;
  taskId: string;
  taskName: string;
  projectName: string;
  version: string;
  fileName: string;
  filePath: string;
  size: number;
  createdAt: number;
}

export interface AppPaths {
  dataDir: string;
  defaultBackupDir: string;
  logsDir: string;
  tempDir: string;
}

export type RunStatus = "pending" | "running" | "success" | "failed" | "canceled";
export type RunMode = "single" | "serial" | "parallel";
export type AppPage = "deploy" | "servers" | "hooks" | "console" | "settings";

export interface RunState {
  runId: string;
  batchId: string;
  taskId: string;
  taskName: string;
  projectName: string;
  serverLabel: string;
  mode: RunMode;
  status: RunStatus;
  step: string;
  progress?: number;
  startedAt?: number;
  endedAt?: number;
  error?: string;
  logs: LogLine[];
  logsTruncated?: boolean;
}

export interface BatchState {
  batchId: string;
  mode: RunMode;
  total: number;
  done: number;
  status: "running" | "finished" | "canceled";
  startedAt: number;
  endedAt?: number;
  canceled?: boolean;
  runIds: string[];
}

export interface ImportSummary {
  projects: { added: number; updated: number };
  servers: { added: number; updated: number };
  hookProfiles: { added: number; updated: number };
  tasks: { added: number; updated: number };
  settings: boolean;
}

export interface DeployEventLog {
  runId: string;
  taskId: string;
  ts: number;
  level: LogLine["level"];
  step: string;
  stream: LogLine["stream"];
  text: string;
}

export interface DeployEventStatus {
  runId: string;
  taskId: string;
  status: "running" | "success" | "failed" | "canceled";
  step: string;
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
  error?: string;
}

export interface DeployEventProgress {
  runId: string;
  step: string;
  transferred: number;
  total: number;
  percent: number;
}
