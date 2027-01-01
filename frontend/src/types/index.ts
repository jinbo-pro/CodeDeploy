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
  nodeId?: string;
  nodeName?: string;
}

export type WorkflowNodeType = "build" | "deploy" | "command" | "notify";
export type RestartStrategy = "rolling_strict" | "rolling_any" | "batch";
export type WorkflowRunCondition = "success" | "failure" | "always";
export type WorkflowNodeStatus =
  | "pending"
  | "running"
  | "success"
  | "warning"
  | "failed"
  | "skipped"
  | "canceled";

export interface WorkflowHealthCheck {
  command: string;
  timeoutMs?: number;
  attempts?: number;
  intervalMs?: number;
}

export interface WorkflowDeployTarget {
  serverId: string;
  remotePath: string;
}

export interface WorkflowNodeBase {
  id: string;
  type: WorkflowNodeType;
  name: string;
  enabled?: boolean;
}

export interface WorkflowBuildNode extends WorkflowNodeBase {
  type: "build";
  command: string;
  cwd?: string;
  env?: Record<string, string>;
}

export interface WorkflowDeployNode extends WorkflowNodeBase {
  type: "deploy";
  artifactType: "java" | "frontend";
  artifactPath: string;
  servers: WorkflowDeployTarget[];
  autoCreateDir: boolean;
  backup: BackupMode;
  skipRestart: boolean;
  restartCommand: string;
  elevateToRoot: boolean;
  restartStrategy: RestartStrategy;
  healthCheck?: WorkflowHealthCheck;
  autoRollback?: boolean;
  zipName?: string;
  autoExtract?: boolean;
  stripComponents?: number;
}

export interface WorkflowCommandNode extends WorkflowNodeBase {
  type: "command";
  command: string;
  target: "local" | "remote";
  servers: string[];
  cwd?: string;
  timeoutMs?: number;
  runOn?: WorkflowRunCondition;
}

export interface WorkflowNotifyNode extends WorkflowNodeBase {
  type: "notify";
  title?: string;
  message?: string;
  runOn?: WorkflowRunCondition;
}

export type WorkflowNode =
  | WorkflowBuildNode
  | WorkflowDeployNode
  | WorkflowCommandNode
  | WorkflowNotifyNode;

export interface WorkflowStage {
  id: string;
  name: string;
  nodes: WorkflowNode[];
}

export interface WorkflowRuntime {
  backupVersion?: number;
  lastRun?: { status: string; startedAt: number; endedAt: number };
}

export interface Workflow {
  id: string;
  projectId: string;
  name: string;
  description?: string;
  sort?: number;
  stages: WorkflowStage[];
  concurrency: number;
  failFast: boolean;
  runtime?: WorkflowRuntime;
  createdAt: number;
  updatedAt: number;
}

export interface WorkflowTargetResult {
  serverId: string;
  serverHost?: string;
  remotePath?: string;
  uploaded?: boolean;
  restarted?: boolean;
  restartError?: string;
  healthChecked?: boolean;
  healthy?: boolean;
  healthOutput?: string;
  rolledBack?: boolean;
}

export interface WorkflowNodeState {
  nodeId: string;
  stageId: string;
  stageName?: string;
  nodeName: string;
  nodeType: WorkflowNodeType;
  status: WorkflowNodeStatus;
  summary?: string;
  error?: string;
  startedAt?: number;
  endedAt?: number;
  durationMs?: number;
  progress?: number;
  targets?: WorkflowTargetResult[];
}

export interface WorkflowRunState {
  runId: string;
  workflowId: string;
  workflowName: string;
  projectId: string;
  projectName: string;
  status: RunStatus;
  stages: WorkflowStage[];
  nodeStates: Record<string, WorkflowNodeState>;
  logs: LogLine[];
  logsTruncated?: boolean;
  startedAt?: number;
  endedAt?: number;
  error?: string;
}

export interface WorkflowRunHistory {
  runId: string;
  workflowId: string;
  workflowName: string;
  projectId: string;
  projectName: string;
  status: "success" | "failed" | "canceled";
  startedAt: number;
  endedAt: number;
  durationMs: number;
  error?: string;
  nodes: WorkflowNodeState[];
  logs: LogLine[];
}

export interface WorkflowEventStatus {
  runId: string;
  workflowId: string;
  status: "running" | "success" | "failed" | "canceled";
  step?: string;
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
  error?: string;
}

export interface WorkflowEventNode {
  runId: string;
  workflowId: string;
  stageId: string;
  stageName?: string;
  nodeId: string;
  nodeName: string;
  nodeType: string;
  status: WorkflowNodeStatus;
  summary?: string;
  error?: string;
  startedAt?: number;
  endedAt?: number;
  durationMs?: number;
}

export interface WorkflowEventLog {
  runId: string;
  workflowId: string;
  stageId?: string;
  nodeId?: string;
  nodeName?: string;
  ts: number;
  level: string;
  stream: string;
  text: string;
}

export interface WorkflowEventProgress {
  runId: string;
  nodeId: string;
  serverId: string;
  transferred: number;
  total: number;
  percent: number;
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
export type AppPage = "deploy" | "workflows" | "servers" | "hooks" | "console" | "settings";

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
  workflows: { added: number; updated: number };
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
