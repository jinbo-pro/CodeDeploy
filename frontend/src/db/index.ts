import { openDB, type DBSchema, type IDBPDatabase } from "idb";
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

export interface CodeDeployDB extends DBSchema {
  projects: { key: string; value: Project };
  tasks: {
    key: string;
    value: DeployTask;
    indexes: { projectId: string; serverId: string };
  };
  servers: { key: string; value: Server };
  hookProfiles: { key: string; value: HookProfile };
  settings: { key: string; value: Settings };
  backupRecords: {
    key: string;
    value: BackupRecord;
    indexes: { taskId: string; createdAt: number };
  };
  runHistory: {
    key: string;
    value: RunHistory;
    indexes: { taskId: string; startedAt: number };
  };
  workflows: {
    key: string;
    value: Workflow;
    indexes: { projectId: string };
  };
  workflowRunHistory: {
    key: string;
    value: WorkflowRunHistory;
    indexes: { workflowId: string; startedAt: number };
  };
}

export const DB_NAME = "codedeploy";
export const DB_VERSION = 2;

let dbPromise: Promise<IDBPDatabase<CodeDeployDB>> | null = null;

export function getDB(): Promise<IDBPDatabase<CodeDeployDB>> {
  if (!dbPromise) {
    dbPromise = openDB<CodeDeployDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("projects")) {
          db.createObjectStore("projects", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("tasks")) {
          const store = db.createObjectStore("tasks", { keyPath: "id" });
          store.createIndex("projectId", "projectId");
          store.createIndex("serverId", "serverId");
        }
        if (!db.objectStoreNames.contains("servers")) {
          db.createObjectStore("servers", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("hookProfiles")) {
          db.createObjectStore("hookProfiles", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("settings")) {
          db.createObjectStore("settings", { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains("backupRecords")) {
          const store = db.createObjectStore("backupRecords", { keyPath: "id" });
          store.createIndex("taskId", "taskId");
          store.createIndex("createdAt", "createdAt");
        }
        if (!db.objectStoreNames.contains("runHistory")) {
          const store = db.createObjectStore("runHistory", { keyPath: "runId" });
          store.createIndex("taskId", "taskId");
          store.createIndex("startedAt", "startedAt");
        }
        if (!db.objectStoreNames.contains("workflows")) {
          const store = db.createObjectStore("workflows", { keyPath: "id" });
          store.createIndex("projectId", "projectId");
        }
        if (!db.objectStoreNames.contains("workflowRunHistory")) {
          const store = db.createObjectStore("workflowRunHistory", { keyPath: "runId" });
          store.createIndex("workflowId", "workflowId");
          store.createIndex("startedAt", "startedAt");
        }
      },
    });
  }
  return dbPromise;
}

export function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}
