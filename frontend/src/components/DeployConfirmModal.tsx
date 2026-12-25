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
import { useDataStore } from "../stores/dataStore";
import type { DeployTask } from "../types";

interface DeployConfirmModalProps {
  open: boolean;
  task: DeployTask | null;
  mode: "deploy" | "quick";
  onCancel: () => void;
  onConfirm: () => void;
}

const BACKUP_LABELS: Record<string, string> = {
  none: "不备份",
  local: "本地备份",
  remote: "远程备份",
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[92px_1fr] gap-3 border-b border-border/70 px-3 py-2 text-[13px] last:border-b-0">
      <div className="text-muted-foreground">{label}</div>
      <div className="min-w-0 break-all text-foreground">{children}</div>
    </div>
  );
}

export default function DeployConfirmModal({ open, task, mode, onCancel, onConfirm }: DeployConfirmModalProps) {
  const projects = useDataStore((s) => s.projects);
  const servers = useDataStore((s) => s.servers);
  const hookProfiles = useDataStore((s) => s.hookProfiles);

  if (!task) return null;
  const project = projects.find((p) => p.id === task.projectId);
  const server = servers.find((s) => s.id === task.serverId);
  const profile = task.hookProfileId ? hookProfiles.find((p) => p.id === task.hookProfileId) : null;
  const actionLabel = mode === "quick" ? "快捷部署（跳过构建）" : "部署";

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="max-w-[560px]">
        <DialogHeader>
          <DialogTitle>确认{actionLabel}</DialogTitle>
          <DialogDescription className="sr-only">部署任务确认</DialogDescription>
        </DialogHeader>

        <div className="overflow-hidden rounded-lg border border-border">
          <Row label="项目">{project?.name || "-"}</Row>
          <Row label="任务">
            <span className="font-medium">{task.name}</span>
            <Badge variant={task.type === "java" ? "warning" : "success"} className="ml-2">
              {task.type === "java" ? "Java" : "前端"}
            </Badge>
          </Row>
          <Row label="服务器">
            {server ? `${server.name}（${server.username}@${server.host}:${server.port || 22}）` : "-"}
          </Row>
          <Row label="构建命令">
            {mode === "quick" ? (
              <span className="text-amber-700">跳过构建（使用已有产物）</span>
            ) : task.buildCommand ? (
              <code className="font-mono text-xs">{task.buildCommand}</code>
            ) : (
              "未配置（跳过构建）"
            )}
          </Row>
          <Row label="产物路径">
            <code className="font-mono text-xs">{task.artifactPath}</code>
          </Row>
          <Row label="目标路径">
            {task.type === "frontend" ? (
              task.deployDirs.length > 0 ? (
                <div className="flex flex-col gap-0.5">
                  {task.deployDirs.map((dir) => (
                    <code key={dir} className="font-mono text-xs">
                      {dir}
                    </code>
                  ))}
                </div>
              ) : (
                "-"
              )
            ) : (
              <div className="flex flex-col gap-0.5">
                <code className="font-mono text-xs">{task.remotePath}</code>
                <span className="text-xs text-muted-foreground">
                  重启命令：{task.restartCommand || "./restart.sh"}
                  {task.elevateToRoot ? "（提权切换 root）" : ""}
                </span>
              </div>
            )}
          </Row>
          <Row label="备份方式">{BACKUP_LABELS[task.backup] || "不备份"}</Row>
          <Row label="钩子方案">{profile ? profile.name : "任务类型内置流程"}</Row>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            取消
          </Button>
          <Button onClick={onConfirm}>开始{actionLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
