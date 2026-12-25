import { newId } from "../db";
import type {
  BuiltinHookName,
  HookItem,
  HookProfile,
  HookStage,
  HookTarget,
} from "../types";

export interface HookStageMeta {
  key: HookStage;
  label: string;
  location: string;
  description: string;
  defaultTarget: HookTarget | "auto";
}

export const HOOK_STAGES: HookStageMeta[] = [
  {
    key: "beforeUpload",
    label: "上传前",
    location: "本地",
    description: "文件上传前在本地执行，例如构建、压缩产物",
    defaultTarget: "local",
  },
  {
    key: "afterConnect",
    label: "连接后",
    location: "远程",
    description: "连接服务器后、上传前执行，例如备份、清理目录",
    defaultTarget: "remote",
  },
  {
    key: "upload",
    label: "上传",
    location: "远程",
    description: "每个部署目录执行一次，例如上传文件",
    defaultTarget: "remote",
  },
  {
    key: "afterUpload",
    label: "上传后",
    location: "远程",
    description: "上传完成后执行，例如解压、重启服务",
    defaultTarget: "remote",
  },
  {
    key: "onSuccess",
    label: "部署成功",
    location: "自动",
    description: "全部部署成功后的收尾，例如完成通知",
    defaultTarget: "auto",
  },
  {
    key: "onError",
    label: "部署失败",
    location: "自动",
    description: "部署失败后的回滚或失败通知",
    defaultTarget: "auto",
  },
];

export const HOOK_STAGE_KEYS: HookStage[] = HOOK_STAGES.map((s) => s.key);

export interface BuiltinHookMeta {
  name: BuiltinHookName;
  label: string;
  description: string;
}

export const BUILTIN_HOOKS: BuiltinHookMeta[] = [
  { name: "compress", label: "compress · 本地产物压缩", description: "前端项目目录打包为 tar.gz，文件产物直接使用" },
  { name: "backup", label: "backup · 备份", description: "按任务备份方式执行本地备份或远程重命名备份" },
  { name: "upload", label: "upload · 上传文件", description: "上传产物到当前部署目录（Java 为临时文件 + 原子替换）" },
  { name: "extract", label: "extract · 解压文件", description: "在远程部署目录解压 tar.gz（前端项目）" },
  { name: "restart", label: "restart · 重启服务", description: "在 jar 所在目录执行重启命令（Java 项目）" },
  { name: "notify", label: "notify · 完成通知", description: "发送 Windows 完成通知" },
];

export function builtinMeta(name: BuiltinHookName): BuiltinHookMeta {
  return BUILTIN_HOOKS.find((item) => item.name === name) || { name, label: name, description: "" };
}

export function createBuiltinHook(name: BuiltinHookName): HookItem {
  const meta = builtinMeta(name);
  return {
    id: newId(),
    kind: "builtin",
    builtin: name,
    name: meta.name,
    description: meta.description,
    target: "auto",
    timeout: 0,
    continueOnError: false,
    allowFailure: false,
  };
}

export function createCommandHook(stage: HookStage): HookItem {
  const meta = HOOK_STAGES.find((s) => s.key === stage) || HOOK_STAGES[0];
  return {
    id: newId(),
    kind: "command",
    name: "",
    description: "",
    command: "",
    cwd: "",
    target: meta.defaultTarget,
    timeout: 0,
    continueOnError: false,
    allowFailure: false,
  };
}

export function emptyStages(): Record<HookStage, HookItem[]> {
  return {
    beforeUpload: [],
    afterConnect: [],
    upload: [],
    afterUpload: [],
    onSuccess: [],
    onError: [],
  };
}

export type HookTemplate = "frontend" | "java" | "blank";

export function templateLabel(template: HookTemplate): string {
  if (template === "frontend") return "前端默认流程";
  if (template === "java") return "Java 默认流程";
  return "空白方案";
}

export function createProfileFromTemplate(template: HookTemplate, name: string): HookProfile {
  const now = Date.now();
  const stages = emptyStages();
  if (template === "frontend") {
    stages.beforeUpload = [createBuiltinHook("compress")];
    stages.afterConnect = [createBuiltinHook("backup")];
    stages.upload = [createBuiltinHook("upload")];
    stages.afterUpload = [createBuiltinHook("extract")];
    stages.onSuccess = [createBuiltinHook("notify")];
  } else if (template === "java") {
    stages.afterConnect = [createBuiltinHook("backup")];
    stages.upload = [createBuiltinHook("upload")];
    stages.afterUpload = [createBuiltinHook("restart")];
    stages.onSuccess = [createBuiltinHook("notify")];
  }
  return {
    id: newId(),
    name,
    description: template === "blank" ? "" : `${templateLabel(template)}`,
    stages,
    createdAt: now,
    updatedAt: now,
  };
}

export function cloneProfile(profile: HookProfile): HookProfile {
  const now = Date.now();
  const copy: HookProfile = JSON.parse(JSON.stringify(profile));
  copy.id = newId();
  copy.name = `${profile.name} 副本`;
  copy.createdAt = now;
  copy.updatedAt = now;
  for (const stage of HOOK_STAGE_KEYS) {
    const list = copy.stages?.[stage];
    if (Array.isArray(list)) {
      for (const item of list) item.id = newId();
    }
  }
  return copy;
}

export function countProfileHooks(profile?: HookProfile | null): number {
  if (!profile?.stages) return 0;
  return HOOK_STAGE_KEYS.reduce((sum, key) => {
    const list = profile.stages[key];
    return sum + (Array.isArray(list) ? list.length : 0);
  }, 0);
}

export function profileHasNotifyHook(profile?: HookProfile | null): boolean {
  if (!profile?.stages) return false;
  return HOOK_STAGE_KEYS.some((key) =>
    (profile.stages[key] || []).some((item) => item.kind === "builtin" && item.builtin === "notify"),
  );
}

export function targetLabel(target?: string): string {
  if (target === "local") return "本地";
  if (target === "remote") return "远程";
  return "自动";
}

export function normalizeStages(stages?: Partial<Record<HookStage, HookItem[]>> | null): Record<HookStage, HookItem[]> {
  const result = emptyStages();
  for (const key of HOOK_STAGE_KEYS) {
    const list = stages?.[key];
    result[key] = Array.isArray(list) ? list.map((item) => ({ ...item, id: item.id || newId() })) : [];
  }
  return result;
}
