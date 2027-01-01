import { create } from "zustand";
import * as repo from "../db/repo";
import type {
  AppPaths,
  BackupRecord,
  DeployTask,
  HookProfile,
  Project,
  RunHistory,
  Server,
  Settings,
  TaskRuntime,
  Workflow,
  WorkflowRunHistory,
  WorkflowRuntime,
} from "../types";

interface DataState {
  loaded: boolean;
  loading: boolean;
  loadError: string;
  projects: Project[];
  tasks: DeployTask[];
  servers: Server[];
  hookProfiles: HookProfile[];
  workflows: Workflow[];
  settings: Settings;
  backupRecords: BackupRecord[];
  runHistory: RunHistory[];
  workflowRunHistory: WorkflowRunHistory[];
  paths: AppPaths | null;

  loadAll: () => Promise<void>;
  setPaths: (paths: AppPaths | null) => void;

  saveProject: (project: Project) => Promise<void>;
  deleteProject: (id: string) => Promise<void>;

  saveTask: (task: DeployTask) => Promise<void>;
  deleteTask: (id: string) => Promise<void>;
  updateTaskRuntime: (taskId: string, patch: Partial<TaskRuntime>) => Promise<DeployTask | null>;
  clearHookProfileRef: (profileId: string) => Promise<void>;

  saveServer: (server: Server) => Promise<void>;
  deleteServer: (id: string) => Promise<void>;

  saveHookProfile: (profile: HookProfile) => Promise<void>;
  deleteHookProfile: (id: string) => Promise<void>;

  saveWorkflow: (workflow: Workflow) => Promise<void>;
  deleteWorkflow: (id: string) => Promise<void>;
  updateWorkflowRuntime: (workflowId: string, patch: Partial<WorkflowRuntime>) => Promise<Workflow | null>;

  saveSettings: (settings: Partial<Settings>) => Promise<Settings>;

  addBackupRecord: (record: BackupRecord) => Promise<void>;
  deleteBackupRecord: (id: string) => Promise<void>;

  addRunHistory: (record: RunHistory) => Promise<void>;
  deleteRunHistory: (runId: string) => Promise<void>;
  clearRunHistory: () => Promise<void>;

  addWorkflowRunHistory: (record: WorkflowRunHistory) => Promise<void>;
  deleteWorkflowRunHistory: (runId: string) => Promise<void>;
  clearWorkflowRunHistory: () => Promise<void>;

  clearAllData: () => Promise<void>;
  resetMemory: () => void;
}

export const useDataStore = create<DataState>((set, get) => ({
  loaded: false,
  loading: false,
  loadError: "",
  projects: [],
  tasks: [],
  servers: [],
  hookProfiles: [],
  workflows: [],
  settings: repo.DEFAULT_SETTINGS,
  backupRecords: [],
  runHistory: [],
  workflowRunHistory: [],
  paths: null,

  loadAll: async () => {
    set({ loading: true, loadError: "" });
    try {
      const [projects, tasks, servers, hookProfiles, workflows, settings, backupRecords, runHistory, workflowRunHistory] =
        await Promise.all([
          repo.listProjects(),
          repo.listTasks(),
          repo.listServers(),
          repo.listHookProfiles(),
          repo.listWorkflows(),
          repo.getSettings(),
          repo.listBackupRecords(),
          repo.listRunHistory(),
          repo.listWorkflowRunHistory(),
        ]);
      set({
        projects,
        tasks,
        servers,
        hookProfiles,
        workflows,
        settings,
        backupRecords,
        runHistory,
        workflowRunHistory,
        loaded: true,
        loading: false,
      });
    } catch (error) {
      set({ loading: false, loadError: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  },

  setPaths: (paths) => set({ paths }),

  saveProject: async (project) => {
    await repo.putProject(project);
    const exists = get().projects.some((p) => p.id === project.id);
    set((state) => ({
      projects: exists ? state.projects.map((p) => (p.id === project.id ? project : p)) : [...state.projects, project],
    }));
  },

  deleteProject: async (id) => {
    await repo.removeProject(id);
    set((state) => ({
      projects: state.projects.filter((p) => p.id !== id),
      tasks: state.tasks.filter((t) => t.projectId !== id),
      workflows: state.workflows.filter((w) => w.projectId !== id),
    }));
  },

  saveTask: async (task) => {
    await repo.putTask(task);
    const exists = get().tasks.some((t) => t.id === task.id);
    set((state) => ({
      tasks: exists ? state.tasks.map((t) => (t.id === task.id ? task : t)) : [...state.tasks, task],
    }));
  },

  deleteTask: async (id) => {
    await repo.removeTask(id);
    set((state) => ({ tasks: state.tasks.filter((t) => t.id !== id) }));
  },

  updateTaskRuntime: async (taskId, patch) => {
    const task = get().tasks.find((t) => t.id === taskId);
    if (!task) return null;
    const updated: DeployTask = {
      ...task,
      runtime: { ...(task.runtime || {}), ...patch },
    };
    await repo.putTask(updated);
    set((state) => ({ tasks: state.tasks.map((t) => (t.id === taskId ? updated : t)) }));
    return updated;
  },

  clearHookProfileRef: async (profileId) => {
    const affected = get().tasks.filter((t) => t.hookProfileId === profileId);
    for (const task of affected) {
      await repo.putTask({ ...task, hookProfileId: undefined, updatedAt: Date.now() });
    }
    set((state) => ({
      tasks: state.tasks.map((t) => (t.hookProfileId === profileId ? { ...t, hookProfileId: undefined } : t)),
    }));
  },

  saveServer: async (server) => {
    await repo.putServer(server);
    const exists = get().servers.some((s) => s.id === server.id);
    set((state) => ({
      servers: exists ? state.servers.map((s) => (s.id === server.id ? server : s)) : [...state.servers, server],
    }));
  },

  deleteServer: async (id) => {
    await repo.removeServer(id);
    set((state) => ({ servers: state.servers.filter((s) => s.id !== id) }));
  },

  saveHookProfile: async (profile) => {
    await repo.putHookProfile(profile);
    const exists = get().hookProfiles.some((p) => p.id === profile.id);
    set((state) => ({
      hookProfiles: exists
        ? state.hookProfiles.map((p) => (p.id === profile.id ? profile : p))
        : [...state.hookProfiles, profile],
    }));
  },

  saveWorkflow: async (workflow) => {
    await repo.putWorkflow(workflow);
    const exists = get().workflows.some((w) => w.id === workflow.id);
    set((state) => ({
      workflows: exists
        ? state.workflows.map((w) => (w.id === workflow.id ? workflow : w))
        : [...state.workflows, workflow],
    }));
  },

  deleteWorkflow: async (id) => {
    await repo.removeWorkflow(id);
    set((state) => ({ workflows: state.workflows.filter((w) => w.id !== id) }));
  },

  updateWorkflowRuntime: async (workflowId, patch) => {
    const workflow = get().workflows.find((w) => w.id === workflowId);
    if (!workflow) return null;
    const updated: Workflow = {
      ...workflow,
      runtime: { ...(workflow.runtime || {}), ...patch },
    };
    await repo.putWorkflow(updated);
    set((state) => ({ workflows: state.workflows.map((w) => (w.id === workflowId ? updated : w)) }));
    return updated;
  },

  deleteHookProfile: async (id) => {
    await repo.removeHookProfile(id);
    set((state) => ({
      hookProfiles: state.hookProfiles.filter((p) => p.id !== id),
      tasks: state.tasks.map((t) => (t.hookProfileId === id ? { ...t, hookProfileId: undefined } : t)),
    }));
  },

  saveSettings: async (settings) => {
    const merged = repo.normalizeSettings({ ...get().settings, ...settings });
    await repo.putSettings(merged);
    set({ settings: merged });
    return merged;
  },

  addBackupRecord: async (record) => {
    await repo.putBackupRecord(record);
    set((state) => ({ backupRecords: [...state.backupRecords, record] }));
  },

  deleteBackupRecord: async (id) => {
    await repo.removeBackupRecord(id);
    set((state) => ({ backupRecords: state.backupRecords.filter((r) => r.id !== id) }));
  },

  addRunHistory: async (record) => {
    await repo.putRunHistory(record);
    set((state) => ({
      runHistory: [record, ...state.runHistory.filter((r) => r.runId !== record.runId)],
    }));
  },

  deleteRunHistory: async (runId) => {
    await repo.removeRunHistory(runId);
    set((state) => ({ runHistory: state.runHistory.filter((r) => r.runId !== runId) }));
  },

  clearRunHistory: async () => {
    await repo.clearRunHistory();
    set({ runHistory: [] });
  },

  addWorkflowRunHistory: async (record) => {
    await repo.putWorkflowRunHistory(record);
    set((state) => ({
      workflowRunHistory: [record, ...state.workflowRunHistory.filter((r) => r.runId !== record.runId)],
    }));
  },

  deleteWorkflowRunHistory: async (runId) => {
    await repo.removeWorkflowRunHistory(runId);
    set((state) => ({ workflowRunHistory: state.workflowRunHistory.filter((r) => r.runId !== runId) }));
  },

  clearWorkflowRunHistory: async () => {
    await repo.clearWorkflowRunHistory();
    set({ workflowRunHistory: [] });
  },

  clearAllData: async () => {
    await repo.clearAllData();
    set({
      projects: [],
      tasks: [],
      servers: [],
      hookProfiles: [],
      workflows: [],
      settings: repo.DEFAULT_SETTINGS,
      backupRecords: [],
      runHistory: [],
      workflowRunHistory: [],
    });
  },

  resetMemory: () =>
    set({
      loaded: false,
      projects: [],
      tasks: [],
      servers: [],
      hookProfiles: [],
      workflows: [],
      settings: repo.DEFAULT_SETTINGS,
      backupRecords: [],
      runHistory: [],
      workflowRunHistory: [],
    }),
}));
