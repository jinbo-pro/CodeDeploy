import { useMemo, useState } from "react";
import { AlertTriangle, CircleAlert, Play } from "lucide-react";
import { toast } from "sonner";
import {
  collectWorkflowWarnings,
  nodeSummaryText,
  restartStrategyLabel,
  validateWorkflow,
  workflowNodeTypeLabel,
} from "../constants/workflow";
import * as bridge from "../services/bridge";
import { computeWorkflowBackupVersion, startWorkflowRun } from "../services/workflow";
import { useDataStore } from "../stores/dataStore";
import type { Workflow } from "../types";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

interface WorkflowRunModalProps {
  open: boolean;
  workflow: Workflow | null;
  onCancel: () => void;
}

export default function WorkflowRunModal({ open, workflow, onCancel }: WorkflowRunModalProps) {
  const projects = useDataStore((s) => s.projects);
  const servers = useDataStore((s) => s.servers);
  const [starting, setStarting] = useState(false);

  const project = useMemo(
    () => projects.find((p) => p.id === workflow?.projectId) || null,
    [projects, workflow],
  );
  const issues = useMemo(
    () => (workflow ? validateWorkflow(workflow, project, servers) : []),
    [workflow, project, servers],
  );
  const warnings = useMemo(
    () => (workflow ? collectWorkflowWarnings(workflow, servers) : []),
    [workflow, servers],
  );
  const needsBackup = useMemo(
    () =>
      Boolean(
        workflow?.stages.some((stage) =>
          stage.nodes.some((node) => node.enabled !== false && node.type === "deploy" && node.backup !== "none"),
        ),
      ),
    [workflow],
  );
  const backupVersion = useMemo(
    () => (workflow && needsBackup ? computeWorkflowBackupVersion(workflow) : ""),
    [workflow, needsBackup],
  );
  const serverName = (id: string) => {
    const server = servers.find((s) => s.id === id);
    return server ? `${server.name}（${server.host}:${server.port || 22}）` : "已删除的服务器";
  };

  const handleStart = async () => {
    if (!workflow) return;
    setStarting(true);
    try {
      await startWorkflowRun(workflow.id);
      toast.success(`工作流「${workflow.name}」已启动`);
      onCancel();
    } catch (error) {
      toast.error(`启动失败：${bridge.errorMessage(error)}`);
    } finally {
      setStarting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="flex max-h-[88vh] w-[min(680px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0">
        <div className="shrink-0 border-b border-border px-6 py-4 pr-12">
          <DialogHeader>
            <DialogTitle className="text-[15px]">运行工作流</DialogTitle>
            <DialogDescription>确认阶段、节点与目标服务器配置后开始执行。</DialogDescription>
          </DialogHeader>
        </div>

        {workflow && (
          <div className="min-h-0 flex-1 space-y-3 overflow-auto px-6 py-4">
            <div className="rounded-lg border border-border bg-muted/30 px-3 py-2.5 text-[12.5px] leading-6 text-foreground/85">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-foreground">{workflow.name}</span>
                <Badge variant="outline">项目：{project?.name || "未知项目"}</Badge>
                <Badge variant="muted">并行度 {workflow.concurrency || 3}</Badge>
                <Badge variant={workflow.failFast ? "destructive" : "muted"}>
                  {workflow.failFast ? "失败即中断" : "失败后继续"}
                </Badge>
                {backupVersion && <Badge variant="info">备份版本 {backupVersion}</Badge>}
              </div>
              {workflow.description && <div className="mt-1 text-muted-foreground">{workflow.description}</div>}
            </div>

            {workflow.stages.map((stage, stageIndex) => {
              const nodes = stage.nodes.filter((node) => node.enabled !== false);
              return (
                <div key={stage.id} className="rounded-lg border border-border">
                  <div className="flex items-center gap-2 border-b border-border/70 bg-muted/20 px-3 py-2">
                    <Badge variant="secondary">阶段 {stageIndex + 1}</Badge>
                    <span className="text-[13px] font-medium text-foreground">{stage.name}</span>
                    <span className="ml-auto text-[11.5px] text-muted-foreground">{nodes.length} 个节点并行</span>
                  </div>
                  <div className="space-y-2 px-3 py-2.5">
                    {nodes.length === 0 ? (
                      <div className="text-[12.5px] text-muted-foreground">该阶段没有启用的节点</div>
                    ) : (
                      nodes.map((node) => (
                        <div key={node.id} className="text-[12.5px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant="muted">{workflowNodeTypeLabel(node.type)}</Badge>
                            <span className="font-medium text-foreground">{node.name || "未命名节点"}</span>
                            {node.type === "deploy" && (
                              <span className="text-muted-foreground">
                                {node.skipRestart ? "仅上传" : `策略：${restartStrategyLabel(node.restartStrategy)}`}
                              </span>
                            )}
                            {(node.type === "command" || node.type === "notify") && node.runOn && node.runOn !== "success" && (
                              <Badge variant="warning">{node.runOn === "failure" ? "失败时执行" : "总是执行"}</Badge>
                            )}
                          </div>
                          <div className="mt-0.5 break-all text-muted-foreground">
                            {nodeSummaryText(node, servers)}
                          </div>
                          {node.type === "deploy" && node.servers.length > 0 && (
                            <div className="mt-1 space-y-1 rounded-md bg-muted/40 px-2 py-1.5">
                              {node.servers.map((target, index) => (
                                <div key={`${node.id}-${index}`} className="flex flex-wrap items-center gap-2 text-[11.5px]">
                                  <span className="text-muted-foreground">{index + 1}.</span>
                                  <span className="font-medium text-foreground">{serverName(target.serverId)}</span>
                                  <span className="break-all text-muted-foreground">→ {target.remotePath || "未填写远端路径"}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            })}

            {issues.length > 0 && (
              <div className="flex items-start gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-3 py-2 text-[12.5px] leading-relaxed text-destructive">
                <CircleAlert className="mt-0.5 size-4 shrink-0" />
                <div className="space-y-0.5">
                  <div className="font-medium">存在配置问题，无法运行：</div>
                  {issues.map((issue, index) => (
                    <div key={`${issue.key}-${index}`}>· {issue.message}</div>
                  ))}
                </div>
              </div>
            )}
            {warnings.length > 0 && (
              <div className="flex items-start gap-2 rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 text-[12.5px] leading-relaxed text-amber-800 dark:bg-amber-950/30">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <div className="space-y-0.5">
                  {warnings.map((warning, index) => (
                    <div key={index}>· {warning}</div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex shrink-0 justify-end gap-2 border-t border-border px-6 py-3">
          <Button variant="outline" onClick={onCancel} disabled={starting}>
            取消
          </Button>
          <Button onClick={handleStart} loading={starting} disabled={!workflow || issues.length > 0}>
            <Play className="size-3.5" />
            开始运行
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
