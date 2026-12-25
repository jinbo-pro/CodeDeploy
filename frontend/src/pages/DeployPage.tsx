import { useMemo, useState } from "react";
import {
  App,
  Button,
  Card,
  Checkbox,
  Empty,
  Input,
  Progress,
  Space,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import {
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  RocketOutlined,
  SearchOutlined,
  ThunderboltOutlined,
} from "@ant-design/icons";
import BatchDeployModal from "../components/BatchDeployModal";
import DeployConfirmModal from "../components/DeployConfirmModal";
import ProjectModal from "../components/ProjectModal";
import TaskModal from "../components/TaskModal";
import { newId } from "../db";
import { startSingleRun } from "../services/deploy";
import { formatDuration, formatTime, statusColor, statusLabel, stepLabel } from "../services/format";
import { useDataStore } from "../stores/dataStore";
import { useRuntimeStore } from "../stores/runtimeStore";
import type { DeployTask, Project, RunState } from "../types";

const BACKUP_LABELS: Record<string, string> = {
  none: "不备份",
  local: "本地备份",
  remote: "远程备份",
};

function MetaRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2 text-[12.5px] leading-5">
      <span className="w-[62px] shrink-0 text-[#8a9a93]">{label}</span>
      <span className="min-w-0 flex-1 break-all text-[#33443c]">{children}</span>
    </div>
  );
}

export default function DeployPage() {
  const { message, modal } = App.useApp();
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

  const [activeProjectId, setActiveProjectId] = useState<string>("");
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<DeployTask | null>(null);
  const [confirmState, setConfirmState] = useState<{ task: DeployTask; mode: "deploy" | "quick" } | null>(null);
  const [batchOpen, setBatchOpen] = useState(false);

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
      if (activeProjectId && task.projectId !== activeProjectId) return false;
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
  const allVisibleSelected =
    selectableVisible.length > 0 && selectableVisible.every((t) => selectedIds.includes(t.id));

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
      message.warning(`项目「${project.name}」有 ${runningCount} 个任务正在运行，请先等待结束或取消`);
      return;
    }
    modal.confirm({
      title: "删除项目",
      content: `确定删除项目「${project.name}」及其全部 ${projectTasks.length} 个部署任务吗？删除后不可恢复。`,
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        await deleteProject(project.id);
        if (activeProjectId === project.id) setActiveProjectId("");
        setSelectedIds((prev) => prev.filter((id) => !projectTasks.some((t) => t.id === id)));
        message.success("项目已删除");
      },
    });
  };

  const openAddTask = () => {
    if (projects.length === 0) {
      message.info("请先新增项目，再创建部署任务");
      setEditingProject(null);
      setProjectModalOpen(true);
      return;
    }
    setEditingTask(null);
    setTaskModalOpen(true);
  };

  const openEditTask = (task: DeployTask) => {
    if (runningByTask.running.has(task.id)) {
      message.warning("任务正在运行中，暂不能编辑");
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
    message.success(`已复制任务「${task.name}」`);
  };

  const handleDeleteTask = (task: DeployTask) => {
    if (runningByTask.running.has(task.id)) {
      message.warning("任务正在运行中，请等待结束或先取消后再删除");
      return;
    }
    modal.confirm({
      title: "删除部署任务",
      content: `确定删除部署任务「${task.name}」吗？删除后不可恢复。`,
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        await deleteTask(task.id);
        setSelectedIds((prev) => prev.filter((id) => id !== task.id));
        message.success("任务已删除");
      },
    });
  };

  const requestDeploy = (task: DeployTask, mode: "deploy" | "quick") => {
    if (runningByTask.running.has(task.id)) {
      message.info("该任务正在运行中，已跳转到控制台");
      setPage("console");
      return;
    }
    if (task.type === "java" && task.elevateToRoot) {
      const server = serverMap.get(task.serverId);
      if (!server?.rootPassword) {
        message.error("该任务开启了提权切换 root，但所选服务器未配置 root 密码，请先到服务器管理完善");
        return;
      }
    }
    setConfirmState({ task, mode });
  };

  const handleConfirmDeploy = () => {
    const state = confirmState;
    if (!state) return;
    setConfirmState(null);
    const task = state.task;
    startSingleRun(task.id, { skipBuild: state.mode === "quick" }).catch((error) => {
      message.error(`部署启动失败：${error instanceof Error ? error.message : String(error)}`);
    });
  };

  const handleOpenBatch = () => {
    const ids = selectedIds.filter((id) => {
      const task = tasks.find((t) => t.id === id);
      return task && !runningByTask.running.has(id);
    });
    if (ids.length === 0) {
      message.warning("请先勾选要部署的任务");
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
        className={`task-card relative flex flex-col rounded-lg border bg-white p-4 ${
          running ? "is-running border-[#187b53]" : "border-[#e3eae6]"
        }`}
      >
        <div className="mb-2 flex items-start gap-2">
          <Tooltip title={running ? "运行中的任务不可勾选" : "勾选后可批量部署"}>
            <Checkbox
              checked={checked}
              disabled={Boolean(running)}
              onChange={(e) => toggleSelect(task.id, e.target.checked)}
              className="mt-0.5"
            />
          </Tooltip>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-[14.5px] font-semibold text-[#1f2937]" title={task.name}>
                {task.name}
              </span>
              <Tag color={task.type === "java" ? "orange" : "green"} bordered={false} className="!mr-0">
                {task.type === "java" ? "Java" : "前端"}
              </Tag>
              {running && (
                <Tag color="processing" bordered={false} className="!mr-0">
                  {statusLabel(running.status)}
                </Tag>
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-[#7b8f85]">
              <span className="truncate">{project?.name || "未知项目"}</span>
              <span>·</span>
              <span className="truncate">{server ? server.name : "未知服务器"}</span>
            </div>
          </div>
        </div>

        <div className="mb-3 flex flex-col gap-1 rounded-[6px] bg-[#f7faf8] px-2.5 py-2">
          <MetaRow label="构建命令">
            {task.buildCommand ? (
              <code className="rounded bg-[#e9f1ed] px-1 font-mono text-[11.5px] text-[#2b4a3c]">
                {task.buildCommand}
              </code>
            ) : (
              <span className="text-[#9aa9a2]">未配置（跳过构建）</span>
            )}
          </MetaRow>
          <MetaRow label="产物路径">
            <code className="rounded bg-[#e9f1ed] px-1 font-mono text-[11.5px] text-[#2b4a3c]">
              {task.artifactPath || "-"}
            </code>
          </MetaRow>
          <MetaRow label="部署目标">
            {task.type === "frontend" ? (
              task.deployDirs.length > 0 ? (
                <span className="font-mono text-[11.5px]">{task.deployDirs.join("；")}</span>
              ) : (
                <span className="text-[#9aa9a2]">未配置部署目录</span>
              )
            ) : (
              <span>
                <span className="font-mono text-[11.5px]">{task.remotePath || "-"}</span>
                <span className="ml-1 text-[#7b8f85]">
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
            {profile ? <span>{profile.name}</span> : <span className="text-[#9aa9a2]">任务类型内置流程</span>}
          </MetaRow>
          <MetaRow label="最近运行">
            {lastRun ? (
              <span className="flex items-center gap-1.5">
                <Tag color={statusColor(lastRun.status)} bordered={false} className="!m-0 !text-[11px]">
                  {statusLabel(lastRun.status)}
                </Tag>
                <span className="text-[11.5px] text-[#7b8f85]">
                  {formatTime(lastRun.startedAt)}
                  {lastRun.endedAt > lastRun.startedAt
                    ? ` · ${formatDuration(lastRun.endedAt - lastRun.startedAt)}`
                    : ""}
                </span>
              </span>
            ) : (
              <span className="text-[#9aa9a2]">未运行</span>
            )}
          </MetaRow>
        </div>

        {running && (
          <div className="mb-3">
            <div className="mb-1 flex items-center justify-between text-[12px] text-[#187b53]">
              <span>
                {stepLabel(running.step)}
                {typeof running.progress === "number" && running.step === "upload"
                  ? ` · ${running.progress}%`
                  : ""}
              </span>
              <button
                type="button"
                className="cursor-pointer border-0 bg-transparent p-0 text-[12px] text-[#187b53] underline"
                onClick={() => setPage("console")}
              >
                查看控制台
              </button>
            </div>
            <Progress
              percent={running.progress ?? 0}
              size="small"
              strokeColor="#187b53"
              status="active"
              showInfo={false}
            />
          </div>
        )}

        <div className="mt-auto flex flex-wrap items-center gap-1 border-t border-[#f0f4f2] pt-2.5">
          <Button
            type="primary"
            size="small"
            icon={<PlayCircleOutlined />}
            disabled={Boolean(running)}
            onClick={() => requestDeploy(task, "deploy")}
          >
            部署
          </Button>
          <Button
            size="small"
            icon={<ThunderboltOutlined />}
            disabled={Boolean(running)}
            onClick={() => requestDeploy(task, "quick")}
          >
            快捷部署
          </Button>
          <div className="ml-auto flex items-center">
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              disabled={Boolean(running)}
              onClick={() => openEditTask(task)}
            >
              编辑
            </Button>
            <Button type="text" size="small" icon={<CopyOutlined />} onClick={() => handleCopyTask(task)}>
              复制
            </Button>
            <Button
              type="text"
              size="small"
              danger
              icon={<DeleteOutlined />}
              disabled={Boolean(running)}
              onClick={() => handleDeleteTask(task)}
            >
              删除
            </Button>
          </div>
        </div>
        {latest && latest.status === "running" && latest.logs.length > 0 && (
          <div className="mt-2 truncate text-[11.5px] text-[#7b8f85]">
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
          <h1 className="m-0 flex items-center gap-2 text-[20px] font-bold text-[#14432f]">
            <RocketOutlined className="text-[#187b53]" />
            部署任务
          </h1>
          <p className="mb-0 mt-1 text-[13px] text-[#6b7c74]">
            按项目管理部署任务，支持前端与 Java 项目，一键构建、上传并部署到服务器。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Tag bordered={false} className="!bg-[#e7f4ee] !px-2.5 !py-1 !text-[12.5px] !text-[#187b53]">
            {projects.length} 个项目
          </Tag>
          <Tag bordered={false} className="!bg-[#e7f4ee] !px-2.5 !py-1 !text-[12.5px] !text-[#187b53]">
            {tasks.length} 个任务
          </Tag>
          <Button icon={<PlusOutlined />} onClick={openAddProject}>
            新增项目
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={openAddTask}>
            新增部署任务
          </Button>
        </div>
      </div>

      <div className="flex gap-4">
        {/* 左侧项目面板 */}
        <aside className="flex w-[250px] shrink-0 flex-col">
          <div className="flex flex-col gap-1 rounded-lg border border-[#e3eae6] bg-white p-2">
            <button
              type="button"
              onClick={() => setActiveProjectId("")}
              className={`flex items-center justify-between rounded-[6px] px-3 py-2 text-left text-[13.5px] transition-colors ${
                activeProjectId === ""
                  ? "bg-[#e7f4ee] font-semibold text-[#187b53]"
                  : "text-[#3a4b43] hover:bg-[#f4f8f6]"
              }`}
            >
              <span>全部任务</span>
              <span className="text-[12px] text-[#7b8f85]">{tasks.length}</span>
            </button>
            <div className="my-1 h-px bg-[#eef2f0]" />
            {projects.length === 0 ? (
              <div className="px-3 py-6 text-center text-[12.5px] leading-relaxed text-[#8a9a93]">
                还没有项目
                <br />
                点击「新增项目」开始配置
              </div>
            ) : (
              projects.map((project) => {
                const active = activeProjectId === project.id;
                return (
                  <div
                    key={project.id}
                    onClick={() => setActiveProjectId(project.id)}
                    className={`group cursor-pointer rounded-[6px] px-3 py-2 transition-colors ${
                      active ? "bg-[#e7f4ee]" : "hover:bg-[#f4f8f6]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`truncate text-[13.5px] font-medium ${
                          active ? "text-[#187b53]" : "text-[#2b3a33]"
                        }`}
                        title={project.name}
                      >
                        {project.name}
                      </span>
                      <span className="shrink-0 text-[12px] text-[#7b8f85]">
                        {projectTaskCounts.get(project.id) || 0}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-[11.5px] text-[#8a9a93]" title={project.path}>
                      {project.path || "未设置路径"}
                    </div>
                    <div className="mt-1.5 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                      <Button
                        type="link"
                        size="small"
                        icon={<EditOutlined />}
                        className="!h-5 !px-1 !text-[11.5px]"
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditProject(project);
                        }}
                      >
                        编辑
                      </Button>
                      <Button
                        type="link"
                        size="small"
                        danger
                        icon={<DeleteOutlined />}
                        className="!h-5 !px-1 !text-[11.5px]"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteProject(project);
                        }}
                      >
                        删除
                      </Button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* 右侧任务区 */}
        <section className="min-w-0 flex-1">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#e3eae6] bg-white px-3 py-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Input
                allowClear
                prefix={<SearchOutlined className="text-[#8a9a93]" />}
                placeholder="按任务名称搜索"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="!max-w-[280px]"
              />
              {selectableVisible.length > 0 && (
                <Checkbox
                  checked={allVisibleSelected}
                  indeterminate={
                    !allVisibleSelected && selectableVisible.some((t) => selectedIds.includes(t.id))
                  }
                  onChange={(e) => {
                    if (e.target.checked) {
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
                >
                  <span className="text-[12.5px] text-[#5c6f66]">全选当前列表</span>
                </Checkbox>
              )}
            </div>
            {selectedIds.length > 0 && (
              <Space size={6}>
                <span className="text-[12.5px] text-[#5c6f66]">已选 {selectedIds.length} 项</span>
                <Button type="primary" size="small" icon={<RocketOutlined />} onClick={handleOpenBatch}>
                  批量部署
                </Button>
                <Button size="small" onClick={() => setSelectedIds([])}>
                  取消选择
                </Button>
              </Space>
            )}
          </div>

          {visibleTasks.length === 0 ? (
            <div className="flex min-h-[420px] items-center justify-center rounded-lg border border-dashed border-[#cfdcd6] bg-white">
              {tasks.length === 0 ? (
                <Empty
                  description={
                    <div className="text-[#6b7c74]">
                      <div className="text-[14px] font-medium text-[#2b3a33]">
                        {projects.length === 0 ? "先新增项目，再创建部署任务" : "还没有部署任务"}
                      </div>
                      <div className="mt-1 text-[12.5px]">
                        {projects.length === 0
                          ? "项目用于关联本地代码目录，部署任务归属在项目之下。"
                          : `为项目「${activeProject?.name || "当前项目"}」添加部署任务，配置服务器与目标路径后即可一键部署。`}
                      </div>
                    </div>
                  }
                >
                  <Button type="primary" icon={<PlusOutlined />} onClick={openAddTask}>
                    {projects.length === 0 ? "新增项目" : "新增部署任务"}
                  </Button>
                </Empty>
              ) : (
                <Empty
                  description={
                    <Typography.Text type="secondary">
                      {search ? `没有找到名称包含「${search}」的任务` : "当前项目下还没有部署任务"}
                    </Typography.Text>
                  }
                >
                  {!search && (
                    <Button type="primary" icon={<PlusOutlined />} onClick={openAddTask}>
                      新增部署任务
                    </Button>
                  )}
                </Empty>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(360px,1fr))] gap-4">
              {visibleTasks.map(renderTaskCard)}
            </div>
          )}
        </section>
      </div>

      <ProjectModal
        open={projectModalOpen}
        project={editingProject}
        onCancel={() => setProjectModalOpen(false)}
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
      <BatchDeployModal
        open={batchOpen}
        taskIds={selectedIds}
        onCancel={() => setBatchOpen(false)}
      />
    </div>
  );
}
