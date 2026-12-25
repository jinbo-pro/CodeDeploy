import { getDB } from "./index";
import type {
  BackupRecord,
  HookProfile,
  Project,
  RunHistory,
  Server,
  Settings,
  DeployTask,
} from "../types";

export const DEFAULT_SETTINGS: Settings = {
  key: "app",
  backupDir: "",
  parallelConcurrency: 3,
  serialFailFast: true,
  notifyOnFinish: true,
};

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

export async function listProjects(): Promise<Project[]> {
  const db = await getDB();
  return db.getAll("projects");
}

export async function listTasks(): Promise<DeployTask[]> {
  const db = await getDB();
  return db.getAll("tasks");
}

export async function listServers(): Promise<Server[]> {
  const db = await getDB();
  return db.getAll("servers");
}

export async function listHookProfiles(): Promise<HookProfile[]> {
  const db = await getDB();
  return db.getAll("hookProfiles");
}

export async function getSettings(): Promise<Settings> {
  const db = await getDB();
  const value = await db.get("settings", "app");
  return normalizeSettings(value);
}

export async function listBackupRecords(): Promise<BackupRecord[]> {
  const db = await getDB();
  return db.getAll("backupRecords");
}

export async function listRunHistory(): Promise<RunHistory[]> {
  const db = await getDB();
  return db.getAll("runHistory");
}

export async function putProject(project: Project): Promise<void> {
  const db = await getDB();
  await db.put("projects", project);
}

export async function putTask(task: DeployTask): Promise<void> {
  const db = await getDB();
  await db.put("tasks", task);
}

export async function putServer(server: Server): Promise<void> {
  const db = await getDB();
  await db.put("servers", server);
}

export async function putHookProfile(profile: HookProfile): Promise<void> {
  const db = await getDB();
  await db.put("hookProfiles", profile);
}

export async function putSettings(settings: Settings): Promise<void> {
  const db = await getDB();
  await db.put("settings", normalizeSettings(settings));
}

export async function putBackupRecord(record: BackupRecord): Promise<void> {
  const db = await getDB();
  await db.put("backupRecords", record);
}

export async function putRunHistory(record: RunHistory): Promise<void> {
  const db = await getDB();
  await db.put("runHistory", record);
}

export async function removeProject(id: string): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(["projects", "tasks"], "readwrite");
  await tx.objectStore("projects").delete(id);
  const tasks = await tx.objectStore("tasks").index("projectId").getAll(id);
  for (const task of tasks) {
    await tx.objectStore("tasks").delete(task.id);
  }
  await tx.done;
}

export async function removeTask(id: string): Promise<void> {
  const db = await getDB();
  await db.delete("tasks", id);
}

export async function removeServer(id: string): Promise<void> {
  const db = await getDB();
  await db.delete("servers", id);
}

export async function removeHookProfile(id: string): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(["hookProfiles", "tasks"], "readwrite");
  await tx.objectStore("hookProfiles").delete(id);
  const tasks = await tx.objectStore("tasks").getAll();
  for (const task of tasks) {
    if (task.hookProfileId === id) {
      await tx.objectStore("tasks").put({ ...task, hookProfileId: undefined, updatedAt: Date.now() });
    }
  }
  await tx.done;
}

export async function removeBackupRecord(id: string): Promise<void> {
  const db = await getDB();
  await db.delete("backupRecords", id);
}

export async function removeRunHistory(runId: string): Promise<void> {
  const db = await getDB();
  await db.delete("runHistory", runId);
}

export async function clearRunHistory(): Promise<void> {
  const db = await getDB();
  await db.clear("runHistory");
}

export async function clearAllData(): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(
    ["projects", "tasks", "servers", "hookProfiles", "settings", "backupRecords", "runHistory"],
    "readwrite",
  );
  await Promise.all([
    tx.objectStore("projects").clear(),
    tx.objectStore("tasks").clear(),
    tx.objectStore("servers").clear(),
    tx.objectStore("hookProfiles").clear(),
    tx.objectStore("settings").clear(),
    tx.objectStore("backupRecords").clear(),
    tx.objectStore("runHistory").clear(),
  ]);
  await tx.done;
}
