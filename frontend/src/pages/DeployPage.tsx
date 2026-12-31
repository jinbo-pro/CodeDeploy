import { useEffect, useMemo, useState } from "react";
import { Copy, Pencil, Play, Plus, Rocket, Search, Server as ServerIcon, Trash2, Zap } from "lucide-react";
import { toast } from "sonner";
import BatchDeployModal from "../components/BatchDeployModal";
import DeployConfirmModal from "../components/DeployConfirmModal";
import ProjectModal from "../components/ProjectModal";
import TaskModal from "../components/TaskModal";
import { Badge, type BadgeProps } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { confirm } from "../components/ui/confirm";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Progress } from "../components/ui/progress";
import { Tip } from "../components/ui/tooltip";
import { newId } from "../db";
import { startSingleRun } from "../services/deploy";
import { formatDuration, formatTime, statusLabel, stepLabel } from "../services/format";
import { useDataStore } from "../stores/dataStore";
import { useRuntimeStore } from "../stores/runtimeStore";
import type { DeployTask, Project, RunState } from "../types";
import { cn } from "../lib/utils";

const ACTIVE_PROJECT_KEY = "codedeploy.activeProjectId";

const BACKUP_LABELS: Record<string, string> = {
  none: "不备份",
  local: "本地备份",
  remote: "远程备份",
};

function statusVariant(status?: string): BadgeProps["variant"] {
  switch (status) {
    case "success":
      return "success";
    case "failed":
      return "destructive";
    case "canceled":
      return "warning";
    case "running":
      return "info";
    default:
      return "muted";
  }
}

function MetaRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2 text-[12.5px] leading-5">
      <span className="w-[62px] shrink-0 text-muted-foreground/80">{label}</span>
      <span className="min-w-0 flex-1 break-all text-foreground/85">{children}</span>
    </div>
  );
}

export default function DeployPage() {
  const projects = useDataStore((s) => s.projects);
  const tasks = useDataStore((s) => s.tasks);
  const servers = useDataStore((s) => s.servers);
  const hookProfiles = useDataStore((s) => s.hookProfiles);
  const saveTask = useDataStore((s) => s.saveTask);
  const deleteTask = useDataStore((s) => s.deleteTask);
  const deleteProject = useDataStore((s) => s.deleteProject);

  const runs = useRuntimeStore((s) => s.runs);
  const runOrder = useRuntimeStore((s) => s.runOrder);
  const setPage = useRuntimeStore((s) => s.setPage);

  const [activeProjectId, setActiveProjectId] = useState<string>(() => localStorage.getItem(ACTIVE_PROJECT_KEY) || "");
  const [search, setSearch] = useState("");
  const [projectSearch, setProjectSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<DeployTask | null>(null);
  const [confirmState, setConfirmState] = useState<{ task: DeployTask; mode: "deploy" | "quick" } | null>(null);
  const [batchOpen, setBatchOpen] = useState(false);
  // 进入部署任务页时若尚未配置任何服务器，弹窗提醒前往新增。
  const [serverReminderOpen, setServerReminderOpen] = useState(() => servers.length === 0);

  const runningByTask = useMemo(() => {
    const map = new Map<string, RunState>();
    const latestByTask = new Map<string, RunState>();
    for (const runId of runOrder) {
      const run = runs[runId];
      if (!run) continue;
      latestByTask.set(run.taskId, run);
      if (run.status === "pending" || run.status === "running") {
        map.set(run.taskId, run);
      }
    }
    return { running: map, latest: latestByTask };
  }, [runs, runOrder]);

  const serverMap = useMemo(() => new Map(servers.map((s) => [s.id, s])), [servers]);
  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const profileMap = useMemo(() => new Map(hookProfiles.map((p) => [p.id, p])), [hookProfiles]);

  useEffect(() => {
    if (activeProjectId) localStorage.setItem(ACTIVE_PROJECT_KEY, activeProjectId);
    else localStorage.removeItem(ACTIVE_PROJECT_KEY);
  }, [activeProjectId]);

  // 上次选中的项目已被删除或不存在时清空选择。
  useEffect(() => {
    if (activeProjectId && !projectMap.has(activeProjectId)) {
      setActiveProjectId("");
      setSelectedIds([]);
    }
  }, [activeProjectId, projectMap]);

  // 项目数量超过 10 个时才展示项目名称筛选。
  const showProjectFilter = projects.length > 10;
  const visibleProjects = useMemo(() => {
    const sorted = [...projects].sort((a, b) => {
      const aSort = a.sort;
      const bSort = b.sort;
      const aHas = typeof aSort === "number" && Number.isFinite(aSort);
      const bHas = typeof bSort === "number" && Number.isFinite(bSort);
      if (aHas && bHas && aSort !== bSort) return (aSort as number) - (bSort as number);
      if (aHas !== bHas) return aHas ? -1 : 1;
      return a.name.localeCompare(b.name, "zh-CN");
    });
    const keyword = projectSearch.trim().toLowerCase();
    if (!showProjectFilter || !keyword) return sorted;
    return sorted.filter((p) => p.name.toLowerCase().includes(keyword));
  }, [projects, projectSearch, showProjectFilter]);

  const projectTaskCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const task of tasks) {
      counts.set(task.projectId, (counts.get(task.projectId) || 0) + 1);
    }
    return counts;
  }, [tasks]);

  const visibleTasks = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    const filtered = tasks.filter((task) => {
      if (!activeProjectId || task.projectId !== activeProjectId) return false;
      if (keyword && !task.name.toLowerCase().includes(keyword)) return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      const aSort = a.sort;
      const bSort = b.sort;
      const aHas = typeof aSort === "number" && Number.isFinite(aSort);
      const bHas = typeof bSort === "number" && Number.isFinite(bSort);
      if (aHas && bHas && aSort !== bSort) return (aSort as number) - (bSort as number);
      if (aHas !== bHas) return aHas ? -1 : 1;
      return a.name.localeCompare(b.name, "zh-CN");
    });
  }, [tasks, activeProjectId, search]);

  const activeProject = activeProjectId ? projectMap.get(activeProjectId) || null : null;

  const toggleSelect = (taskId: string, checked: boolean) => {
    setSelectedIds((prev) => {
      if (checked) return prev.includes(taskId) ? prev : [...prev, taskId];
      return prev.filter((id) => id !== taskId);
    });
  };

  const selectableVisible = visibleTasks.filter((t) => !runningByTask.running.has(t.id));
  const allVisibleSelected = selectableVisible.length > 0 && selectableVisible.every((t) => selectedIds.includes(t.id));
  const someVisibleSelected = selectableVisible.some((t) => selectedIds.includes(t.id));

  const openAddProject = () => {
    setEditingProject(null);
    setProjectModalOpen(true);
  };

  const openEditProject = (project: Project) => {
    setEditingProject(project);
    setProjectModalOpen(true);
  };

  const handleDeleteProject = (project: Project) => {
    const projectTasks = tasks.filter((t) => t.projectId === project.id);
    const runningCount = projectTasks.filter((t) => runningByTask.running.has(t.id)).length;
    if (runningCount > 0) {
      toast.warning(`项目「${project.name}」有 ${runningCount} 个任务正在运行，请先等待结束或取消`);
      return;
    }
    confirm({
      title: "删除项目",
      content: `确定删除项目「${project.name}」及其全部 ${projectTasks.length} 个部署任务吗？删除后不可恢复。`,
      okText: "删除",
      danger: true,
      onOk: async () => {
        await deleteProject(project.id);
        if (activeProjectId === project.id) setActiveProjectId("");
        setSelectedIds((prev) => prev.filter((id) => !projectTasks.some((t) => t.id === id)));
        toast.success("项目已删除");
      },
    });
  };

  const openAddTask = () => {
    if (projects.length === 0) {
      toast.info("请先新建项目，再创建部署任务");
      setEditingProject(null);
      setProjectModalOpen(true);
      return;
    }
    if (!activeProject) {
      toast.info("请先在左侧选择项目");
      return;
    }
    setEditingTask(null);
    setTaskModalOpen(true);
  };

  const openEditTask = (task: DeployTask) => {
    if (runningByTask.running.has(task.id)) {
      toast.warning("任务正在运行中，暂不能编辑");
      return;
    }
    setEditingTask(task);
    setTaskModalOpen(true);
  };

  const handleCopyTask = async (task: DeployTask) => {
    const now = Date.now();
    const copy: DeployTask =
      task.type === "frontend"
        ? {
            ...task,
            id: newId(),
            name: `${task.name} 副本`,
            deployDirs: [...task.deployDirs],
            env: task.env ? { ...task.env } : undefined,
            runtime: undefined,
            createdAt: now,
            updatedAt: now,
          }
        : {
            ...task,
            id: newId(),
            name: `${task.name} 副本`,
            env: task.env ? { ...task.env } : undefined,
            runtime: undefined,
            createdAt: now,
            updatedAt: now,
          };
    await saveTask(copy);
    toast.success(`已复制任务「${task.name}」`);
  };

  const handleDeleteTask = (task: DeployTask) => {
    if (runningByTask.running.has(task.id)) {
      toast.warning("任务正在运行中，请等待结束或先取消后再删除");
      return;
    }
    confirm({
      title: "删除部署任务",
      content: `确定删除部署任务「${task.name}」吗？删除后不可恢复。`,
      okText: "删除",
      danger: true,
      onOk: async () => {
        await deleteTask(task.id);
        setSelectedIds((prev) => prev.filter((id) => id !== task.id));
        toast.success("任务已删除");
      },
    });
  };

  const requestDeploy = (task: DeployTask, mode: "deploy" | "quick") => {
    if (runningByTask.running.has(task.id)) {
      toast.info("该任务正在运行中，已跳转到控制台");
      setPage("console");
      return;
    }
    if (task.type === "java" && task.elevateToRoot) {
      const server = serverMap.get(task.serverId);
      if (!server?.rootPassword) {
        toast.error("该任务开启了提权切换 root，但所选服务器未配置 root 密码，请先到服务器管理完善");
        return;
      }
    }
    setConfirmState({ task, mode });
  };

  const handleConfirmDeploy = () => {
    const state = confirmState;
    if (!state) return;
    setConfirmState(null);
    startSingleRun(state.task.id, { skipBuild: state.mode === "quick" }).catch((error) => {
      toast.error(`部署启动失败：${error instanceof Error ? error.message : String(error)}`);
    });
  };

  const handleOpenBatch = () => {
    const ids = selectedIds.filter((id) => {
      const task = tasks.find((t) => t.id === id);
      return task && !runningByTask.running.has(id);
    });
    if (ids.length === 0) {
      toast.warning("请先勾选要部署的任务");
      return;
    }
    setSelectedIds(ids);
    setBatchOpen(true);
  };

  const renderTaskCard = (task: DeployTask) => {
    const project = projectMap.get(task.projectId);
    const server = serverMap.get(task.serverId);
    const profile = task.hookProfileId ? profileMap.get(task.hookProfileId) : null;
    const running = runningByTask.running.get(task.id);
    const latest = runningByTask.latest.get(task.id);
    const lastRun = task.runtime?.lastRun;
    const checked = selectedIds.includes(task.id);

    return (
      <div
        key={task.id}
        className={cn(
          "task-card relative flex flex-col rounded-xl border bg-card p-4",
          running ? "is-running border-primary" : "border-border",
        )}
      >
        <div className="mb-2 flex items-start gap-2">
          <Tip content={running ? "运行中的任务不可勾选" : "勾选后可批量部署"}>
            <span className="mt-0.5 inline-flex">
              <Checkbox
                checked={checked}
                disabled={Boolean(running)}
                onCheckedChange={(v) => toggleSelect(task.id, v)}
              />
            </span>
          </Tip>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-[14.5px] font-semibold text-foreground" title={task.name}>
                {task.name}
              </span>
              <Badge variant={task.type === "java" ? "warning" : "success"}>
                {task.type === "java" ? "Java" : "前端"}
              </Badge>
              {running && <Badge variant="info">{statusLabel(running.status)}</Badge>}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground">
              <span className="truncate">{project?.name || "未知项目"}</span>
              <span>·</span>
              <span className="truncate">{server ? server.name : "未知服务器"}</span>
            </div>
          </div>
        </div>

        <div className="mb-3 flex flex-col gap-1 rounded-lg bg-[#f7faf8] px-2.5 py-2 dark:bg-muted/40">
          <MetaRow label="构建命令">
            {task.buildCommand ? (
              <code className="rounded bg-primary/8 px-1 font-mono text-[11.5px] text-foreground/80">
                {task.buildCommand}
              </code>
            ) : (
              <span className="text-muted-foreground/70">未配置（跳过构建）</span>
            )}
          </MetaRow>
          <MetaRow label="产物路径">
            <code className="rounded bg-primary/8 px-1 font-mono text-[11.5px] text-foreground/80">
              {task.artifactPath || "-"}
            </code>
          </MetaRow>
          <MetaRow label="部署目标">
            {task.type === "frontend" ? (
              task.deployDirs.length > 0 ? (
                <span className="font-mono text-[11.5px]">{task.deployDirs.join("；")}</span>
              ) : (
                <span className="text-muted-foreground/70">未配置部署目录</span>
              )
            ) : (
              <span>
                <span className="font-mono text-[11.5px]">{task.remotePath || "-"}</span>
                <span className="ml-1 text-muted-foreground">
                  · 重启 {task.restartCommand || "./restart.sh"}
                  {task.elevateToRoot ? " · 提权 root" : ""}
                </span>
              </span>
            )}
          </MetaRow>
          <MetaRow label="备份方式">
            <span>
              {BACKUP_LABELS[task.backup] || "不备份"}
              {task.autoCreateDir ? " · 自动创建目录" : ""}
            </span>
          </MetaRow>
          <MetaRow label="钩子方案">
            {profile ? <span>{profile.name}</span> : <span className="text-muted-foreground/70">任务类型内置流程</span>}
          </MetaRow>
          <MetaRow label="最近运行">
            {lastRun ? (
              <span className="flex items-center gap-1.5">
                <Badge variant={statusVariant(lastRun.status)}>{statusLabel(lastRun.status)}</Badge>
                <span className="text-[11.5px] text-muted-foreground">
                  {formatTime(lastRun.startedAt)}
                  {lastRun.endedAt > lastRun.startedAt ? ` · ${formatDuration(lastRun.endedAt - lastRun.startedAt)}` : ""}
                </span>
              </span>
            ) : (
              <span className="text-muted-foreground/70">未运行</span>
            )}
          </MetaRow>
        </div>

        {running && (
          <div className="mb-3">
            <div className="mb-1 flex items-center justify-between text-[12px] text-primary">
              <span>
                {stepLabel(running.step)}
                {typeof running.progress === "number" && running.step === "upload" ? ` · ${running.progress}%` : ""}
              </span>
              <button
                type="button"
                className="cursor-pointer border-0 bg-transparent p-0 text-[12px] text-primary underline"
                onClick={() => setPage("console")}
              >
                查看控制台
              </button>
            </div>
            <Progress value={running.progress ?? 0} />
          </div>
        )}

        <div className="mt-auto flex flex-wrap items-center gap-1 border-t border-border/60 pt-2.5">
          <Button size="sm" disabled={Boolean(running)} onClick={() => requestDeploy(task, "deploy")}>
            <Play className="size-3.5" />
            部署
          </Button>
          <Button variant="outline" size="sm" disabled={Boolean(running)} onClick={() => requestDeploy(task, "quick")}>
            <Zap className="size-3.5" />
            快捷部署
          </Button>
          <div className="ml-auto flex items-center gap-0.5">
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[12.5px]"
              disabled={Boolean(running)}
              onClick={() => openEditTask(task)}
            >
              <Pencil className="size-3.5" />
              编辑
            </Button>
            <Button variant="ghost" size="sm" className="h-7 px-2 text-[12.5px]" onClick={() => handleCopyTask(task)}>
              <Copy className="size-3.5" />
              复制
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[12.5px] text-destructive hover:bg-destructive/10 hover:text-destructive"
              disabled={Boolean(running)}
              onClick={() => handleDeleteTask(task)}
            >
              <Trash2 className="size-3.5" />
              删除
            </Button>
          </div>
        </div>
        {latest && latest.status === "running" && latest.logs.length > 0 && (
          <div className="mt-2 truncate text-[11.5px] text-muted-foreground">
            最新日志：{latest.logs[latest.logs.length - 1]?.text}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-[1400px] px-6 py-5">
      {/* 顶部标题与统计 */}
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="m-0 flex items-center gap-2 text-[20px] font-bold text-foreground">
            <Rocket className="size-5 text-primary" />
            部署任务
          </h1>
          <p className="mb-0 mt-1 text-[13px] text-muted-foreground">
            按项目管理部署任务，支持前端与 Java 项目，一键构建、上传并部署到服务器。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="success" className="px-2.5 py-1 text-[12.5px]">
            {projects.length} 个项目
          </Badge>
          <Badge variant="success" className="px-2.5 py-1 text-[12.5px]">
            {tasks.length} 个任务
          </Badge>
          <Button onClick={openAddProject}>
            <Plus className="size-4" />
            新建项目
          </Button>
        </div>
      </div>

      <div className="flex gap-4">
        {/* 左侧项目面板 */}
        <aside className="flex h-[calc(100vh-140px)] w-[250px] shrink-0 flex-col">
          <div className="flex min-h-0 flex-1 flex-col gap-1 rounded-xl border border-border bg-card p-2 shadow-xs">
            {showProjectFilter && (
              <div className="relative shrink-0">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={projectSearch}
                  onChange={(e) => setProjectSearch(e.target.value)}
                  placeholder="按项目名称筛选"
                  className="h-8 pl-8 text-[12.5px]"
                />
              </div>
            )}
            <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
              {projects.length === 0 ? (
                <div className="px-3 py-6 text-center text-[12.5px] leading-relaxed text-muted-foreground">
                  还没有项目
                  <br />
                  点击「新建项目」开始配置
                </div>
              ) : visibleProjects.length === 0 ? (
                <div className="px-3 py-6 text-center text-[12.5px] leading-relaxed text-muted-foreground">
                  没有找到匹配的项目
                </div>
              ) : (
                visibleProjects.map((project) => {
                  const active = activeProjectId === project.id;
                  return (
                    <div
                      key={project.id}
                      onClick={() => {
                        setActiveProjectId(project.id);
                        setSelectedIds([]);
                      }}
                      className={cn(
                        "group cursor-pointer rounded-md px-3 py-2 transition-colors",
                        active ? "bg-primary/10" : "hover:bg-accent",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            "truncate text-[13.5px] font-medium",
                            active ? "text-primary" : "text-foreground",
                          )}
                          title={project.name}
                        >
                          {project.name}
                        </span>
                        <span className="shrink-0 text-[12px] text-muted-foreground">
                          {projectTaskCounts.get(project.id) || 0}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-[11.5px] text-muted-foreground/80" title={project.path}>
                        {project.path || "未设置路径"}
                      </div>
                      <div className="mt-1.5 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                        <button
                          type="button"
                          className="flex cursor-pointer items-center gap-0.5 rounded px-1 py-0.5 text-[11.5px] text-primary hover:bg-primary/10"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditProject(project);
                          }}
                        >
                          <Pencil className="size-3" />
                          编辑
                        </button>
                        <button
                          type="button"
                          className="flex cursor-pointer items-center gap-0.5 rounded px-1 py-0.5 text-[11.5px] text-destructive hover:bg-destructive/10"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteProject(project);
                          }}
                        >
                          <Trash2 className="size-3" />
                          删除
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </aside>

        {/* 右侧任务区 */}
        <section className="min-w-0 flex-1">
          {!activeProject ? (
            <div className="flex min-h-[420px] items-center justify-center rounded-xl border border-dashed border-border bg-card">
              <div className="flex flex-col items-center gap-2 px-6 text-center">
                <div className="text-[14px] font-medium text-foreground">
                  {projects.length === 0 ? "先新建项目，再创建部署任务" : "请选择左侧项目"}
                </div>
                <div className="max-w-[420px] text-[12.5px] leading-relaxed text-muted-foreground">
                  {projects.length === 0
                    ? "项目用于关联本地代码目录，部署任务归属在项目之下。"
                    : "选择项目后可查看、新建并部署该项目的任务。"}
                </div>
                {projects.length === 0 && (
                  <Button className="mt-1" onClick={openAddProject}>
                    <Plus className="size-4" />
                    新建项目
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 shadow-xs">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div className="relative w-[280px] max-w-full">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="按任务名称搜索"
                      className="pl-8"
                    />
                  </div>
                  {selectableVisible.length > 0 && (
                    <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-muted-foreground">
                      <Checkbox
                        checked={allVisibleSelected ? true : someVisibleSelected ? "indeterminate" : false}
                        onCheckedChange={(checked) => {
                          if (checked) {
                            setSelectedIds((prev) => [
                              ...prev,
                              ...selectableVisible.map((t) => t.id).filter((id) => !prev.includes(id)),
                            ]);
                          } else {
                            setSelectedIds((prev) =>
                              prev.filter((id) => !selectableVisible.some((t) => t.id === id)),
                            );
                          }
                        }}
                      />
                      全选当前列表
                    </label>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedIds.length > 0 && (
                    <>
                      <span className="text-[12.5px] text-muted-foreground">已选 {selectedIds.length} 项</span>
                      <Button size="sm" onClick={handleOpenBatch}>
                        <Rocket className="size-3.5" />
                        批量部署
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => setSelectedIds([])}>
                        取消选择
                      </Button>
                    </>
                  )}
                  <Button size="sm" onClick={openAddTask}>
                    <Plus className="size-3.5" />
                    新建任务
                  </Button>
                </div>
              </div>

              {visibleTasks.length === 0 ? (
                <div className="flex min-h-[420px] items-center justify-center rounded-xl border border-dashed border-border bg-card">
                  <div className="flex flex-col items-center gap-2 px-6 text-center">
                    {search ? (
                      <div className="text-[13px] text-muted-foreground">
                        没有找到名称包含「{search}」的任务
                      </div>
                    ) : (
                      <>
                        <div className="text-[14px] font-medium text-foreground">还没有部署任务</div>
                        <div className="max-w-[420px] text-[12.5px] leading-relaxed text-muted-foreground">
                          为项目「{activeProject.name}」添加部署任务，配置服务器与目标路径后即可一键部署。
                        </div>
                        <Button className="mt-1" onClick={openAddTask}>
                          <Plus className="size-4" />
                          新建任务
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(360px,1fr))] gap-4">
                  {visibleTasks.map(renderTaskCard)}
                </div>
              )}
            </>
          )}
        </section>
      </div>

      <ProjectModal
        open={projectModalOpen}
        project={editingProject}
        onCancel={() => setProjectModalOpen(false)}
        onSaved={(project, isNew) => {
          // 新增项目后自动选中，方便继续为该项目建设部署任务。
          if (isNew) {
            setActiveProjectId(project.id);
            setSelectedIds([]);
            setProjectSearch("");
          }
        }}
      />
      <TaskModal
        open={taskModalOpen}
        task={editingTask}
        defaultProjectId={activeProjectId || undefined}
        onCancel={() => setTaskModalOpen(false)}
      />
      <DeployConfirmModal
        open={Boolean(confirmState)}
        task={confirmState?.task || null}
        mode={confirmState?.mode || "deploy"}
        onCancel={() => setConfirmState(null)}
        onConfirm={handleConfirmDeploy}
      />
      <BatchDeployModal open={batchOpen} taskIds={selectedIds} onCancel={() => setBatchOpen(false)} />

      <Dialog open={serverReminderOpen} onOpenChange={setServerReminderOpen}>
        <DialogContent className="max-w-[440px]">
          <DialogHeader>
            <DialogTitle>还没有配置服务器</DialogTitle>
            <DialogDescription>
              部署任务需要选择目标服务器。请先前往「服务器管理」新增服务器，再回来创建或部署任务。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setServerReminderOpen(false)}>
              稍后再说
            </Button>
            <Button
              onClick={() => {
                setServerReminderOpen(false);
                setPage("servers");
              }}
            >
              <ServerIcon className="size-4" />
              去新增服务器
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
