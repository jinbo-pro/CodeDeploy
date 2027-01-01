import {
  DataService,
  DeployService,
  McpService,
  NotifyService,
  ServerService,
  SystemService,
  UpdateService,
  WorkflowService,
} from "../../bindings/codedeploy/internal/app";
import type { AppPaths, FileFilter, UpdateInfo } from "../../bindings/codedeploy/internal/app/models";
import type { Config as McpConfig, Status as McpStatus } from "../../bindings/codedeploy/internal/mcp/models";
import type {
  DeployRequest,
  DeployResult,
  HookPlan,
  HookSpec,
  SSHTarget,
  WorkflowRequest,
  WorkflowResult,
} from "../../bindings/codedeploy/internal/deploy/models";

export type {
  AppPaths,
  FileFilter,
  UpdateInfo,
  McpConfig,
  McpStatus,
  DeployRequest,
  DeployResult,
  HookPlan,
  HookSpec,
  SSHTarget,
  WorkflowRequest,
  WorkflowResult,
};

export function errorMessage(error: unknown): string {
  if (!error) return "未知错误";
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message || String(error);
  const anyError = error as { message?: string; error?: string };
  if (typeof anyError.message === "string") return anyError.message;
  if (typeof anyError.error === "string") return anyError.error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

export async function getPaths(): Promise<AppPaths> {
  return SystemService.GetPaths();
}

export async function selectDirectory(title = "选择目录"): Promise<string> {
  const result = await SystemService.SelectDirectory(title);
  return result || "";
}

export async function selectFile(title = "选择文件", filters: FileFilter[] = []): Promise<string> {
  const result = await SystemService.SelectFile(title, filters.length > 0 ? filters : null);
  return result || "";
}

export async function selectSavePath(title: string, defaultName: string): Promise<string> {
  const result = await SystemService.SelectSavePath(title, defaultName);
  return result || "";
}

export async function readTextFile(path: string): Promise<string> {
  return SystemService.ReadTextFile(path);
}

export async function writeTextFile(path: string, content: string): Promise<void> {
  await SystemService.WriteTextFile(path, content);
}

export async function openInExplorer(path: string): Promise<void> {
  await SystemService.OpenInExplorer(path);
}

export async function ensureDir(path: string): Promise<void> {
  await SystemService.EnsureDir(path);
}

export async function removeFile(path: string): Promise<void> {
  await SystemService.RemoveFile(path);
}

export async function pathKind(path: string): Promise<string> {
  return SystemService.PathKind(path);
}

export async function encryptText(plaintext: string, password: string): Promise<string> {
  return SystemService.EncryptText(plaintext, password);
}

export async function decryptText(envelopeText: string, password: string): Promise<string> {
  return SystemService.DecryptText(envelopeText, password);
}

export async function checkUpdate(currentVersion: string): Promise<UpdateInfo> {
  return UpdateService.CheckUpdate(currentVersion);
}

export async function downloadAndInstallUpdate(downloadUrl: string, assetName: string): Promise<string> {
  return UpdateService.DownloadAndInstall(downloadUrl, assetName);
}

export async function testConnection(target: SSHTarget): Promise<void> {
  await ServerService.TestConnection(target);
}

export async function runDeploy(req: DeployRequest): Promise<DeployResult> {
  return DeployService.RunDeploy(req);
}

export async function cancelDeploy(runId: string): Promise<void> {
  await DeployService.CancelDeploy(runId);
}

export async function runWorkflow(req: WorkflowRequest): Promise<WorkflowResult> {
  return WorkflowService.RunWorkflow(req);
}

export async function cancelWorkflow(runId: string): Promise<void> {
  await WorkflowService.CancelWorkflow(runId);
}

export async function notify(title: string, body: string): Promise<void> {
  await NotifyService.Notify(title, body);
}

export async function dataLoadAll(): Promise<string> {
  return DataService.LoadAll();
}

export async function dataList(store: string): Promise<string> {
  return DataService.List(store);
}

export async function dataPut(store: string, id: string, data: string): Promise<void> {
  await DataService.Put(store, id, data);
}

export async function dataDelete(store: string, id: string): Promise<void> {
  await DataService.Delete(store, id);
}

export async function dataClear(store: string): Promise<void> {
  await DataService.Clear(store);
}

export async function dataDeleteProject(id: string): Promise<void> {
  await DataService.DeleteProject(id);
}

export async function dataDeleteHookProfile(id: string): Promise<void> {
  await DataService.DeleteHookProfile(id);
}

export async function dataClearAll(): Promise<void> {
  await DataService.ClearAll();
}

export async function dataImportLegacy(
  projectsJSON: string,
  tasksJSON: string,
  serversJSON: string,
): Promise<string> {
  return DataService.ImportLegacyData(projectsJSON, tasksJSON, serversJSON);
}

export async function mcpGetStatus(): Promise<McpStatus> {
  return McpService.GetStatus();
}

export async function mcpSetEnabled(enabled: boolean): Promise<McpStatus> {
  return McpService.SetEnabled(enabled);
}

export async function mcpUpdateConfig(cfg: McpConfig): Promise<McpStatus> {
  return McpService.UpdateConfig(cfg);
}

export async function mcpRegenerateToken(): Promise<McpStatus> {
  return McpService.RegenerateToken();
}

export async function mcpRespond(payloadJSON: string): Promise<void> {
  await McpService.Respond(payloadJSON);
}

export async function mcpSetFrontendReady(): Promise<void> {
  await McpService.SetFrontendReady();
}
