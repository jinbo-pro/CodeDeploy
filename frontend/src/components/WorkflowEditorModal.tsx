import { useEffect, useMemo, useState } from "react";
import {
  Bell,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  FileSearch,
  FolderOpen,
  Hammer,
  Plus,
  Rocket,
  Terminal,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import {
  RESTART_STRATEGIES,
  WORKFLOW_RUN_CONDITIONS,
  createNodeByType,
  createStage,
  createWorkflow,
  validateWorkflow,
  workflowNodeTypeLabel,
  type WorkflowTemplate,
  type WorkflowValidationIssue,
} from "../constants/workflow";
import * as bridge from "../services/bridge";
import { useDataStore } from "../stores/dataStore";
import type {
  BackupMode,
  DeployTask,
  RestartStrategy,
  Server,
  Workflow,
  WorkflowBuildNode,
  WorkflowCommandNode,
  WorkflowDeployNode,
  WorkflowDeployTarget,
  WorkflowNode,
  WorkflowNodeType,
  WorkflowNotifyNode,
  WorkflowRunCondition,
  WorkflowStage,
} from "../types";
import { cn } from "../lib/utils";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import { Field } from "./ui/field";
import { Input, Textarea } from "./ui/input";
import { InputNumber } from "./ui/input-number";
import { RadioOptions } from "./ui/radio-group";
import { OptionSelect } from "./ui/select";
import { Switch } from "./ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

interface WorkflowEditorModalProps {
  open: boolean;
  workflow: Workflow | null;
  defaultProjectId?: string;
  onCancel: () => void;
}

const NODE_ICONS: Record<WorkflowNodeType, LucideIcon> = {
  build: Hammer,
  deploy: Rocket,
  command: Terminal,
  notify: Bell,
};

function cloneWorkflowForEdit(src: Workflow): Workflow {
  return {
    ...src,
    stages: src.stages.map((stage) => ({
      ...stage,
      nodes: stage.nodes.map((node) =>
        node.type === "deploy"
          ? ({
              ...node,
              servers: node.servers.map((t) => ({ ...t })),
              healthCheck: node.healthCheck ? { ...node.healthCheck } : undefined,
            } as WorkflowNode)
          : ({ ...node } as WorkflowNode),
      ),
    })),
  };
}

function SwitchRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-2.5 py-2">
      <div className="min-w-0">
        <div className="text-[12.5px] text-foreground/90">{label}</div>
        {description && <div className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">{description}</div>}
      </div>
      <Switch checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

function EnvEditor({
  env,
  onChange,
}: {
  env?: Record<string, string>;
  onChange: (env: Record<string, string> | undefined) => void;
}) {
  const [rows, setRows] = useState<Array<{ key: string; value: string }>>(() =>
    Object.entries(env || {}).map(([key, value]) => ({ key, value })),
  );

  const apply = (next: Array<{ key: string; value: string }>) => {
    setRows(next);
    const entries = next
      .filter((r) => r.key.trim() !== "")
      .map((r) => [r.key.trim(), r.value] as [string, string]);
    onChange(entries.length > 0 ? Object.fromEntries(entries) : undefined);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="text-[12.5px] font-medium text-foreground/85">构建环境变量（可选）</div>
      {rows.map((row, index) => (
        <div key={index} className="flex items-center gap-2">
          <Input
            value={row.key}
            onChange={(e) => {
              const next = [...rows];
              next[index] = { ...row, key: e.target.value };
              apply(next);
            }}
            placeholder="变量名，如 JAVA_HOME"
            className="h-8 flex-1 text-[12.5px]"
          />
          <span className="text-muted-foreground">=</span>
          <Input
            value={row.value}
            onChange={(e) => {
              const next = [...rows];
              next[index] = { ...row, value: e.target.value };
              apply(next);
            }}
            placeholder="变量值"
            className="h-8 flex-[1.6] text-[12.5px]"
          />
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => apply(rows.filter((_, i) => i !== index))}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      ))}
      <Button
        variant="outline"
        size="sm"
        className="w-fit border-dashed"
        onClick={() => setRows([...rows, { key: "", value: "" }])}
      >
        <Plus className="size-3.5" />
        添加环境变量
      </Button>
    </div>
  );
}

function BuildNodeForm({
  node,
  onChange,
}: {
  node: WorkflowBuildNode;
  onChange: (patch: Partial<WorkflowBuildNode>) => void;
}) {
  return (
    <div className="space-y-3">
      <Field
        label="构建命令"
        required
        extra="在项目目录（或指定工作目录）中执行；支持多行命令，一次构建供后续多个部署节点共享产物。"
      >
        <Textarea
          value={node.command}
          onChange={(e) => onChange({ command: e.target.value })}
          placeholder="例如：mvn clean package -DskipTests"
          className="min-h-[76px] font-mono text-[12.5px]"
          rows={3}
        />
      </Field>
      <Field label="工作目录（可选）" extra="相对项目根目录，留空则使用项目根目录。">
        <Input
          value={node.cwd || ""}
          onChange={(e) => onChange({ cwd: e.target.value })}
          placeholder="例如：backend 或留空"
          className="h-8 text-[12.5px]"
        />
      </Field>
      <EnvEditor key={node.id} env={node.env} onChange={(env) => onChange({ env })} />
    </div>
  );
}

function CommandNodeForm({
  node,
  servers,
  onChange,
}: {
  node: WorkflowCommandNode;
  servers: Server[];
  onChange: (patch: Partial<WorkflowCommandNode>) => void;
}) {
  const toggleServer = (id: string, checked: boolean) => {
    const next = checked ? Array.from(new Set([...node.servers, id])) : node.servers.filter((s) => s !== id);
    onChange({ servers: next });
  };
  return (
    <div className="space-y-3">
      <Field label="执行位置">
        <RadioOptions
          value={node.target}
          onChange={(v) => onChange({ target: v === "remote" ? "remote" : "local" })}
          options={[
            { value: "local", label: "本地执行", description: "在项目目录或工作目录执行命令" },
            { value: "remote", label: "远程执行", description: "在指定服务器上执行命令" },
          ]}
        />
      </Field>
      <Field label="命令" required>
        <Textarea
          value={node.command}
          onChange={(e) => onChange({ command: e.target.value })}
          placeholder={node.target === "remote" ? "例如：docker compose restart api" : "例如：npm run lint"}
          className="min-h-[70px] font-mono text-[12.5px]"
          rows={2}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="工作目录（可选）" className="sm:col-span-2">
          <Input
            value={node.cwd || ""}
            onChange={(e) => onChange({ cwd: e.target.value })}
            placeholder={node.target === "remote" ? "远端目录，如 /opt/app" : "相对项目目录或绝对路径"}
            className="h-8 text-[12.5px]"
          />
        </Field>
        <Field label="超时（毫秒，可选）">
          <InputNumber
            value={node.timeoutMs}
            min={0}
            onChange={(v) => onChange({ timeoutMs: v })}
            placeholder="留空默认 30 分钟"
            className="h-8 text-[12.5px]"
          />
        </Field>
      </div>
      {node.target === "remote" && (
        <Field label="目标服务器" required extra="命令将按勾选顺序逐台执行。">
          {servers.length === 0 ? (
            <div className="text-[12.5px] text-muted-foreground">尚未配置服务器，请先前往「服务器管理」新增。</div>
          ) : (
            <div className="grid gap-1.5 sm:grid-cols-2">
              {servers.map((server) => {
                const checked = node.servers.includes(server.id);
                return (
                  <label
                    key={server.id}
                    className="flex cursor-pointer items-center gap-2 rounded-md border border-border/60 px-2.5 py-1.5 text-[12.5px]"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => toggleServer(server.id, e.target.checked)}
                      className="size-3.5 accent-primary"
                    />
                    <span className="truncate">
                      {server.name}（{server.host}:{server.port || 22}）
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </Field>
      )}
      <Field label="执行条件" extra="失败时 / 总是在前序阶段失败后仍会补跑。">
        <RadioOptions
          value={node.runOn || "success"}
          onChange={(v) => onChange({ runOn: v as WorkflowRunCondition })}
          options={WORKFLOW_RUN_CONDITIONS.map((c) => ({ value: c.value, label: c.label, description: c.description }))}
        />
      </Field>
    </div>
  );
}

function NotifyNodeForm({
  node,
  onChange,
}: {
  node: WorkflowNotifyNode;
  onChange: (patch: Partial<WorkflowNotifyNode>) => void;
}) {
  return (
    <div className="space-y-3">
      <Field label="通知标题（可选）" extra="留空使用默认标题「CodeDeploy · 工作流通知」。">
        <Input
          value={node.title || ""}
          onChange={(e) => onChange({ title: e.target.value })}
          placeholder="例如：CodeDeploy · 发布完成"
          className="h-8 text-[12.5px]"
        />
      </Field>
      <Field label="通知内容（可选）" extra="支持变量：{{workflow.name}}、{{project.name}}、{{workflow.backupVersion}} 等。">
        <Textarea
          value={node.message || ""}
          onChange={(e) => onChange({ message: e.target.value })}
          placeholder="例如：工作流「{{workflow.name}}」已执行完成"
          className="min-h-[64px] text-[12.5px]"
          rows={2}
        />
      </Field>
      <Field label="执行条件">
        <RadioOptions
          value={node.runOn || "success"}
          onChange={(v) => onChange({ runOn: v as WorkflowRunCondition })}
          options={WORKFLOW_RUN_CONDITIONS.map((c) => ({ value: c.value, label: c.label, description: c.description }))}
        />
      </Field>
    </div>
  );
}

function DeployNodeForm({
  node,
  projectId,
  servers,
  tasks,
  onChange,
}: {
  node: WorkflowDeployNode;
  projectId: string;
  servers: Server[];
  tasks: DeployTask[];
  onChange: (patch: Partial<WorkflowDeployNode>) => void;
}) {
  const [importTaskId, setImportTaskId] = useState<string | undefined>(undefined);
  const projectTasks = tasks.filter((t) => t.projectId === projectId);
  const serverOptions = servers.map((s) => ({
    value: s.id,
    label: `${s.name}（${s.host}:${s.port || 22}）`,
  }));
  const health = node.healthCheck || { command: "", timeoutMs: 60000, attempts: 5, intervalMs: 2000 };
  const patchHealth = (patch: Partial<NonNullable<WorkflowDeployNode["healthCheck"]>>) => {
    onChange({ healthCheck: { ...health, ...patch } });
  };

  const pickArtifact = async () => {
    try {
      if (node.artifactType === "java") {
        const file = await bridge.selectFile("选择产物文件", [{ displayName: "JAR 文件", pattern: "*.jar" }]);
        if (file) onChange({ artifactPath: file });
      } else {
        const dir = await bridge.selectDirectory("选择产物目录");
        if (dir) onChange({ artifactPath: dir });
      }
    } catch (error) {
      toast.error(`选择失败：${bridge.errorMessage(error)}`);
    }
  };

  const handleImportTask = (taskId?: string) => {
    setImportTaskId(taskId);
    if (!taskId) return;
    const task = projectTasks.find((t) => t.id === taskId);
    if (!task) return;
    const defaultName = node.name === "部署服务" || !node.name.trim();
    if (task.type === "java") {
      const hasServer = servers.some((s) => s.id === task.serverId);
      onChange({
        name: defaultName ? task.name : node.name,
        artifactType: "java",
        artifactPath: task.artifactPath,
        backup: task.backup,
        autoCreateDir: task.autoCreateDir,
        restartCommand: task.restartCommand,
        elevateToRoot: task.elevateToRoot,
        servers: hasServer
          ? [{ serverId: task.serverId, remotePath: task.remotePath }]
          : node.servers,
      });
    } else {
      const targets: WorkflowDeployTarget[] = task.deployDirs
        .filter((dir) => dir.trim() !== "")
        .map((dir) => ({ serverId: task.serverId, remotePath: dir }));
      onChange({
        name: defaultName ? task.name : node.name,
        artifactType: "frontend",
        artifactPath: task.artifactPath,
        backup: task.backup,
        autoCreateDir: task.autoCreateDir,
        skipRestart: true,
        zipName: task.zipName,
        autoExtract: task.autoExtract,
        stripComponents: task.stripComponents,
        servers: targets.length > 0 ? targets : node.servers,
      });
    }
    toast.success(`已从任务「${task.name}」导入配置`);
  };

  const setTarget = (index: number, patch: Partial<WorkflowDeployTarget>) => {
    onChange({ servers: node.servers.map((t, i) => (i === index ? { ...t, ...patch } : t)) });
  };
  const moveTarget = (index: number, delta: number) => {
    const next = [...node.servers];
    const target = next[index + delta];
    if (!target) return;
    next[index + delta] = next[index];
    next[index] = target;
    onChange({ servers: next });
  };
  const removeTarget = (index: number) => {
    onChange({ servers: node.servers.filter((_, i) => i !== index) });
  };
  const addTarget = () => {
    if (servers.length === 0) return;
    const existing = new Set(node.servers.map((t) => t.serverId));
    const nextServer = servers.find((s) => !existing.has(s.id)) || servers[0];
    onChange({ servers: [...node.servers, { serverId: nextServer.id, remotePath: "" }] });
  };

  return (
    <div className="space-y-3">
      {projectTasks.length > 0 && (
        <Field label="从已有部署任务导入配置（可选）" extra="快速套用已有任务的产物、服务器与重启配置，导入后仍可修改。">
          <OptionSelect
            value={importTaskId}
            onChange={handleImportTask}
            clearable
            clearLabel="不导入"
            options={projectTasks.map((t) => ({
              value: t.id,
              label: `${t.name}（${t.type === "java" ? "Java" : "前端"}）`,
            }))}
            placeholder="选择一个部署任务..."
            className="h-8 text-[12.5px]"
          />
        </Field>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="产物类型">
          <RadioOptions
            value={node.artifactType}
            onChange={(v) => onChange({ artifactType: v === "frontend" ? "frontend" : "java" })}
            options={[
              { value: "java", label: "Java（jar 文件）" },
              { value: "frontend", label: "前端（目录 / 压缩包）" },
            ]}
          />
        </Field>
        <Field
          label="产物路径"
          required
          extra={
            node.artifactType === "java"
              ? "相对项目根目录的 jar 路径，如 order-service/target/order-service.jar"
              : "相对项目根目录的目录或文件，如 dist"
          }
        >
          <div className="flex items-center gap-1.5">
            <Input
              value={node.artifactPath}
              onChange={(e) => onChange({ artifactPath: e.target.value })}
              placeholder={node.artifactType === "java" ? "order-service/target/order-service.jar" : "dist"}
              className="h-8 flex-1 text-[12.5px]"
            />
            <Button variant="outline" size="icon-sm" onClick={pickArtifact} title="选择产物">
              {node.artifactType === "java" ? <FileSearch className="size-3.5" /> : <FolderOpen className="size-3.5" />}
            </Button>
          </div>
        </Field>
      </div>

      <Field
        label="目标服务器与远端路径"
        required
        extra="行顺序即滚动重启顺序；每台服务器可配置不同的远端路径（支持变量 {{server.host}} 等）。"
      >
        <div className="space-y-1.5">
          {node.servers.length === 0 && (
            <div className="rounded-md border border-dashed border-border px-2.5 py-2 text-[12px] text-muted-foreground">
              {servers.length === 0
                ? "尚未配置服务器，请先前往「服务器管理」新增。"
                : "还没有添加目标服务器，点击下方按钮添加。"}
            </div>
          )}
          {node.servers.map((target, index) => (
            <div
              key={index}
              className="flex flex-col gap-1.5 rounded-md border border-border/70 bg-background/40 p-2 sm:flex-row sm:items-center"
            >
              <div className="flex shrink-0 items-center gap-1.5 sm:w-[240px]">
                <span className="w-4 shrink-0 text-center text-[11px] text-muted-foreground">{index + 1}</span>
                <OptionSelect
                  value={target.serverId}
                  options={serverOptions}
                  onChange={(v) => setTarget(index, { serverId: v || "" })}
                  placeholder="选择服务器"
                  className="h-8 text-[12.5px]"
                />
              </div>
              <Input
                value={target.remotePath}
                onChange={(e) => setTarget(index, { remotePath: e.target.value })}
                placeholder={
                  node.artifactType === "java"
                    ? "该服务器远端 jar 路径，如 /opt/app/order/order.jar"
                    : "该服务器部署目录，如 /var/www/html"
                }
                className="h-8 flex-1 text-[12.5px]"
              />
              <div className="flex shrink-0 items-center gap-0.5">
                <Button variant="ghost" size="icon-sm" disabled={index === 0} onClick={() => moveTarget(index, -1)} title="上移">
                  <ChevronUp className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={index === node.servers.length - 1}
                  onClick={() => moveTarget(index, 1)}
                  title="下移"
                >
                  <ChevronDown className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => removeTarget(index)}
                  title="移除"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>
          ))}
          <Button variant="outline" size="sm" className="w-fit border-dashed" onClick={addTarget} disabled={servers.length === 0}>
            <Plus className="size-3.5" />
            添加服务器
          </Button>
        </div>
      </Field>

      {node.artifactType === "frontend" && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="压缩包名称" extra="目录产物打包后的文件名，留空为 目录名.tar.gz。">
            <Input
              value={node.zipName || ""}
              onChange={(e) => onChange({ zipName: e.target.value })}
              placeholder="dist.tar.gz"
              className="h-8 text-[12.5px]"
            />
          </Field>
          <Field label="Strip Components（解压层级）">
            <InputNumber
              value={node.stripComponents ?? 0}
              min={0}
              onChange={(v) => onChange({ stripComponents: v ?? 0 })}
              className="h-8 text-[12.5px]"
            />
          </Field>
          <div className="flex items-end">
            <SwitchRow
              label="上传后自动解压"
              checked={node.autoExtract !== false}
              onChange={(v) => onChange({ autoExtract: v })}
            />
          </div>
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        <SwitchRow
          label="仅上传，不执行重启"
          description="仅完成产物上传与替换（如前端静态资源）。"
          checked={node.skipRestart}
          onChange={(v) => onChange({ skipRestart: v })}
        />
        <SwitchRow
          label="自动创建远端目录"
          description="远端路径所在目录不存在时自动创建。"
          checked={node.autoCreateDir}
          onChange={(v) => onChange({ autoCreateDir: v })}
        />
      </div>

      {!node.skipRestart && (
        <>
          <Field label="重启命令" extra="在远端 jar 所在目录执行，默认 ./restart.sh（自动使用 bash 执行）。支持变量。">
            <Input
              value={node.restartCommand}
              onChange={(e) => onChange({ restartCommand: e.target.value })}
              placeholder="./restart.sh"
              className="h-8 text-[12.5px]"
            />
          </Field>

          <SwitchRow
            label="提权切换 root 执行重启"
            description="服务器登录用户不是 root 时，需要服务器已配置 root 密码。"
            checked={node.elevateToRoot}
            onChange={(v) => onChange({ elevateToRoot: v })}
          />

          <Field label="重启策略" required>
            <RadioOptions
              vertical
              value={node.restartStrategy}
              onChange={(v) => onChange({ restartStrategy: v as RestartStrategy })}
              options={RESTART_STRATEGIES.map((s) => ({
                value: s.value,
                label: s.label,
                description: s.description,
              }))}
            />
          </Field>

          <div className="rounded-lg border border-border/70 p-3">
            <div className="mb-2 text-[12.5px] font-medium text-foreground/85">健康检查</div>
            <div className="space-y-2.5">
              <Field
                label="健康检查命令"
                extra="退出码为 0 视为健康；推荐配置。留空则仅以重启命令退出码判断是否成功。"
              >
                <Textarea
                  value={health.command || ""}
                  onChange={(e) => patchHealth({ command: e.target.value })}
                  placeholder="例如：curl -sf http://127.0.0.1:8080/actuator/health"
                  className="min-h-[56px] font-mono text-[12.5px]"
                  rows={2}
                />
              </Field>
              <div className="grid gap-2 sm:grid-cols-3">
                <Field label="单次超时（毫秒）">
                  <InputNumber
                    value={health.timeoutMs}
                    min={1000}
                    step={1000}
                    onChange={(v) => patchHealth({ timeoutMs: v })}
                    placeholder="60000"
                    className="h-8 text-[12.5px]"
                  />
                </Field>
                <Field label="最大尝试次数" extra="含首次检查。">
                  <InputNumber
                    value={health.attempts}
                    min={1}
                    onChange={(v) => patchHealth({ attempts: v })}
                    placeholder="5"
                    className="h-8 text-[12.5px]"
                  />
                </Field>
                <Field label="重试间隔（毫秒）">
                  <InputNumber
                    value={health.intervalMs}
                    min={0}
                    step={500}
                    onChange={(v) => patchHealth({ intervalMs: v })}
                    placeholder="2000"
                    className="h-8 text-[12.5px]"
                  />
                </Field>
              </div>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Field label="备份方式">
                <RadioOptions
                  value={node.backup}
                  onChange={(v) => onChange({ backup: v as BackupMode })}
                  options={[
                    { value: "none", label: "不备份" },
                    { value: "local", label: "本地备份" },
                    { value: "remote", label: "远程备份" },
                  ]}
                />
              </Field>
            </div>
            <SwitchRow
              label="失败自动回滚（可选）"
              description="仅 Java 产物 + 远程备份 + 滚动·全部通过策略生效：失败时恢复备份并重启旧版本。"
              checked={Boolean(node.autoRollback)}
              onChange={(v) => onChange({ autoRollback: v })}
            />
          </div>
        </>
      )}

      {node.skipRestart && (
        <Field label="备份方式">
          <RadioOptions
            value={node.backup}
            onChange={(v) => onChange({ backup: v as BackupMode })}
            options={[
              { value: "none", label: "不备份" },
              { value: "local", label: "本地备份" },
              { value: "remote", label: "远程备份" },
            ]}
          />
        </Field>
      )}
    </div>
  );
}

export default function WorkflowEditorModal({
  open,
  workflow,
  defaultProjectId,
  onCancel,
}: WorkflowEditorModalProps) {
  const projects = useDataStore((s) => s.projects);
  const servers = useDataStore((s) => s.servers);
  const tasks = useDataStore((s) => s.tasks);
  const saveWorkflow = useDataStore((s) => s.saveWorkflow);

  const [form, setForm] = useState<Workflow>(() => createWorkflow("java-cluster", defaultProjectId || "", ""));
  const [template, setTemplate] = useState<WorkflowTemplate>("java-cluster");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState("basic");
  const isNew = !workflow;

  useEffect(() => {
    if (!open) return;
    if (workflow) {
      setForm(cloneWorkflowForEdit(workflow));
    } else {
      const pid = defaultProjectId || useDataStore.getState().projects[0]?.id || "";
      setForm(createWorkflow("java-cluster", pid, ""));
      setTemplate("java-cluster");
    }
    setCollapsed({});
    setActiveTab("basic");
  }, [open, workflow, defaultProjectId]);

  const project = useMemo(() => projects.find((p) => p.id === form.projectId) || null, [projects, form.projectId]);
  const issues = useMemo(() => validateWorkflow(form, project, servers), [form, project, servers]);
  const globalIssues = useMemo(() => issues.filter((i) => !i.nodeId), [issues]);

  const patch = (partial: Partial<Workflow>) => setForm((prev) => ({ ...prev, ...partial }));

  const updateStage = (stageIndex: number, updater: (stage: WorkflowStage) => WorkflowStage) => {
    setForm((prev) => ({
      ...prev,
      stages: prev.stages.map((stage, i) => (i === stageIndex ? updater(stage) : stage)),
    }));
  };

  const updateNode = (
    stageIndex: number,
    nodeId: string,
    updater: Partial<WorkflowNode> | ((node: WorkflowNode) => WorkflowNode),
  ) => {
    updateStage(stageIndex, (stage) => ({
      ...stage,
      nodes: stage.nodes.map((node) => {
        if (node.id !== nodeId) return node;
        if (typeof updater === "function") return updater(node);
        return { ...node, ...updater } as WorkflowNode;
      }),
    }));
  };

  const addStage = () => {
    const stage = createStage(`阶段 ${form.stages.length + 1}`);
    setForm((prev) => ({ ...prev, stages: [...prev.stages, stage] }));
    setActiveTab(stage.id);
  };

  const moveStage = (index: number, delta: number) => {
    setForm((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.stages.length) return prev;
      const stages = [...prev.stages];
      [stages[index], stages[target]] = [stages[target], stages[index]];
      return { ...prev, stages };
    });
  };

  const removeStage = (index: number) => {
    const removing = form.stages[index];
    const remaining = form.stages.filter((_, i) => i !== index);
    setForm((prev) => ({ ...prev, stages: prev.stages.filter((_, i) => i !== index) }));
    if (removing && activeTab === removing.id) {
      const fallback = remaining[index - 1] || remaining[index];
      setActiveTab(fallback ? fallback.id : "basic");
    }
  };

  const addNode = (stageIndex: number, type: WorkflowNodeType) => {
    const node = createNodeByType(type);
    updateStage(stageIndex, (stage) => ({ ...stage, nodes: [...stage.nodes, node] }));
    setCollapsed((prev) => ({ ...prev, [node.id]: false }));
  };

  const removeNode = (stageIndex: number, nodeId: string) => {
    updateStage(stageIndex, (stage) => ({ ...stage, nodes: stage.nodes.filter((n) => n.id !== nodeId) }));
  };

  const duplicateNode = (stageIndex: number, nodeId: string) => {
    updateStage(stageIndex, (stage) => {
      const index = stage.nodes.findIndex((n) => n.id === nodeId);
      if (index < 0) return stage;
      const source = stage.nodes[index];
      const copy = {
        ...source,
        id: `${source.id.slice(0, 8)}-copy-${Math.random().toString(16).slice(2, 8)}`,
        name: `${source.name} 副本`,
        ...(source.type === "deploy"
          ? { servers: source.servers.map((t) => ({ ...t })), healthCheck: source.healthCheck ? { ...source.healthCheck } : undefined }
          : {}),
      } as WorkflowNode;
      const nodes = [...stage.nodes];
      nodes.splice(index + 1, 0, copy);
      return { ...stage, nodes };
    });
  };

  const moveNode = (stageIndex: number, nodeIndex: number, delta: number) => {
    updateStage(stageIndex, (stage) => {
      const target = nodeIndex + delta;
      if (target < 0 || target >= stage.nodes.length) return stage;
      const nodes = [...stage.nodes];
      [nodes[nodeIndex], nodes[target]] = [nodes[target], nodes[nodeIndex]];
      return { ...stage, nodes };
    });
  };

  const handleTemplateChange = (value?: string) => {
    const next = (value as WorkflowTemplate) || "blank";
    setTemplate(next);
    setForm((prev) => ({ ...prev, stages: createWorkflow(next, prev.projectId, prev.name).stages }));
    setCollapsed({});
    setActiveTab("basic");
  };

  const handleSave = async () => {
    if (issues.length > 0) {
      toast.error("请先修复校验问题后再保存");
      return;
    }
    setSaving(true);
    try {
      const now = Date.now();
      const record: Workflow = {
        ...form,
        name: form.name.trim(),
        stages: form.stages.map((stage) => ({
          ...stage,
          name: stage.name.trim() || "未命名阶段",
          nodes: stage.nodes.map((node) => ({ ...node, name: node.name.trim() || workflowNodeTypeLabel(node.type) })),
        })),
        createdAt: form.createdAt || now,
        updatedAt: now,
      };
      await saveWorkflow(record);
      toast.success(isNew ? "工作流已创建" : "工作流已保存");
      onCancel();
    } catch (error) {
      toast.error(`保存失败：${bridge.errorMessage(error)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="flex max-h-[90vh] w-[min(920px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0">
        <div className="shrink-0 border-b border-border px-6 py-4 pr-12">
          <DialogHeader>
            <DialogTitle className="text-[16px]">{isNew ? "新建工作流" : "编辑工作流"}</DialogTitle>
            <DialogDescription>
              按阶段编排构建与部署节点：阶段间串行执行，阶段内节点并行执行；部署节点支持三种集群重启策略。
            </DialogDescription>
          </DialogHeader>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center gap-2 border-b border-border px-6 py-2.5">
            <TabsList className="h-9 max-w-full flex-1 justify-start overflow-x-auto">
              <TabsTrigger value="basic">
                基本信息
                {issues.some((i) => !i.stageId) && (
                  <span
                    className="ml-0.5 inline-block size-1.5 rounded-full bg-destructive"
                    title="基本信息存在校验未通过项"
                  />
                )}
              </TabsTrigger>
              {form.stages.map((stage, stageIndex) => {
                const stageIssueCount = issues.filter((i) => i.stageId === stage.id).length;
                return (
                  <TabsTrigger key={stage.id} value={stage.id} className="shrink-0">
                    {stageIndex + 1} {stage.name.trim() || `阶段 ${stageIndex + 1}`}
                    {stageIssueCount > 0 && (
                      <span
                        className="ml-0.5 inline-block size-1.5 rounded-full bg-destructive"
                        title={`该阶段有 ${stageIssueCount} 项校验未通过`}
                      />
                    )}
                  </TabsTrigger>
                );
              })}
            </TabsList>
            <Button variant="outline" size="sm" className="shrink-0" onClick={addStage}>
              <Plus className="size-3.5" />
              添加阶段
            </Button>
          </div>

          <div className="min-h-0 flex-1 overflow-auto px-6 py-4">
            <TabsContent value="basic" className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="工作流名称" required>
                  <Input
                    value={form.name}
                    onChange={(e) => patch({ name: e.target.value })}
                    placeholder="例如：订单系统集群发布"
                    className="h-9 text-[13px]"
                    autoFocus
                  />
                </Field>
                <Field label="所属项目" required>
                  <OptionSelect
                    value={form.projectId}
                    onChange={(v) => patch({ projectId: v || "" })}
                    options={projects.map((p) => ({ value: p.id, label: p.name }))}
                    placeholder="选择项目"
                  />
                </Field>
              </div>

              <Field label="描述（可选）">
                <Input
                  value={form.description || ""}
                  onChange={(e) => patch({ description: e.target.value || undefined })}
                  placeholder="简要说明工作流用途"
                  className="h-8 text-[12.5px]"
                />
              </Field>

              <div className="grid gap-3 sm:grid-cols-3">
                {isNew ? (
                  <Field label="模板">
                    <OptionSelect
                      value={template}
                      onChange={handleTemplateChange}
                      options={[
                        { value: "java-cluster", label: "Java 集群部署模板" },
                        { value: "blank", label: "空白模板" },
                      ]}
                    />
                  </Field>
                ) : (
                  <Field label="排序值（可选）" extra="数值越小越靠前">
                    <InputNumber
                      value={form.sort}
                      onChange={(v) => patch({ sort: v })}
                      placeholder="留空按名称排序"
                      className="h-9 text-[13px]"
                    />
                  </Field>
                )}
                <Field label="并行度" extra="阶段内节点 / 上传 / 批量重启的并发上限（1~20）">
                  <InputNumber
                    value={form.concurrency}
                    min={1}
                    max={20}
                    onChange={(v) => patch({ concurrency: v ?? 3 })}
                    className="h-9 text-[13px]"
                  />
                </Field>
                <Field label="失败策略">
                  <RadioOptions
                    value={form.failFast ? "failFast" : "continue"}
                    onChange={(v) => patch({ failFast: v === "failFast" })}
                    options={[
                      { value: "failFast", label: "失败即中断" },
                      { value: "continue", label: "失败后继续" },
                    ]}
                  />
                </Field>
              </div>
              {isNew && (
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="排序值（可选）" extra="数值越小越靠前">
                    <InputNumber
                      value={form.sort}
                      onChange={(v) => patch({ sort: v })}
                      placeholder="留空按名称排序"
                      className="h-9 text-[13px]"
                    />
                  </Field>
                </div>
              )}

              {globalIssues.length > 0 && (
                <div className="rounded-md border border-destructive/25 bg-destructive/5 px-3 py-2 text-[12.5px] leading-relaxed text-destructive">
                  {globalIssues.map((issue: WorkflowValidationIssue, index) => (
                    <div key={`${issue.key}-${index}`}>· {issue.message}</div>
                  ))}
                </div>
              )}

              <div className="rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
                可用变量：
                <code className="mx-1 rounded bg-muted px-1">{"{{project.path}}"}</code>
                <code className="mx-1 rounded bg-muted px-1">{"{{project.name}}"}</code>
                <code className="mx-1 rounded bg-muted px-1">{"{{workflow.name}}"}</code>
                <code className="mx-1 rounded bg-muted px-1">{"{{workflow.backupVersion}}"}</code>
                <code className="mx-1 rounded bg-muted px-1">{"{{run.id}}"}</code>
                ；远端路径还支持
                <code className="mx-1 rounded bg-muted px-1">{"{{server.name}}"}</code>
                <code className="mx-1 rounded bg-muted px-1">{"{{server.host}}"}</code>
                <code className="mx-1 rounded bg-muted px-1">{"{{server.port}}"}</code>
                <code className="mx-1 rounded bg-muted px-1">{"{{server.username}}"}</code>。
              </div>
            </TabsContent>

            {form.stages.length === 0 && (
              <div className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-[12.5px] text-muted-foreground">
                还没有阶段，点击右上角「添加阶段」开始编排。
              </div>
            )}

            {form.stages.map((stage, stageIndex) => (
              <TabsContent key={stage.id} value={stage.id} className="mt-0 space-y-3">
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/25 px-3 py-2">
                  <Badge variant="secondary">阶段 {stageIndex + 1}</Badge>
                  <Input
                    value={stage.name}
                    onChange={(e) => updateStage(stageIndex, (s) => ({ ...s, name: e.target.value }))}
                    placeholder="阶段名称"
                    className="h-7 max-w-[240px] border-transparent bg-transparent px-1 text-[13px] font-semibold shadow-none focus-visible:ring-0"
                  />
                  <div className="ml-auto flex items-center gap-0.5">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={stageIndex === 0}
                      onClick={() => moveStage(stageIndex, -1)}
                      title="上移阶段"
                    >
                      <ChevronUp className="size-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={stageIndex === form.stages.length - 1}
                      onClick={() => moveStage(stageIndex, 1)}
                      title="下移阶段"
                    >
                      <ChevronDown className="size-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => removeStage(stageIndex)}
                      title="删除阶段"
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {stage.nodes.length === 0 && (
                    <div className="rounded-md border border-dashed border-border px-3 py-6 text-center text-[12px] text-muted-foreground">
                      该阶段还没有节点
                    </div>
                  )}
                  {stage.nodes.map((node, nodeIndex) => {
                    const isCollapsed = Boolean(collapsed[node.id]);
                    const Icon = NODE_ICONS[node.type];
                    const nodeIssues = issues.filter((i) => i.nodeId === node.id);
                    return (
                      <div
                        key={node.id}
                        className={cn(
                          "rounded-lg border bg-card",
                          node.enabled === false ? "border-border/60 opacity-65" : "border-border",
                        )}
                      >
                        <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-2">
                          <button
                            type="button"
                            className="cursor-pointer rounded p-0.5 text-muted-foreground hover:bg-accent"
                            onClick={() => setCollapsed((prev) => ({ ...prev, [node.id]: !isCollapsed }))}
                            title={isCollapsed ? "展开" : "折叠"}
                          >
                            {isCollapsed ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}
                          </button>
                          <Icon className="size-4 shrink-0 text-primary" />
                          <Badge variant="muted">{workflowNodeTypeLabel(node.type)}</Badge>
                          <Input
                            value={node.name}
                            onChange={(e) => updateNode(stageIndex, node.id, { name: e.target.value })}
                            placeholder="节点名称"
                            className="h-7 w-[170px] border-transparent bg-transparent px-1 text-[13px] font-medium shadow-none focus-visible:ring-0"
                          />
                          <div className="ml-auto flex items-center gap-1">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11.5px] text-muted-foreground">启用</span>
                              <Switch
                                checked={node.enabled !== false}
                                onCheckedChange={(v) => updateNode(stageIndex, node.id, { enabled: v })}
                              />
                            </div>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              disabled={nodeIndex === 0}
                              onClick={() => moveNode(stageIndex, nodeIndex, -1)}
                              title="上移节点"
                            >
                              <ChevronUp className="size-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              disabled={nodeIndex === stage.nodes.length - 1}
                              onClick={() => moveNode(stageIndex, nodeIndex, 1)}
                              title="下移节点"
                            >
                              <ChevronDown className="size-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => duplicateNode(stageIndex, node.id)}
                              title="复制节点"
                            >
                              <Copy className="size-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                              onClick={() => removeNode(stageIndex, node.id)}
                              title="删除节点"
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </div>
                        </div>

                        {!isCollapsed && (
                          <div className="space-y-3 border-t border-border/60 px-3 py-3">
                            {node.type === "build" && (
                              <BuildNodeForm
                                node={node}
                                onChange={(p) => updateNode(stageIndex, node.id, p as Partial<WorkflowNode>)}
                              />
                            )}
                            {node.type === "deploy" && (
                              <DeployNodeForm
                                node={node}
                                projectId={form.projectId}
                                servers={servers}
                                tasks={tasks}
                                onChange={(p) => updateNode(stageIndex, node.id, p as Partial<WorkflowNode>)}
                              />
                            )}
                            {node.type === "command" && (
                              <CommandNodeForm
                                node={node}
                                servers={servers}
                                onChange={(p) => updateNode(stageIndex, node.id, p as Partial<WorkflowNode>)}
                              />
                            )}
                            {node.type === "notify" && (
                              <NotifyNodeForm
                                node={node}
                                onChange={(p) => updateNode(stageIndex, node.id, p as Partial<WorkflowNode>)}
                              />
                            )}
                            {nodeIssues.length > 0 && (
                              <div className="rounded-md border border-destructive/25 bg-destructive/5 px-2.5 py-2 text-[12px] leading-relaxed text-destructive">
                                {nodeIssues.map((issue, index) => (
                                  <div key={`${issue.key}-${index}`}>· {issue.message}</div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  <div className="flex flex-wrap gap-2">
                    {(["build", "deploy", "command", "notify"] as WorkflowNodeType[]).map((type) => {
                      const Icon = NODE_ICONS[type];
                      return (
                        <Button
                          key={type}
                          variant="outline"
                          size="sm"
                          className="border-dashed"
                          onClick={() => addNode(stageIndex, type)}
                        >
                          <Icon className="size-3.5" />
                          {type === "build"
                            ? "构建节点"
                            : type === "deploy"
                              ? "部署服务"
                              : type === "command"
                                ? "执行命令"
                                : "通知节点"}
                        </Button>
                      );
                    })}
                  </div>
                </div>
              </TabsContent>
            ))}
          </div>
        </Tabs>

        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border px-6 py-3">
          <div className="text-[12px] text-muted-foreground">
            {issues.length > 0 ? `还有 ${issues.length} 项校验未通过` : `共 ${form.stages.length} 个阶段`}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={onCancel} disabled={saving}>
              取消
            </Button>
            <Button onClick={handleSave} loading={saving} disabled={issues.length > 0}>
              保存工作流
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
