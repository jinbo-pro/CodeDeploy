import { useEffect, useMemo, useState } from "react";
import {
  Bell,
  Copy,
  Hammer,
  Pencil,
  Play,
  Plus,
  Rocket,
  Search,
  Server as ServerIcon,
  Terminal,
  Trash2,
  Workflow as WorkflowIcon,
} from "lucide-react";
import { toast } from "sonner";
import {
  cloneWorkflow,
  restartStrategyLabel,
  workflowNodeTypeLabel,
} from "../constants/workflow";
import { confirm } from "../components/ui/confirm";
import ProjectModal from "../components/ProjectModal";
import WorkflowEditorModal from "../components/WorkflowEditorModal";
import WorkflowRunModal from "../components/WorkflowRunModal";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { useDataStore } from "../stores/dataStore";
import { useRuntimeStore } from "../stores/runtimeStore";
import type { Project, Workflow, WorkflowNodeType } from "../types";
import { cn } from "../lib/utils";

const ACTIVE_PROJECT_KEY = "codedeploy.activeProjectId";

const NODE_ICONS: Record<WorkflowNodeType, typeof Hammer> = {
  build: Hammer,
  deploy: Rocket,
  command: Terminal,
  notify: Bell,
};

function sortByOrder<T extends { sort?: number; name: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const aSort = a.sort;
    const bSort = b.sort;
    const aHas = typeof aSort === "number" && Number.isFinite(aSort);
    const bHas = typeof bSort === "number" && Number.isFinite(bSort);
    if (aHas && bHas && aSort !== bSort) return (aSort as number) - (bSort as number);
    if (aHas !== bHas) return aHas ? -1 : 1;
    return a.name.localeCompare(b.name, "zh-CN");
  });
}

export default function WorkflowsPage() {
  const projects = useDataStore((s) => s.projects);
  const workflows = useDataStore((s) => s.workflows);
  const servers = useDataStore((s) => s.servers);
  const saveWorkflow = useDataStore((s) => s.saveWorkflow);
  const deleteWorkflow = useDataStore((s) => s.deleteWorkflow);

  const workflowRuns = useRuntimeStore((s) => s.workflowRuns);
  const workflowRunOrder = useRuntimeStore((s) => s.workflowRunOrder);
  const setPage = useRuntimeStore((s) => s.setPage);
  const setActiveWorkflowRun = useRuntimeStore((s) => s.setActiveWorkflowRun);

  const [activeProjectId, setActiveProjectId] = useState<string>(() => localStorage.getItem(ACTIVE_PROJECT_KEY) || "");
  const [search, setSearch] = useState("");
  const [projectSearch, setProjectSearch] = useState("");
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingWorkflow, setEditingWorkflow] = useState<Workflow | null>(null);
  const [runTarget, setRunTarget] = useState<Workflow | null>(null);
  const [serverReminderOpen, setServerReminderOpen] = useState(() => servers.length === 0);

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const runningByWorkflow = useMemo(() => {
    const map = new Map<string, string>();
    for (const runId of workflowRunOrder) {
      const run = workflowRuns[runId];
      if (run && (run.status === "pending" || run.status === "running")) {
        map.set(run.workflowId, runId);
      }
    }
    return map;
  }, [workflowRuns, workflowRunOrder]);

  const showProjectFilter = projects.length > 10;
  const visibleProjects = useMemo(() => {
    const sorted = sortByOrder(projects);
    const keyword = projectSearch.trim().toLowerCase();
    if (!showProjectFilter || !keyword) return sorted;
    return sorted.filter((p) => p.name.toLowerCase().includes(keyword));
  }, [projects, projectSearch, showProjectFilter]);

  const workflowCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const wf of workflows) {
      counts.set(wf.projectId, (counts.get(wf.projectId) || 0) + 1);
    }
    return counts;
  }, [workflows]);

  const visibleWorkflows = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    const filtered = workflows.filter((wf) => {
      if (!activeProjectId || wf.projectId !== activeProjectId) return false;
      if (keyword && !wf.name.toLowerCase().includes(keyword)) return false;
      return true;
    });
    return sortByOrder(filtered);
  }, [workflows, activeProjectId, search]);

  const activeProject = activeProjectId ? projectMap.get(activeProjectId) || null : null;

  useEffect(() => {
    if (activeProjectId) localStorage.setItem(ACTIVE_PROJECT_KEY, activeProjectId);
    else localStorage.removeItem(ACTIVE_PROJECT_KEY);
  }, [activeProjectId]);

  useEffect(() => {
    if (activeProjectId && !projectMap.has(activeProjectId)) {
      setActiveProjectId("");
    }
  }, [activeProjectId, projectMap]);

  const openAddProject = () => {
    setEditingProject(null);
    setProjectModalOpen(true);
  };
  const openEditProject = (project: Project) => {
    setEditingProject(project);
    setProjectModalOpen(true);
  };
  const openAddWorkflow = () => {
    if (!activeProject) {
      toast.error("请先选择或新建项目");
      return;
    }
    setEditingWorkflow(null);
    setEditorOpen(true);
  };
  const openEditWorkflow = (workflow: Workflow) => {
    if (runningByWorkflow.has(workflow.id)) {
      toast.error("工作流正在运行中，暂时无法编辑");
      return;
    }
    setEditingWorkflow(workflow);
    setEditorOpen(true);
  };
  const handleRun = (workflow: Workflow) => {
    const runningRunId = runningByWorkflow.get(workflow.id);
    if (runningRunId) {
      setActiveWorkflowRun(runningRunId);
      setPage("console");
      return;
    }
    setRunTarget(workflow);
  };
  const handleCopy = async (workflow: Workflow) => {
    try {
      const copy = cloneWorkflow(workflow);
      await saveWorkflow(copy);
      toast.success(`已复制工作流「${workflow.name}」`);
    } catch (error) {
      toast.error(`复制失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const handleDelete = (workflow: Workflow) => {
    if (runningByWorkflow.has(workflow.id)) {
      toast.error("工作流正在运行中，无法删除");
      return;
    }
    confirm({
      title: "删除工作流",
      content: `确定删除工作流「${workflow.name}」吗？删除后不可恢复。`,
      okText: "删除",
      danger: true,
      onOk: async () => {
        await deleteWorkflow(workflow.id);
        toast.success("工作流已删除");
      },
    });
  };

  const runStatusText = (status?: string) => {
    if (status === "success") return "上次成功";
    if (status === "failed") return "上次失败";
    if (status === "canceled") return "上次取消";
    return "尚未运行";
  };

  return (
    <div className="mx-auto max-w-[1400px] px-6 py-5">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="m-0 flex items-center gap-2 text-[20px] font-bold text-foreground">
            <WorkflowIcon className="size-5 text-primary" />
            工作流
          </h1>
          <p className="mb-0 mt-1 text-[13px] text-muted-foreground">
            自定义部署工作流：按阶段编排构建、部署、命令与通知节点，支持多服务器集群与三种重启策略。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="success" className="px-2.5 py-1 text-[12.5px]">
            {projects.length} 个项目
          </Badge>
          <Badge variant="success" className="px-2.5 py-1 text-[12.5px]">
            {workflows.length} 个工作流
          </Badge>
          <Button variant="outline" onClick={openAddProject}>
            <Plus className="size-4" />
            新建项目
          </Button>
          <Button onClick={openAddWorkflow} disabled={!activeProject}>
            <Plus className="size-4" />
            新建工作流
          </Button>
        </div>
      </div>

      <div className="flex gap-4">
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
                      onClick={() => setActiveProjectId(project.id)}
                      className={cn(
                        "group cursor-pointer rounded-md px-3 py-2 transition-colors",
                        active ? "bg-primary/10" : "hover:bg-accent",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cn("truncate text-[13.5px] font-medium", active ? "text-primary" : "text-foreground")}
                          title={project.name}
                        >
                          {project.name}
                        </span>
                        <span className="shrink-0 text-[12px] text-muted-foreground">
                          {workflowCounts.get(project.id) || 0}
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
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </aside>

        <section className="min-w-0 flex-1">
          {!activeProject ? (
            <div className="flex min-h-[420px] items-center justify-center rounded-xl border border-dashed border-border bg-card">
              <div className="flex flex-col items-center gap-2 px-6 text-center">
                <div className="text-[14px] font-medium text-foreground">
                  {projects.length === 0 ? "先新建项目，再创建部署工作流" : "请选择左侧项目"}
                </div>
                <div className="max-w-[420px] text-[12.5px] leading-relaxed text-muted-foreground">
                  {projects.length === 0
                    ? "工作流归属于项目，用于编排从构建到部署的完整流程。"
                    : "选择项目后可查看、新建并运行该项目的工作流。"}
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
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13.5px] font-semibold text-foreground">{activeProject.name}</div>
                  <div className="truncate text-[11.5px] text-muted-foreground" title={activeProject.path}>
                    {activeProject.path || "未设置项目路径"}
                  </div>
                </div>
                <div className="relative w-full max-w-[240px]">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="搜索工作流"
                    className="h-8 pl-8 text-[12.5px]"
                  />
                </div>
                <Button size="sm" onClick={openAddWorkflow}>
                  <Plus className="size-3.5" />
                  新建工作流
                </Button>
              </div>

              {visibleWorkflows.length === 0 ? (
                <div className="flex min-h-[360px] items-center justify-center rounded-xl border border-dashed border-border bg-card">
                  <div className="flex flex-col items-center gap-2 px-6 text-center">
                    {search.trim() ? (
                      <>
                        <div className="text-[14px] font-medium text-foreground">没有找到匹配的工作流</div>
                        <div className="text-[12.5px] text-muted-foreground">尝试更换搜索关键字</div>
                      </>
                    ) : (
                      <>
                        <div className="text-[14px] font-medium text-foreground">还没有工作流</div>
                        <div className="max-w-[460px] text-[12.5px] leading-relaxed text-muted-foreground">
                          为项目「{activeProject.name}」创建部署工作流：先构建全部产物，再按服务并行部署到各自服务器集群。
                        </div>
                        <Button className="mt-1" onClick={openAddWorkflow}>
                          <Plus className="size-4" />
                          新建工作流
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(380px,1fr))] gap-4">
                  {visibleWorkflows.map((workflow) => {
                    const runningRunId = runningByWorkflow.get(workflow.id);
                    const runningRun = runningRunId ? workflowRuns[runningRunId] : undefined;
                    const lastStatus = workflow.runtime?.lastRun?.status;
                    const enabledNodes = workflow.stages.flatMap((stage) => stage.nodes.filter((n) => n.enabled !== false));
                    const deployNodes = enabledNodes.filter((n) => n.type === "deploy");
                    return (
                      <div
                        key={workflow.id}
                        className={cn(
                          "flex flex-col rounded-xl border bg-card p-4 shadow-xs transition-colors",
                          runningRunId ? "border-primary/50" : "border-border hover:border-primary/30",
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <WorkflowIcon className="size-4 shrink-0 text-primary" />
                              <span className="truncate text-[14px] font-semibold text-foreground" title={workflow.name}>
                                {workflow.name}
                              </span>
                            </div>
                            {workflow.description && (
                              <div className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-muted-foreground">
                                {workflow.description}
                              </div>
                            )}
                          </div>
                          {runningRunId ? (
                            <Badge variant="info" className="shrink-0">
                              运行中
                            </Badge>
                          ) : lastStatus ? (
                            <Badge
                              variant={
                                lastStatus === "success" ? "success" : lastStatus === "failed" ? "destructive" : "muted"
                              }
                              className="shrink-0"
                            >
                              {runStatusText(lastStatus)}
                            </Badge>
                          ) : (
                            <Badge variant="muted" className="shrink-0">
                              尚未运行
                            </Badge>
                          )}
                        </div>

                        <div className="mt-3 flex-1 space-y-2 rounded-lg border border-border/70 bg-muted/25 px-2.5 py-2">
                          {workflow.stages.map((stage, index) => {
                            const nodes = stage.nodes.filter((n) => n.enabled !== false);
                            if (nodes.length === 0) return null;
                            return (
                              <div key={stage.id}>
                                <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                                  {index + 1}. {stage.name}
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {nodes.map((node) => {
                                    const Icon = NODE_ICONS[node.type];
                                    return (
                                      <span
                                        key={node.id}
                                        className="inline-flex max-w-full items-center gap-1 rounded-md border border-border/70 bg-card px-1.5 py-0.5 text-[11.5px] text-foreground/90"
                                        title={node.name}
                                      >
                                        <Icon className="size-3 shrink-0 text-primary" />
                                        <span className="truncate">{node.name || workflowNodeTypeLabel(node.type)}</span>
                                        {node.type === "deploy" && (
                                          <span className="shrink-0 text-muted-foreground">
                                            · {node.servers.length}台
                                            {node.skipRestart ? "·仅上传" : `·${restartStrategyLabel(node.restartStrategy)}`}
                                          </span>
                                        )}
                                      </span>
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })}
                          {enabledNodes.length === 0 && (
                            <div className="py-2 text-center text-[12px] text-muted-foreground">尚未配置启用的节点</div>
                          )}
                        </div>

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
                          <span>
                            {workflow.stages.length} 阶段 · {enabledNodes.length} 节点
                            {deployNodes.length > 0 ? ` · ${deployNodes.reduce((sum, n) => sum + n.servers.length, 0)} 个部署目标` : ""}
                          </span>
                          {runningRun && (
                            <span>
                              进度：
                              {Object.values(runningRun.nodeStates).filter((n) => n.status === "success" || n.status === "warning").length}/
                              {Object.keys(runningRun.nodeStates).length}
                            </span>
                          )}
                        </div>

                        <div className="mt-3 flex items-center gap-1.5 border-t border-border/70 pt-3">
                          <Button
                            size="sm"
                            className="flex-1"
                            onClick={() => handleRun(workflow)}
                          >
                            <Play className="size-3.5" />
                            {runningRunId ? "查看运行" : "运行"}
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => openEditWorkflow(workflow)}
                            disabled={Boolean(runningRunId)}
                          >
                            <Pencil className="size-3.5" />
                            编辑
                          </Button>
                          <Button variant="ghost" size="icon-sm" onClick={() => handleCopy(workflow)} title="复制工作流">
                            <Copy className="size-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => handleDelete(workflow)}
                            disabled={Boolean(runningRunId)}
                            title="删除工作流"
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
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
          if (isNew) {
            setActiveProjectId(project.id);
            setProjectSearch("");
          }
        }}
      />
      <WorkflowEditorModal
        open={editorOpen}
        workflow={editingWorkflow}
        defaultProjectId={activeProjectId || undefined}
        onCancel={() => setEditorOpen(false)}
      />
      <WorkflowRunModal
        open={Boolean(runTarget)}
        workflow={runTarget}
        onCancel={() => setRunTarget(null)}
      />

      <Dialog open={serverReminderOpen} onOpenChange={setServerReminderOpen}>
        <DialogContent className="max-w-[440px]">
          <DialogHeader>
            <DialogTitle>还没有配置服务器</DialogTitle>
            <DialogDescription>
              部署工作流需要选择目标服务器。请先前往「服务器管理」新增服务器，再回来配置或运行工作流。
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
