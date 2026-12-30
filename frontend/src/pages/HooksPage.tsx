import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Copy,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Webhook,
} from "lucide-react";
import { toast } from "sonner";
import HookItemModal from "../components/HookItemModal";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { confirm } from "../components/ui/confirm";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { Field } from "../components/ui/field";
import { Input } from "../components/ui/input";
import { RadioOptions } from "../components/ui/radio-group";
import { Tip } from "../components/ui/tooltip";
import {
  HOOK_STAGES,
  cloneProfile,
  countProfileHooks,
  createProfileFromTemplate,
  targetLabel,
  templateLabel,
  type HookTemplate,
} from "../constants/hooks";
import { useDataStore } from "../stores/dataStore";
import { useRuntimeStore } from "../stores/runtimeStore";
import type { HookItem, HookProfile, HookStage } from "../types";
import { cn } from "../lib/utils";

const TEMPLATE_DESCRIPTIONS: Record<HookTemplate, string> = {
  frontend: "压缩 → 备份 → 上传 → 解压 → 通知",
  java: "备份 → 上传 → 重启 → 通知",
  blank: "从零开始自由编排",
};

export default function HooksPage() {
  const profiles = useDataStore((s) => s.hookProfiles);
  const saveHookProfile = useDataStore((s) => s.saveHookProfile);
  const deleteHookProfile = useDataStore((s) => s.deleteHookProfile);
  const tasks = useDataStore((s) => s.tasks);
  const runs = useRuntimeStore((s) => s.runs);
  const runningCount = Object.values(runs).filter((r) => r.status === "running" || r.status === "pending").length;
  const locked = runningCount > 0;

  const [activeId, setActiveId] = useState("");
  const [templateOpen, setTemplateOpen] = useState(false);
  const [template, setTemplate] = useState<HookTemplate>("frontend");
  const [templateName, setTemplateName] = useState("");
  const [templateError, setTemplateError] = useState("");
  const [hookModalOpen, setHookModalOpen] = useState(false);
  const [editingStage, setEditingStage] = useState<HookStage>("beforeUpload");
  const [editingHook, setEditingHook] = useState<HookItem | null>(null);

  const activeProfile = useMemo(() => profiles.find((p) => p.id === activeId) || null, [profiles, activeId]);

  useEffect(() => {
    if (profiles.length === 0) {
      if (activeId) setActiveId("");
      return;
    }
    if (!profiles.some((p) => p.id === activeId)) {
      setActiveId(profiles[0].id);
    }
  }, [profiles, activeId]);

  const updateProfile = async (profile: HookProfile, patch: Partial<HookProfile>) => {
    const updated: HookProfile = { ...profile, ...patch, updatedAt: Date.now() };
    await saveHookProfile(updated);
  };

  const openTemplate = () => {
    if (locked) {
      toast.warning("有任务正在运行，暂不能修改钩子方案");
      return;
    }
    setTemplate("frontend");
    setTemplateName(`钩子方案 ${profiles.length + 1}`);
    setTemplateError("");
    setTemplateOpen(true);
  };

  const handleCreate = async () => {
    if (!templateName.trim()) {
      setTemplateError("请输入方案名称");
      return;
    }
    const profile = createProfileFromTemplate(template, templateName.trim());
    await saveHookProfile(profile);
    setActiveId(profile.id);
    setTemplateOpen(false);
    toast.success(`已创建方案「${profile.name}」`);
  };

  const handleCopy = async () => {
    if (!activeProfile || locked) return;
    const copy = cloneProfile(activeProfile);
    await saveHookProfile(copy);
    setActiveId(copy.id);
    toast.success(`已复制方案「${activeProfile.name}」`);
  };

  const handleDelete = () => {
    if (!activeProfile || locked) return;
    const profile = activeProfile;
    const refCount = tasks.filter((t) => t.hookProfileId === profile.id).length;
    confirm({
      title: "删除钩子方案",
      content: `确定删除钩子方案「${profile.name}」吗？${
        refCount > 0 ? `已引用该方案的 ${refCount} 个部署任务将回到内置流程。` : "删除后不可恢复。"
      }`,
      okText: "删除",
      danger: true,
      onOk: async () => {
        await deleteHookProfile(profile.id);
        toast.success("方案已删除");
      },
    });
  };

  const handleReset = (nextTemplate: HookTemplate) => {
    if (!activeProfile || locked) return;
    const profile = activeProfile;
    confirm({
      title: "重置方案",
      content: `将「${profile.name}」重置为${templateLabel(nextTemplate)}？当前阶段编排会被替换。`,
      okText: "重置",
      onOk: async () => {
        const fresh = createProfileFromTemplate(nextTemplate, profile.name);
        await updateProfile(profile, { stages: fresh.stages, updatedAt: Date.now() });
        toast.success(`已重置为${templateLabel(nextTemplate)}`);
      },
    });
  };

  const openAddHook = (stage: HookStage) => {
    if (!activeProfile || locked) return;
    setEditingStage(stage);
    setEditingHook(null);
    setHookModalOpen(true);
  };

  const openEditHook = (stage: HookStage, hook: HookItem) => {
    if (!activeProfile || locked) return;
    setEditingStage(stage);
    setEditingHook(hook);
    setHookModalOpen(true);
  };

  const submitHook = async (item: HookItem) => {
    if (!activeProfile) return;
    const stages = { ...activeProfile.stages };
    const list = [...(stages[editingStage] || [])];
    const index = list.findIndex((h) => h.id === item.id);
    if (index >= 0) list[index] = item;
    else list.push(item);
    stages[editingStage] = list;
    await updateProfile(activeProfile, { stages });
    setHookModalOpen(false);
  };

  const removeHook = (stage: HookStage, hook: HookItem) => {
    if (!activeProfile || locked) return;
    const profile = activeProfile;
    confirm({
      title: "移除钩子",
      content: `确定从「${HOOK_STAGES.find((s) => s.key === stage)?.label}」阶段移除「${hook.name || hook.builtin}」吗？`,
      okText: "移除",
      danger: true,
      onOk: async () => {
        const stages = { ...profile.stages };
        stages[stage] = (stages[stage] || []).filter((h) => h.id !== hook.id);
        await updateProfile(profile, { stages });
        toast.success("钩子已移除");
      },
    });
  };

  const moveHook = async (stage: HookStage, index: number, delta: number) => {
    if (!activeProfile || locked) return;
    const list = [...(activeProfile.stages[stage] || [])];
    const target = index + delta;
    if (target < 0 || target >= list.length) return;
    const [item] = list.splice(index, 1);
    list.splice(target, 0, item);
    await updateProfile(activeProfile, { stages: { ...activeProfile.stages, [stage]: list } });
  };

  return (
    <div className="mx-auto flex h-full max-w-[1360px] gap-4 px-6 py-5">
      {/* 左侧方案列表 */}
      <aside className="flex w-[260px] shrink-0 flex-col">
        <div className="mb-3 flex items-end justify-between gap-2">
          <div>
            <h1 className="m-0 flex items-center gap-2 text-[20px] font-bold text-foreground">
              <Webhook className="size-5 text-primary" />
              钩子管理
            </h1>
            <p className="mb-0 mt-1 text-[12.5px] text-muted-foreground">按阶段编排内置钩子与自定义命令</p>
          </div>
          <Button size="sm" onClick={openTemplate} disabled={locked}>
            <Plus className="size-3.5" />
            新增方案
          </Button>
        </div>
        {locked && (
          <div className="mb-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
            有 {runningCount} 个任务正在运行，运行期间禁止修改方案。
          </div>
        )}
        <div className="flex-1 overflow-auto rounded-xl border border-border bg-card p-2 shadow-xs">
          {profiles.length === 0 ? (
            <div className="px-3 py-8 text-center text-[12.5px] leading-relaxed text-muted-foreground">
              还没有钩子方案。新增方案后，可以自由组合内置钩子和自定义命令钩子，再在部署任务中选用。
            </div>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {profiles.map((profile) => {
                const active = profile.id === activeId;
                return (
                  <li
                    key={profile.id}
                    onClick={() => setActiveId(profile.id)}
                    className={cn(
                      "cursor-pointer rounded-md border px-3 py-2.5 transition-colors",
                      active ? "border-primary/35 bg-primary/10" : "border-transparent hover:border-border hover:bg-accent/50",
                    )}
                  >
                    <div className={cn("truncate text-[13.5px] font-semibold", active ? "text-primary" : "text-foreground")}>
                      {profile.name}
                    </div>
                    <div className="mt-0.5 truncate text-[12px] text-muted-foreground">
                      {profile.description || "未填写说明"}
                    </div>
                    <div className="mt-1 text-[11.5px] text-primary">{countProfileHooks(profile)} 个钩子</div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>

      {/* 右侧阶段编排 */}
      <section className="flex min-w-0 flex-1 flex-col">
        {activeProfile ? (
          <>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-xs">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
                <Input
                  key={`${activeProfile.id}-name`}
                  defaultValue={activeProfile.name}
                  maxLength={60}
                  placeholder="方案名称"
                  disabled={locked}
                  className="max-w-[240px] font-semibold"
                  onBlur={(e) => {
                    const value = e.target.value.trim();
                    if (value && value !== activeProfile.name) {
                      updateProfile(activeProfile, { name: value });
                    } else if (!value) {
                      e.target.value = activeProfile.name;
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  }}
                />
                <Input
                  key={`${activeProfile.id}-desc`}
                  defaultValue={activeProfile.description || ""}
                  maxLength={120}
                  placeholder="方案说明（可选）"
                  disabled={locked}
                  className="max-w-[340px]"
                  onBlur={(e) => {
                    const value = e.target.value.trim();
                    if (value !== (activeProfile.description || "")) {
                      updateProfile(activeProfile, { description: value });
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  }}
                />
              </div>
              <div className="flex items-center gap-1.5">
                <Button variant="outline" size="sm" onClick={handleCopy} disabled={locked}>
                  <Copy className="size-3.5" />
                  复制方案
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm" disabled={locked}>
                      <RotateCcw className="size-3.5" />
                      重置
                      <ChevronDown className="size-3" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => handleReset("frontend")}>重置为前端默认流程</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => handleReset("java")}>重置为 Java 默认流程</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => handleReset("blank")}>重置为空白方案</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={handleDelete}
                  disabled={locked}
                >
                  <Trash2 className="size-3.5" />
                  删除方案
                </Button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-auto pr-1">
              {countProfileHooks(activeProfile) === 0 && (
                <div className="mb-3 rounded-md border border-primary/15 bg-primary/5 px-3 py-2 text-[12.5px] text-primary">
                  该方案还没有任何钩子，选用后部署只会建立服务器连接（连接测试仍可用），不执行上传等动作。
                </div>
              )}
              <div className="flex flex-col gap-3">
                {HOOK_STAGES.map((stage) => {
                  const list = activeProfile.stages?.[stage.key] || [];
                  return (
                    <Card key={stage.key} className="gap-0 overflow-hidden py-0">
                      <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-[#fafcfb] px-3.5 py-2.5 dark:bg-muted/30">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="text-[14px] font-semibold text-foreground">{stage.label}</span>
                          <Badge variant="success">{stage.location}</Badge>
                          <span className="truncate text-[12px] text-muted-foreground">{stage.description}</span>
                        </div>
                        <Button size="sm" variant="outline" onClick={() => openAddHook(stage.key)} disabled={locked}>
                          <Plus className="size-3.5" />
                          添加钩子
                        </Button>
                      </div>
                      <div className={cn(list.length === 0 ? "px-3.5 py-2.5" : "flex flex-col gap-2 px-3 py-2.5")}>
                        {list.length === 0 ? (
                          <div className="text-[12.5px] text-muted-foreground/70">暂未配置钩子</div>
                        ) : (
                          list.map((hook, index) => (
                            <div
                              key={hook.id}
                              className="flex items-start gap-3 rounded-md border border-border/80 bg-[#fbfdfc] px-3 py-2 dark:bg-muted/20"
                            >
                              <div className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11.5px] font-semibold text-primary">
                                {index + 1}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Badge variant={hook.kind === "builtin" ? "success" : "info"}>
                                    {hook.kind === "builtin" ? "内置钩子" : targetLabel(hook.target)}
                                  </Badge>
                                  <span className="text-[13px] font-semibold text-foreground">
                                    {hook.name || hook.builtin}
                                  </span>
                                  {hook.description && (
                                    <span className="truncate text-[12px] text-muted-foreground">{hook.description}</span>
                                  )}
                                </div>
                                {hook.kind === "command" && hook.command && (
                                  <code className="mt-1 block truncate rounded bg-muted px-2 py-1 font-mono text-[12px] text-foreground/80">
                                    {hook.command}
                                  </code>
                                )}
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                  {hook.timeout ? <Badge variant="warning">超时 {hook.timeout}ms</Badge> : null}
                                  {hook.cwd ? <Badge variant="muted">目录 {hook.cwd}</Badge> : null}
                                  {hook.continueOnError && <Badge variant="muted">失败继续</Badge>}
                                  {hook.allowFailure && <Badge variant="muted">非 0 仅告警</Badge>}
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-0.5">
                                <Tip content="上移">
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    disabled={locked || index === 0}
                                    onClick={() => moveHook(stage.key, index, -1)}
                                  >
                                    <ArrowUp className="size-3.5" />
                                  </Button>
                                </Tip>
                                <Tip content="下移">
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    disabled={locked || index === list.length - 1}
                                    onClick={() => moveHook(stage.key, index, 1)}
                                  >
                                    <ArrowDown className="size-3.5" />
                                  </Button>
                                </Tip>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 px-2 text-[12.5px]"
                                  disabled={locked}
                                  onClick={() => openEditHook(stage.key, hook)}
                                >
                                  <Pencil className="size-3.5" />
                                  编辑
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                                  disabled={locked}
                                  onClick={() => removeHook(stage.key, hook)}
                                >
                                  <Trash2 className="size-3.5" />
                                </Button>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </Card>
                  );
                })}
              </div>
              <div className="mt-3 rounded-md bg-muted/70 px-3 py-2 text-[12px] leading-relaxed text-muted-foreground">
                提示：阶段执行顺序固定为 上传前 → 连接后 → 上传 → 上传后 → 部署成功 / 部署失败，同一阶段内的钩子按列表顺序依次执行。
                部署任务选用方案后，构建命令仍会先执行（除非快捷部署 / 连接测试），之后按方案阶段执行并替代内置流水线。
              </div>
            </div>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-border bg-card">
            <div className="flex flex-col items-center gap-1.5 text-center">
              <div className="text-[14px] font-medium text-foreground">请选择或新增钩子方案</div>
              <div className="text-[12.5px] text-muted-foreground">方案可自由组合内置钩子与自定义命令钩子，选中部署任务后生效。</div>
            </div>
          </div>
        )}
      </section>

      {/* 新增方案弹窗 */}
      <Dialog open={templateOpen} onOpenChange={(next) => !next && setTemplateOpen(false)}>
        <DialogContent className="max-w-[480px]">
          <DialogHeader>
            <DialogTitle>新增钩子方案</DialogTitle>
            <DialogDescription className="sr-only">选择模板与名称</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3.5 pt-1">
            <Field label="方案名称" required error={templateError}>
              <Input
                value={templateName}
                onChange={(e) => {
                  setTemplateName(e.target.value);
                  if (templateError) setTemplateError("");
                }}
                maxLength={60}
                placeholder="例如：前端生产部署"
              />
            </Field>
            <Field label="初始模板">
              <RadioOptions
                vertical
                value={template}
                onChange={(v) => setTemplate(v as HookTemplate)}
                options={[
                  { label: "前端默认流程", value: "frontend", description: TEMPLATE_DESCRIPTIONS.frontend },
                  { label: "Java 默认流程", value: "java", description: TEMPLATE_DESCRIPTIONS.java },
                  { label: "空白方案", value: "blank", description: TEMPLATE_DESCRIPTIONS.blank },
                ]}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTemplateOpen(false)}>
              取消
            </Button>
            <Button onClick={handleCreate}>创建</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <HookItemModal
        open={hookModalOpen}
        stage={editingStage}
        hook={editingHook}
        onCancel={() => setHookModalOpen(false)}
        onSubmit={submitHook}
      />
    </div>
  );
}
