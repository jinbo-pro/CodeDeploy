import { Button, Descriptions, Modal, Space, Tag } from "antd";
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
    <Modal
      open={open}
      title={`确认${actionLabel}`}
      width={560}
      onCancel={onCancel}
      destroyOnClose
      footer={
        <Space>
          <Button onClick={onCancel}>取消</Button>
          <Button type="primary" onClick={onConfirm}>
            开始{actionLabel}
          </Button>
        </Space>
      }
    >
      <Descriptions column={1} size="small" bordered className="mt-3">
        <Descriptions.Item label="项目">{project?.name || "-"}</Descriptions.Item>
        <Descriptions.Item label="任务">
          <span className="font-medium">{task.name}</span>
          <Tag color={task.type === "java" ? "orange" : "green"} className="ml-2">
            {task.type === "java" ? "Java" : "前端"}
          </Tag>
        </Descriptions.Item>
        <Descriptions.Item label="服务器">
          {server ? `${server.name}（${server.username}@${server.host}:${server.port || 22}）` : "-"}
        </Descriptions.Item>
        <Descriptions.Item label="构建命令">
          {mode === "quick" ? (
            <span className="text-[#9a6a00]">跳过构建（使用已有产物）</span>
          ) : task.buildCommand ? (
            <code className="font-mono text-xs">{task.buildCommand}</code>
          ) : (
            "未配置（跳过构建）"
          )}
        </Descriptions.Item>
        <Descriptions.Item label="产物路径">
          <code className="font-mono text-xs">{task.artifactPath}</code>
        </Descriptions.Item>
        <Descriptions.Item label="目标路径">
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
              <span className="text-xs text-[#6b7c74]">
                重启命令：{task.restartCommand || "./restart.sh"}
                {task.elevateToRoot ? "（提权切换 root）" : ""}
              </span>
            </div>
          )}
        </Descriptions.Item>
        <Descriptions.Item label="备份方式">{BACKUP_LABELS[task.backup] || "不备份"}</Descriptions.Item>
        <Descriptions.Item label="钩子方案">{profile ? profile.name : "任务类型内置流程"}</Descriptions.Item>
      </Descriptions>
    </Modal>
  );
}
