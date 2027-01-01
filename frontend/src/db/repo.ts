import * as bridge from "../services/bridge";
import type {
  BackupRecord,
  HookProfile,
  Project,
  RunHistory,
  Server,
  Settings,
  DeployTask,
  Workflow,
  WorkflowRunHistory,
} from "../types";

export const DEFAULT_SETTINGS: Settings = {
  key: "app",
  backupDir: "",
  parallelConcurrency: 3,
  serialFailFast: true,
  notifyOnFinish: true,
};

const STORE = {
  projects: "projects",
  tasks: "tasks",
  servers: "servers",
  hookProfiles: "hookProfiles",
  settings: "settings",
  backupRecords: "backupRecords",
  runHistory: "runHistory",
  workflows: "workflows",
  workflowRunHistory: "workflowRunHistory",
} as const;

export function normalizeSettings(value?: Partial<Settings> | null): Settings {
  return {
    ...DEFAULT_SETTINGS,
    ...(value || {}),
    key: "app",
    parallelConcurrency:
      Number.isFinite(Number(value?.parallelConcurrency)) && Number(value?.parallelConcurrency) > 0
        ? Math.floor(Number(value?.parallelConcurrency))
        : DEFAULT_SETTINGS.parallelConcurrency,
    serialFailFast: value?.serialFailFast !== undefined ? Boolean(value.serialFailFast) : DEFAULT_SETTINGS.serialFailFast,
    notifyOnFinish: value?.notifyOnFinish !== undefined ? Boolean(value.notifyOnFinish) : DEFAULT_SETTINGS.notifyOnFinish,
    backupDir: value?.backupDir ?? "",
  };
}

function parseRecords<T>(raw: string): T[] {
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? (parsed as T[]) : [];
}

async function listStore<T>(store: string): Promise<T[]> {
  return parseRecords<T>(await bridge.dataList(store));
}

async function putRecord(store: string, id: string, record: unknown): Promise<void> {
  await bridge.dataPut(store, id, JSON.stringify(record));
}

export async function listProjects(): Promise<Project[]> {
  return listStore<Project>(STORE.projects);
}

export async function listTasks(): Promise<DeployTask[]> {
  return listStore<DeployTask>(STORE.tasks);
}

export async function listServers(): Promise<Server[]> {
  return listStore<Server>(STORE.servers);
}

export async function listHookProfiles(): Promise<HookProfile[]> {
  return listStore<HookProfile>(STORE.hookProfiles);
}

export async function getSettings(): Promise<Settings> {
  const records = await listStore<Partial<Settings>>(STORE.settings);
  return normalizeSettings(records[0]);
}

export async function listBackupRecords(): Promise<BackupRecord[]> {
  return listStore<BackupRecord>(STORE.backupRecords);
}

export async function listRunHistory(): Promise<RunHistory[]> {
  return listStore<RunHistory>(STORE.runHistory);
}

export async function listWorkflows(): Promise<Workflow[]> {
  return listStore<Workflow>(STORE.workflows);
}

export async function listWorkflowRunHistory(): Promise<WorkflowRunHistory[]> {
  return listStore<WorkflowRunHistory>(STORE.workflowRunHistory);
}

export async function loadAllData(): Promise<{
  projects: Project[];
  tasks: DeployTask[];
  servers: Server[];
  hookProfiles: HookProfile[];
  workflows: Workflow[];
  settings: Settings;
  backupRecords: BackupRecord[];
  runHistory: RunHistory[];
  workflowRunHistory: WorkflowRunHistory[];
}> {
  const parsed = JSON.parse(await bridge.dataLoadAll()) as {
    projects?: Project[];
    tasks?: DeployTask[];
    servers?: Server[];
    hookProfiles?: HookProfile[];
    workflows?: Workflow[];
    settings?: Partial<Settings> | null;
    backupRecords?: BackupRecord[];
    runHistory?: RunHistory[];
    workflowRunHistory?: WorkflowRunHistory[];
  };
  return {
    projects: Array.isArray(parsed.projects) ? parsed.projects : [],
    tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
    servers: Array.isArray(parsed.servers) ? parsed.servers : [],
    hookProfiles: Array.isArray(parsed.hookProfiles) ? parsed.hookProfiles : [],
    workflows: Array.isArray(parsed.workflows) ? parsed.workflows : [],
    settings: normalizeSettings(parsed.settings),
    backupRecords: Array.isArray(parsed.backupRecords) ? parsed.backupRecords : [],
    runHistory: Array.isArray(parsed.runHistory) ? parsed.runHistory : [],
    workflowRunHistory: Array.isArray(parsed.workflowRunHistory) ? parsed.workflowRunHistory : [],
  };
}

export async function putProject(project: Project): Promise<void> {
  await putRecord(STORE.projects, project.id, project);
}

export async function putTask(task: DeployTask): Promise<void> {
  await putRecord(STORE.tasks, task.id, task);
}

export async function putServer(server: Server): Promise<void> {
  await putRecord(STORE.servers, server.id, server);
}

export async function putHookProfile(profile: HookProfile): Promise<void> {
  await putRecord(STORE.hookProfiles, profile.id, profile);
}

export async function putSettings(settings: Settings): Promise<void> {
  await putRecord(STORE.settings, "app", normalizeSettings(settings));
}

export async function putBackupRecord(record: BackupRecord): Promise<void> {
  await putRecord(STORE.backupRecords, record.id, record);
}

export async function putRunHistory(record: RunHistory): Promise<void> {
  await putRecord(STORE.runHistory, record.runId, record);
}

export async function putWorkflow(workflow: Workflow): Promise<void> {
  await putRecord(STORE.workflows, workflow.id, workflow);
}

export async function putWorkflowRunHistory(record: WorkflowRunHistory): Promise<void> {
  await putRecord(STORE.workflowRunHistory, record.runId, record);
}

export async function removeProject(id: string): Promise<void> {
  await bridge.dataDeleteProject(id);
}

export async function removeTask(id: string): Promise<void> {
  await bridge.dataDelete(STORE.tasks, id);
}

export async function removeWorkflow(id: string): Promise<void> {
  await bridge.dataDelete(STORE.workflows, id);
}

export async function removeServer(id: string): Promise<void> {
  await bridge.dataDelete(STORE.servers, id);
}

export async function removeHookProfile(id: string): Promise<void> {
  await bridge.dataDeleteHookProfile(id);
}

export async function removeBackupRecord(id: string): Promise<void> {
  await bridge.dataDelete(STORE.backupRecords, id);
}

export async function removeRunHistory(runId: string): Promise<void> {
  await bridge.dataDelete(STORE.runHistory, runId);
}

export async function clearRunHistory(): Promise<void> {
  await bridge.dataClear(STORE.runHistory);
}

export async function removeWorkflowRunHistory(runId: string): Promise<void> {
  await bridge.dataDelete(STORE.workflowRunHistory, runId);
}

export async function clearWorkflowRunHistory(): Promise<void> {
  await bridge.dataClear(STORE.workflowRunHistory);
}

export async function clearAllData(): Promise<void> {
  await bridge.dataClearAll();
}
