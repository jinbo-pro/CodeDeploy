import { newId } from "../db";
import type {
  Project,
  RestartStrategy,
  Server,
  Workflow,
  WorkflowBuildNode,
  WorkflowCommandNode,
  WorkflowDeployNode,
  WorkflowNode,
  WorkflowNodeType,
  WorkflowNotifyNode,
  WorkflowRunCondition,
  WorkflowStage,
} from "../types";

export type WorkflowTemplate = "blank" | "java-cluster";

export const RESTART_STRATEGIES: {
  value: RestartStrategy;
  label: string;
  description: string;
}[] = [
  {
    value: "rolling_strict",
    label: "滚动重启 · 全部通过",
    description: "按服务器顺序逐台重启并执行健康检查，前一台通过后再重启下一台；任意一台失败则立即中断部署，后续阶段不再执行。",
  },
  {
    value: "rolling_any",
    label: "滚动重启 · 可用即可",
    description: "按顺序逐台重启并执行健康检查；单台失败继续下一台，只要至少一台健康即视为成功，全部失败才判定失败。",
  },
  {
    value: "batch",
    label: "批量重启 · 仅输出结果",
    description: "并行重启全部服务器并并行执行健康检查，仅输出逐台结果与汇总，不因失败中断，由用户根据日志判断。",
  },
];

export const WORKFLOW_RUN_CONDITIONS: {
  value: WorkflowRunCondition;
  label: string;
  description: string;
}[] = [
  { value: "success", label: "成功时", description: "工作流正常推进到该节点时执行" },
  { value: "failure", label: "失败时", description: "前序阶段失败时执行（如失败通知）" },
  { value: "always", label: "总是", description: "无论成功失败都执行" },
];

export function restartStrategyLabel(strategy?: string): string {
  switch (strategy) {
    case "rolling_any":
      return "滚动·可用即可";
    case "batch":
      return "批量·仅输出";
    default:
      return "滚动·全部通过";
  }
}

export function workflowNodeTypeLabel(type: WorkflowNodeType): string {
  switch (type) {
    case "build":
      return "构建";
    case "deploy":
      return "部署服务";
    case "command":
      return "执行命令";
    case "notify":
      return "通知";
  }
}

export function conditionLabel(cond?: string): string {
  switch (cond) {
    case "failure":
      return "失败时";
    case "always":
      return "总是";
    default:
      return "成功时";
  }
}

export function createBuildNode(partial?: Partial<WorkflowBuildNode>): WorkflowBuildNode {
  return {
    id: newId(),
    type: "build",
    name: "构建项目",
    enabled: true,
    command: "",
    ...partial,
  };
}

export function createDeployNode(partial?: Partial<WorkflowDeployNode>): WorkflowDeployNode {
  return {
    id: newId(),
    type: "deploy",
    name: "部署服务",
    enabled: true,
    artifactType: "java",
    artifactPath: "",
    servers: [],
    autoCreateDir: true,
    backup: "none",
    skipRestart: false,
    restartCommand: "./restart.sh",
    elevateToRoot: false,
    restartStrategy: "rolling_strict",
    healthCheck: { command: "", timeoutMs: 60000, attempts: 5, intervalMs: 2000 },
    autoRollback: false,
    zipName: "",
    autoExtract: true,
    stripComponents: 1,
    ...partial,
  };
}

export function createCommandNode(partial?: Partial<WorkflowCommandNode>): WorkflowCommandNode {
  return {
    id: newId(),
    type: "command",
    name: "执行命令",
    enabled: true,
    command: "",
    target: "local",
    servers: [],
    cwd: "",
    timeoutMs: 0,
    runOn: "success",
    ...partial,
  };
}

export function createNotifyNode(partial?: Partial<WorkflowNotifyNode>): WorkflowNotifyNode {
  return {
    id: newId(),
    type: "notify",
    name: "发送通知",
    enabled: true,
    title: "",
    message: "",
    runOn: "success",
    ...partial,
  };
}

export function createNodeByType(type: WorkflowNodeType): WorkflowNode {
  switch (type) {
    case "build":
      return createBuildNode();
    case "deploy":
      return createDeployNode();
    case "command":
      return createCommandNode();
    case "notify":
      return createNotifyNode();
  }
}

export function createStage(name = "新阶段", nodes: WorkflowNode[] = []): WorkflowStage {
  return { id: newId(), name, nodes };
}

export function createWorkflow(template: WorkflowTemplate, projectId: string, name = ""): Workflow {
  const now = Date.now();
  if (template === "java-cluster") {
    return {
      id: newId(),
      projectId,
      name: name || "Java 集群部署工作流",
      description: "一次构建全部模块，按服务并行部署到各自服务器集群",
      stages: [
        createStage("构建阶段", [
          createBuildNode({ name: "Maven 构建全部模块", command: "mvn clean package -DskipTests" }),
        ]),
        createStage("部署阶段", [createDeployNode({ name: "部署服务" })]),
        createStage("收尾阶段", [
          createNotifyNode({
            name: "完成通知",
            title: "CodeDeploy · 工作流完成",
            message: "工作流「{{workflow.name}}」已执行完成",
          }),
        ]),
      ],
      concurrency: 3,
      failFast: true,
      createdAt: now,
      updatedAt: now,
    };
  }
  return {
    id: newId(),
    projectId,
    name: name || "新建工作流",
    stages: [createStage("构建阶段"), createStage("部署阶段"), createStage("收尾阶段")],
    concurrency: 3,
    failFast: true,
    createdAt: now,
    updatedAt: now,
  };
}

export function cloneWorkflow(source: Workflow): Workflow {
  const now = Date.now();
  return {
    ...source,
    id: newId(),
    name: `${source.name} 副本`,
    updatedAt: now,
    createdAt: now,
    runtime: undefined,
    stages: source.stages.map((stage) => ({
      ...stage,
      id: newId(),
      nodes: stage.nodes.map((node) => ({ ...node, id: newId() }) as WorkflowNode),
    })),
  };
}

export function enabledWorkflowStages(workflow: Workflow): WorkflowStage[] {
  return workflow.stages
    .map((stage) => ({
      ...stage,
      nodes: stage.nodes.filter((node) => node.enabled !== false),
    }))
    .filter((stage) => stage.nodes.length > 0);
}

export function nodeSummaryText(node: WorkflowNode, servers: Server[]): string {
  switch (node.type) {
    case "build":
      return node.command ? node.command : "未配置构建命令";
    case "deploy": {
      const count = node.servers.length;
      const targetNames = node.servers
        .map((tgt) => servers.find((s) => s.id === tgt.serverId)?.name || "已删除服务器")
        .join("、");
      const strategy = node.skipRestart ? "仅上传" : restartStrategyLabel(node.restartStrategy);
      return `${count} 台服务器（${targetNames || "未配置"}） · ${strategy}`;
    }
    case "command":
      return `${node.target === "remote" ? `远程 ${node.servers.length} 台` : "本地"} · ${node.command || "未配置命令"}`;
    case "notify":
      return node.title || "系统通知";
  }
}

export interface WorkflowValidationIssue {
  key: string;
  nodeId?: string;
  stageId?: string;
  message: string;
}

export function validateWorkflow(workflow: Workflow, project: Project | null | undefined, servers: Server[]): WorkflowValidationIssue[] {
  const issues: WorkflowValidationIssue[] = [];
  if (!workflow.name.trim()) {
    issues.push({ key: "name", message: "请填写工作流名称" });
  }
  if (!project) {
    issues.push({ key: "project", message: "工作流所属项目不存在，请重新选择项目" });
  }
  if (!Array.isArray(workflow.stages) || workflow.stages.length === 0) {
    issues.push({ key: "stages", message: "至少需要一个阶段" });
    return issues;
  }
  const stageIds = new Set<string>();
  const nodeIds = new Set<string>();
  let enabledCount = 0;

  for (const stage of workflow.stages) {
    if (stageIds.has(stage.id)) {
      issues.push({ key: "stage", stageId: stage.id, message: `阶段「${stage.name}」ID 重复` });
    }
    stageIds.add(stage.id);
    for (const node of stage.nodes) {
      if (nodeIds.has(node.id)) {
        issues.push({ key: "node", nodeId: node.id, message: "节点 ID 重复，请删除后重新添加" });
      }
      nodeIds.add(node.id);
      const disabled = node.enabled === false;
      if (!disabled) enabledCount += 1;
      if (!node.name.trim()) {
        issues.push({ key: "node.name", nodeId: node.id, stageId: stage.id, message: "节点名称不能为空" });
      }
      if (disabled) continue;

      if (node.type === "build") {
        if (!node.command.trim()) {
          issues.push({ key: "build.command", nodeId: node.id, stageId: stage.id, message: "构建节点需要填写构建命令" });
        }
      } else if (node.type === "deploy") {
        if (!node.artifactPath.trim()) {
          issues.push({ key: "deploy.artifact", nodeId: node.id, stageId: stage.id, message: "请填写产物路径" });
        }
        if (node.servers.length === 0) {
          issues.push({ key: "deploy.servers", nodeId: node.id, stageId: stage.id, message: "请至少添加一台目标服务器" });
        }
        const seen = new Set<string>();
        for (const target of node.servers) {
          const server = servers.find((s) => s.id === target.serverId);
          if (!target.serverId) {
            issues.push({ key: "deploy.server", nodeId: node.id, stageId: stage.id, message: "存在未选择服务器的目标项" });
            continue;
          }
          if (!server) {
            issues.push({ key: "deploy.server", nodeId: node.id, stageId: stage.id, message: "目标服务器已被删除，请重新选择" });
            continue;
          }
          const targetKey = `${target.serverId}|${target.remotePath.trim()}`;
          if (seen.has(targetKey)) {
            issues.push({
              key: "deploy.server",
              nodeId: node.id,
              stageId: stage.id,
              message: `服务器「${server.name}」的相同远端路径重复配置，请移除多余项`,
            });
          }
          seen.add(targetKey);
          if (!target.remotePath.trim()) {
            issues.push({
              key: "deploy.remotePath",
              nodeId: node.id,
              stageId: stage.id,
              message: `服务器「${server.name}」未配置远端路径`,
            });
          } else if (!target.remotePath.trim().startsWith("/")) {
            issues.push({
              key: "deploy.remotePath",
              nodeId: node.id,
              stageId: stage.id,
              message: `服务器「${server.name}」的远端路径必须为绝对路径（以 / 开头）`,
            });
          }
          if (node.elevateToRoot && !node.skipRestart && server.username.trim().toLowerCase() !== "root" && !server.rootPassword) {
            issues.push({
              key: "deploy.elevate",
              nodeId: node.id,
              stageId: stage.id,
              message: `服务器「${server.name}」未配置 root 密码，无法开启提权`,
            });
          }
        }
      } else if (node.type === "command") {
        if (!node.command.trim()) {
          issues.push({ key: "command", nodeId: node.id, stageId: stage.id, message: "请填写要执行的命令" });
        }
        if (node.target === "remote") {
          if (node.servers.length === 0) {
            issues.push({ key: "command.servers", nodeId: node.id, stageId: stage.id, message: "远程命令需要至少选择一台服务器" });
          }
          for (const id of node.servers) {
            if (!servers.some((s) => s.id === id)) {
              issues.push({ key: "command.servers", nodeId: node.id, stageId: stage.id, message: "命令节点引用的服务器已被删除" });
              break;
            }
          }
        }
      }
    }
  }
  if (enabledCount === 0) {
    issues.push({ key: "nodes", message: "工作流至少需要一个启用的节点" });
  }
  return issues;
}

export function collectWorkflowWarnings(workflow: Workflow, servers: Server[]): string[] {
  const warnings: string[] = [];
  for (const stage of workflow.stages) {
    for (const node of stage.nodes) {
      if (node.enabled === false) continue;
      if (node.type === "deploy") {
        if (!node.skipRestart && !node.healthCheck?.command.trim()) {
          warnings.push(`节点「${node.name}」未配置健康检查命令，将仅以重启命令退出码判断是否成功`);
        }
        if (node.autoRollback && (node.backup !== "remote" || node.artifactType !== "java")) {
          warnings.push(`节点「${node.name}」开启失败自动回滚，但仅在 Java 产物 + 远程备份时生效`);
        }
        for (const target of node.servers) {
          if (!servers.some((s) => s.id === target.serverId)) {
            warnings.push(`节点「${node.name}」引用了已被删除的服务器`);
            break;
          }
        }
      }
    }
  }
  return Array.from(new Set(warnings));
}
