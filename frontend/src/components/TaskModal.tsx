import { useEffect, useState } from "react";
import { ChevronDown, FileSearch, FolderOpen, Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import { newId } from "../db";
import * as bridge from "../services/bridge";
import { useDataStore } from "../stores/dataStore";
import { useRuntimeStore } from "../stores/runtimeStore";
import type { BackupMode, DeployTask, TaskType } from "../types";
import { cn } from "../lib/utils";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { confirm } from "./ui/confirm";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Field } from "./ui/field";
import { Input, InputGroup, Textarea } from "./ui/input";
import { InputNumber } from "./ui/input-number";
import { RadioOptions } from "./ui/radio-group";
import { OptionSelect } from "./ui/select";
import { Switch } from "./ui/switch";

interface TaskModalProps {
  open: boolean;
  task: DeployTask | null;
  defaultProjectId?: string;
  onCancel: () => void;
}

interface EnvRow {
  key: string;
  value: string;
}

interface TaskFormState {
  name: string;
  projectId: string;
  sort: number | undefined;
  type: TaskType;
  serverId: string;
  buildCommand: string;
  artifactPath: string;
  backup: BackupMode;
  autoCreateDir: boolean;
  hookProfileId: string | undefined;
  envList: EnvRow[];
  zipName: string;
  deployDirsText: string;
  autoExtract: boolean;
  stripComponents: number | undefined;
  remotePath: string;
  restartCommand: string;
  elevateToRoot: boolean;
}

type FormErrors = Partial<
  Record<"name" | "projectId" | "serverId" | "artifactPath" | "deployDirsText" | "remotePath", string>
>;

const FRONTEND_DEFAULTS = {
  buildCommand: "npm run build",
  artifactPath: "dist",
  zipName: "dist.tar.gz",
  deployDirsText: "",
  autoExtract: true,
  stripComponents: 1,
};

const JAVA_DEFAULTS = {
  buildCommand: "mvn clean package",
  artifactPath: "",
  remotePath: "",
  restartCommand: "./restart.sh",
  elevateToRoot: false,
};

const LAST_TASK_TYPE_KEY = "codedeploy.taskType";

function readLastTaskType(): TaskType {
  return localStorage.getItem(LAST_TASK_TYPE_KEY) === "java" ? "java" : "frontend";
}

function emptyForm(projectId: string, serverId: string, type: TaskType): TaskFormState {
  return {
    name: "",
    projectId,
    sort: undefined,
    type,
    serverId,
    buildCommand: type === "java" ? JAVA_DEFAULTS.buildCommand : FRONTEND_DEFAULTS.buildCommand,
    artifactPath: type === "java" ? JAVA_DEFAULTS.artifactPath : FRONTEND_DEFAULTS.artifactPath,
    backup: "none",
    autoCreateDir: false,
    hookProfileId: undefined,
    envList: [],
    zipName: FRONTEND_DEFAULTS.zipName,
    deployDirsText: FRONTEND_DEFAULTS.deployDirsText,
    autoExtract: true,
    stripComponents: 1,
    remotePath: type === "java" ? JAVA_DEFAULTS.remotePath : "",
    restartCommand: JAVA_DEFAULTS.restartCommand,
    elevateToRoot: false,
  };
}

export default function TaskModal({ open, task, defaultProjectId, onCancel }: TaskModalProps) {
  const projects = useDataStore((s) => s.projects);
  const servers = useDataStore((s) => s.servers);
  const hookProfiles = useDataStore((s) => s.hookProfiles);
  const saveTask = useDataStore((s) => s.saveTask);
  const setPage = useRuntimeStore((s) => s.setPage);

  const [form, setForm] = useState<TaskFormState>(() => emptyForm("", "", readLastTaskType()));
  const [errors, setErrors] = useState<FormErrors>({});
  const [saving, setSaving] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAdvancedOpen(false);
    if (task) {
      setForm({
        name: task.name,
        projectId: task.projectId,
        sort: task.sort,
        type: task.type,
        serverId: task.serverId,
        buildCommand: task.buildCommand,
        artifactPath: task.artifactPath,
        backup: task.backup || "none",
        autoCreateDir: Boolean(task.autoCreateDir),
        hookProfileId: task.hookProfileId || undefined,
        envList: Object.entries(task.env || {}).map(([key, value]) => ({ key, value })),
        ...(task.type === "frontend"
          ? {
              zipName: task.zipName || "dist.tar.gz",
              deployDirsText: (task.deployDirs || []).join("\n"),
              autoExtract: task.autoExtract !== false,
              stripComponents: Number.isFinite(Number(task.stripComponents)) ? Number(task.stripComponents) : 1,
              remotePath: "",
              restartCommand: "./restart.sh",
              elevateToRoot: false,
            }
          : {
              remotePath: task.remotePath || "",
              restartCommand: task.restartCommand || "./restart.sh",
              elevateToRoot: Boolean(task.elevateToRoot),
              zipName: "dist.tar.gz",
              deployDirsText: "",
              autoExtract: true,
              stripComponents: 1,
            }),
      });
    } else {
      setForm(emptyForm(defaultProjectId || projects[0]?.id || "", servers[0]?.id || "", readLastTaskType()));
    }
    setErrors({});
  }, [open, task, defaultProjectId, projects, servers]);

  const patch = <K extends keyof TaskFormState>(key: K, value: TaskFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (errors[key as keyof FormErrors]) {
      setErrors((prev) => ({ ...prev, [key]: undefined }));
    }
  };

  const changeType = (nextType: TaskType) => {
    if (nextType === form.type) return;
    localStorage.setItem(LAST_TASK_TYPE_KEY, nextType);
    setForm((prev) => {
      if (nextType === "java") {
        return {
          ...prev,
          type: "java",
          buildCommand: JAVA_DEFAULTS.buildCommand,
          artifactPath: JAVA_DEFAULTS.artifactPath,
          remotePath: JAVA_DEFAULTS.remotePath,
          restartCommand: JAVA_DEFAULTS.restartCommand,
          elevateToRoot: false,
        };
      }
      return {
        ...prev,
        type: "frontend",
        buildCommand: FRONTEND_DEFAULTS.buildCommand,
        artifactPath: FRONTEND_DEFAULTS.artifactPath,
        zipName: FRONTEND_DEFAULTS.zipName,
        deployDirsText: FRONTEND_DEFAULTS.deployDirsText,
        autoExtract: true,
        stripComponents: 1,
      };
    });
    setErrors({});
  };

  const pickDirectory = async () => {
    try {
      const dir = await bridge.selectDirectory("选择产物目录");
      if (dir) patch("artifactPath", dir);
    } catch (error) {
      toast.error(`选择目录失败：${bridge.errorMessage(error)}`);
    }
  };

  const pickFile = async () => {
    try {
      const filters =
        form.type === "java" ? [{ displayName: "JAR 文件 (*.jar)", pattern: "*.jar" }] : [];
      const file = await bridge.selectFile(form.type === "java" ? "选择 jar 文件" : "选择产物文件", filters);
      if (file) patch("artifactPath", file);
    } catch (error) {
      toast.error(`选择文件失败：${bridge.errorMessage(error)}`);
    }
  };

  const validate = (): FormErrors => {
    const next: FormErrors = {};
    if (!form.name.trim()) next.name = "请输入任务名称";
    if (!form.projectId) next.projectId = "请选择所属项目";
    if (!form.serverId) next.serverId = "请选择服务器";
    if (!form.artifactPath.trim()) next.artifactPath = "请填写产物路径";
    if (form.type === "frontend") {
      const dirs = form.deployDirsText
        .split(/\r?\n/)
        .map((d) => d.trim())
        .filter(Boolean);
      if (dirs.length === 0) next.deployDirsText = "请至少填写一个部署目录";
    } else if (!form.remotePath.trim()) {
      next.remotePath = "请填写远端 jar 完整路径";
    }
    return next;
  };

  const handleOk = async () => {
    const nextErrors = validate();
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    const env: Record<string, string> = {};
    for (const row of form.envList) {
      const key = row.key.trim();
      if (!key) continue;
      env[key] = row.value;
    }
    const now = Date.now();
    const base = {
      id: task?.id || newId(),
      projectId: form.projectId,
      name: form.name.trim(),
      sort: form.sort === undefined || Number.isNaN(form.sort) ? undefined : Number(form.sort),
      serverId: form.serverId,
      buildCommand: form.buildCommand.trim(),
      artifactPath: form.artifactPath.trim(),
      env: Object.keys(env).length > 0 ? env : undefined,
      backup: form.backup || "none",
      autoCreateDir: form.autoCreateDir,
      hookProfileId: form.hookProfileId || undefined,
      runtime: task?.runtime,
      createdAt: task?.createdAt || now,
      updatedAt: now,
    };
    const record: DeployTask =
      form.type === "java"
        ? {
            ...base,
            type: "java",
            remotePath: form.remotePath.trim(),
            restartCommand: form.restartCommand.trim() || "./restart.sh",
            elevateToRoot: form.elevateToRoot,
          }
        : {
            ...base,
            type: "frontend",
            zipName: form.zipName.trim() || "dist.tar.gz",
            deployDirs: form.deployDirsText
              .split(/\r?\n/)
              .map((d) => d.trim())
              .filter(Boolean),
            autoExtract: form.autoExtract,
            stripComponents: Number.isFinite(Number(form.stripComponents)) ? Number(form.stripComponents) : 1,
          };

    if (record.type === "java" && record.elevateToRoot) {
      const server = servers.find((s) => s.id === record.serverId);
      if (!server?.rootPassword) {
        confirm({
          title: "服务器未配置 root 密码",
          content: `任务「${record.name}」开启了「提权切换 root」，但所选服务器「${
            server?.name || record.serverId
          }」未配置 root 密码。请先到服务器管理完善配置后再保存。`,
          okText: "去完善",
          cancelText: "留在此处",
          onOk: () => {
            setPage("servers");
            onCancel();
          },
        });
        return;
      }
    }

    setSaving(true);
    try {
      await saveTask(record);
      toast.success(task ? "任务已更新" : "任务已添加");
      onCancel();
    } catch (error) {
      toast.error(`保存失败：${bridge.errorMessage(error)}`);
    } finally {
      setSaving(false);
    }
  };

  const selectedServer = servers.find((s) => s.id === form.serverId);
  const projectOptions = projects.map((p) => ({ label: p.name, value: p.id }));
  const serverOptions = servers.map((s) => ({
    label: `${s.name}（${s.username}@${s.host}:${s.port || 22}）`,
    value: s.id,
  }));
  const profileOptions = hookProfiles.map((p) => ({ label: p.name, value: p.id }));

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="flex max-w-[760px] flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>{task ? "编辑部署任务" : "新增部署任务"}</DialogTitle>
          <DialogDescription className="sr-only">部署任务配置</DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto pr-1 pt-1">
          <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
            <Field label="任务名称" required error={errors.name}>
              <Input
                value={form.name}
                onChange={(e) => patch("name", e.target.value)}
                placeholder="例如：生产环境部署"
                maxLength={80}
              />
            </Field>
            <Field label="所属项目" required error={errors.projectId}>
              <OptionSelect
                value={form.projectId}
                onChange={(v) => patch("projectId", v || "")}
                options={projectOptions}
                placeholder="选择项目"
              />
            </Field>
            <Field label="排序值（可选）">
              <InputNumber value={form.sort} onChange={(v) => patch("sort", v)} placeholder="数值越小越靠前，未填按名称排序" />
            </Field>
            <Field label="任务类型" required>
              <RadioOptions
                value={form.type}
                onChange={(v) => changeType(v as TaskType)}
                options={[
                  { label: "前端项目", value: "frontend" },
                  { label: "Java 项目", value: "java" },
                ]}
              />
            </Field>
          </div>

          <Field
            label="服务器"
            required
            error={errors.serverId}
            extra={
              servers.length === 0 ? (
                <span className="text-amber-700">
                  还没有服务器，
                  <button
                    type="button"
                    className="cursor-pointer text-primary underline"
                    onClick={() => {
                      onCancel();
                      setPage("servers");
                    }}
                  >
                    去添加服务器
                  </button>
                </span>
              ) : form.type === "java" && selectedServer && !selectedServer.rootPassword ? (
                <span>
                  该服务器未配置 root 密码，无法开启「提权切换 root」。
                  <button
                    type="button"
                    className="cursor-pointer text-primary underline"
                    onClick={() => {
                      onCancel();
                      setPage("servers");
                    }}
                  >
                    去完善
                  </button>
                </span>
              ) : undefined
            }
          >
            <OptionSelect
              value={form.serverId}
              onChange={(v) => patch("serverId", v || "")}
              options={serverOptions}
              placeholder="选择部署目标服务器"
            />
          </Field>

          <Field
            label="构建命令"
            extra={form.type === "java" ? "默认 mvn clean package，可按任务改写；快捷部署时跳过" : "默认 npm run build，快捷部署时跳过"}
          >
            <Input
              value={form.buildCommand}
              onChange={(e) => patch("buildCommand", e.target.value)}
              placeholder={form.type === "java" ? "mvn clean package" : "npm run build"}
            />
          </Field>
          <Field
            label="产物路径"
            required
            error={errors.artifactPath}
            extra="相对项目根目录或绝对路径；前端可填目录（自动打包 tar.gz），Java 必须为 jar 文件"
          >
            <InputGroup>
              <Input
                value={form.artifactPath}
                onChange={(e) => patch("artifactPath", e.target.value)}
                placeholder={form.type === "java" ? "例如：target/app.jar 或绝对路径" : "例如：dist"}
              />
              <Button variant="ghost" size="sm" className="rounded-none border-l border-border px-2" onClick={pickDirectory} title="选择目录">
                <FolderOpen className="size-3.5" />
              </Button>
              <Button variant="ghost" size="sm" className="rounded-none border-l border-border px-2" onClick={pickFile} title="选择文件">
                <FileSearch className="size-3.5" />
              </Button>
            </InputGroup>
          </Field>

          {form.type === "frontend" ? (
            <>
              <Field label="部署目录（每行一个）" required error={errors.deployDirsText}>
                <Textarea
                  value={form.deployDirsText}
                  onChange={(e) => patch("deployDirsText", e.target.value)}
                  rows={2}
                  placeholder={"/usr/webtool/apache-tomcat-8.5.65/webapps/web-test/dp-test/"}
                  className="font-mono text-xs"
                />
              </Field>
              <div className="grid grid-cols-3 gap-x-4 gap-y-3.5">
                <Field label="压缩包名">
                  <Input value={form.zipName} onChange={(e) => patch("zipName", e.target.value)} placeholder="dist.tar.gz" />
                </Field>
                <Field label="自动解压">
                  <div className="flex h-9 items-center">
                    <Switch checked={form.autoExtract} onCheckedChange={(v) => patch("autoExtract", v)} />
                  </div>
                </Field>
                <Field label="strip-components">
                  <InputNumber
                    value={form.stripComponents}
                    onChange={(v) => patch("stripComponents", v)}
                    min={0}
                    max={10}
                  />
                </Field>
              </div>
            </>
          ) : (
            <>
              <Field
                label="远端 jar 路径"
                required
                error={errors.remotePath}
                extra="例如：/usr/local/sky-nk/financial-office/financial-consumer-control/financial-consumer-control.jar"
              >
                <Input
                  value={form.remotePath}
                  onChange={(e) => patch("remotePath", e.target.value)}
                  placeholder="/usr/local/app/app.jar"
                  className="font-mono text-xs"
                />
              </Field>
              <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
                <Field label="重启命令" extra="在 jar 所在目录执行，默认 ./restart.sh">
                  <Input
                    value={form.restartCommand}
                    onChange={(e) => patch("restartCommand", e.target.value)}
                    placeholder="./restart.sh"
                  />
                </Field>
                <Field
                  label="提权切换 root"
                  extra="开启后通过 su root 执行重启命令；要求所选服务器已配置 root 密码"
                >
                  <div className="flex h-9 items-center">
                    <Switch checked={form.elevateToRoot} onCheckedChange={(v) => patch("elevateToRoot", v)} />
                  </div>
                </Field>
              </div>
            </>
          )}

          <Field label="备份方式">
            <RadioOptions
              value={form.backup}
              onChange={(v) => patch("backup", v as BackupMode)}
              options={[
                { label: "不备份", value: "none" },
                { label: "本地备份", value: "local" },
                { label: "远程备份", value: "remote" },
              ]}
            />
          </Field>

          <div className="rounded-lg border border-border">
            <button
              type="button"
              className="flex w-full cursor-pointer items-center justify-between gap-2 bg-transparent px-3 py-2.5 text-left"
              onClick={() => setAdvancedOpen((v) => !v)}
            >
              <span className="text-[13px] font-medium text-foreground">高级配置</span>
              <ChevronDown
                className={cn(
                  "size-4 text-muted-foreground transition-transform",
                  advancedOpen && "rotate-180",
                )}
              />
            </button>
            {advancedOpen && (
              <div className="flex flex-col gap-3.5 border-t border-border/70 px-3 py-3">
                <Field label="远程目录不存在时自动创建" extra="关闭时远程目标目录不存在将直接报错">
                  <div className="flex h-9 items-center gap-2">
                    <Checkbox
                      checked={form.autoCreateDir}
                      onCheckedChange={(v) => patch("autoCreateDir", v)}
                    />
                    <span className="text-[13px] text-foreground/80">自动创建远程目录</span>
                  </div>
                </Field>

                <Field
                  label="钩子方案"
                  extra="不选则使用任务类型内置流水线；选择方案后按方案阶段执行并替代内置流水线（构建命令仍会先执行）"
                >
                  <OptionSelect
                    value={form.hookProfileId}
                    onChange={(v) => patch("hookProfileId", v)}
                    options={profileOptions}
                    placeholder="任务类型内置流程"
                    clearable
                    clearLabel="任务类型内置流程"
                  />
                </Field>

                <div className="flex flex-col gap-2">
                  <div className="text-[12.5px] font-medium text-foreground/85">构建环境变量（可选）</div>
                  {form.envList.map((row, index) => (
                    <div key={index} className="flex items-center gap-2">
                      <Input
                        value={row.key}
                        onChange={(e) => {
                          const next = [...form.envList];
                          next[index] = { ...row, key: e.target.value };
                          patch("envList", next);
                        }}
                        placeholder="变量名，如 JAVA_HOME"
                        className="flex-1"
                      />
                      <span className="text-muted-foreground">=</span>
                      <Input
                        value={row.value}
                        onChange={(e) => {
                          const next = [...form.envList];
                          next[index] = { ...row, value: e.target.value };
                          patch("envList", next);
                        }}
                        placeholder="变量值，如 /usr/local/jdk17 或 D:\Java\jdk17"
                        className="flex-[1.6]"
                      />
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => patch("envList", form.envList.filter((_, i) => i !== index))}
                      >
                        <Minus className="size-3.5" />
                      </Button>
                    </div>
                  ))}
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-fit border-dashed"
                    onClick={() => patch("envList", [...form.envList, { key: "", value: "" }])}
                  >
                    <Plus className="size-3.5" />
                    添加环境变量
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>

        <DialogFooter className="shrink-0">
          <Button variant="outline" onClick={onCancel}>
            取消
          </Button>
          <Button onClick={handleOk} loading={saving}>
            确定
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
