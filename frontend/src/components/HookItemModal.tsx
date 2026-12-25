import { useEffect, useState } from "react";
import {
  BUILTIN_HOOKS,
  HOOK_STAGES,
  builtinMeta,
  createBuiltinHook,
  createCommandHook,
} from "../constants/hooks";
import { newId } from "../db";
import type { BuiltinHookName, HookItem, HookStage, HookTarget } from "../types";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Field } from "./ui/field";
import { Input, Textarea } from "./ui/input";
import { InputNumber } from "./ui/input-number";
import { RadioOptions } from "./ui/radio-group";
import { OptionSelect } from "./ui/select";
import { Switch } from "./ui/switch";

interface HookItemModalProps {
  open: boolean;
  stage: HookStage;
  hook: HookItem | null;
  onCancel: () => void;
  onSubmit: (item: HookItem) => void;
}

interface FormState {
  kind: "builtin" | "command";
  builtin?: BuiltinHookName;
  name: string;
  description: string;
  command: string;
  cwd: string;
  target: HookTarget | "auto";
  timeout: number | undefined;
  continueOnError: boolean;
  allowFailure: boolean;
}

export default function HookItemModal({ open, stage, hook, onCancel, onSubmit }: HookItemModalProps) {
  const stageMeta = HOOK_STAGES.find((s) => s.key === stage) || HOOK_STAGES[0];
  const [form, setForm] = useState<FormState>({
    kind: "builtin",
    builtin: "compress",
    name: "",
    description: "",
    command: "",
    cwd: "",
    target: "auto",
    timeout: 0,
    continueOnError: false,
    allowFailure: false,
  });
  const [errors, setErrors] = useState<{ builtin?: string; name?: string; command?: string }>({});

  useEffect(() => {
    if (!open) return;
    if (hook) {
      setForm({
        kind: hook.kind,
        builtin: hook.builtin,
        name: hook.name,
        description: hook.description || "",
        command: hook.command || "",
        cwd: hook.cwd || "",
        target: hook.target || "auto",
        timeout: hook.timeout ?? 0,
        continueOnError: Boolean(hook.continueOnError),
        allowFailure: Boolean(hook.allowFailure),
      });
    } else {
      setForm({
        kind: "builtin",
        builtin: stage === "afterUpload" ? "restart" : "compress",
        name: "",
        description: "",
        command: "",
        cwd: "",
        target: stageMeta.defaultTarget,
        timeout: 0,
        continueOnError: false,
        allowFailure: false,
      });
    }
    setErrors({});
  }, [open, hook, stage, stageMeta.defaultTarget]);

  const patch = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleOk = () => {
    if (form.kind === "builtin") {
      if (!form.builtin) {
        setErrors({ builtin: "请选择内置钩子" });
        return;
      }
      const meta = builtinMeta(form.builtin);
      const base = hook?.kind === "builtin" ? hook : createBuiltinHook(form.builtin);
      onSubmit({
        ...base,
        id: hook?.id || newId(),
        kind: "builtin",
        builtin: form.builtin,
        name: meta.name,
        description: meta.description,
        command: undefined,
        cwd: undefined,
        target: form.target || "auto",
        timeout: Number(form.timeout) || 0,
        continueOnError: form.continueOnError,
        allowFailure: form.allowFailure,
      });
      return;
    }
    const nextErrors: { name?: string; command?: string } = {};
    if (!form.name.trim()) nextErrors.name = "请输入钩子名称";
    if (!form.command.trim()) nextErrors.command = "请输入要执行的命令";
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    const base = hook?.kind === "command" ? hook : createCommandHook(stage);
    onSubmit({
      ...base,
      id: hook?.id || newId(),
      kind: "command",
      builtin: undefined,
      name: form.name.trim(),
      description: form.description.trim(),
      command: form.command.trim(),
      cwd: form.cwd.trim(),
      target: form.target || "auto",
      timeout: Number(form.timeout) || 0,
      continueOnError: form.continueOnError,
      allowFailure: form.allowFailure,
    });
  };

  const remoteTarget = form.target === "remote";

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="max-w-[580px]">
        <DialogHeader>
          <DialogTitle>
            {hook ? "编辑钩子" : "添加钩子"} · {stageMeta.label}（{stageMeta.location}）
          </DialogTitle>
          <DialogDescription className="sr-only">钩子配置</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3.5 pt-1">
          <Field label="钩子类型">
            <RadioOptions
              value={form.kind}
              onChange={(v) => patch("kind", v as FormState["kind"])}
              options={[
                { label: "内置钩子", value: "builtin" },
                { label: "自定义命令", value: "command" },
              ]}
            />
          </Field>

          {form.kind === "builtin" ? (
            <Field label="内置钩子" required error={errors.builtin}>
              <OptionSelect
                value={form.builtin}
                onChange={(v) => {
                  patch("builtin", v as BuiltinHookName | undefined);
                  if (errors.builtin) setErrors((prev) => ({ ...prev, builtin: undefined }));
                }}
                placeholder="选择内置钩子"
                options={BUILTIN_HOOKS.map((item) => ({ label: item.label, value: item.name }))}
              />
            </Field>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
                <Field label="名称" required error={errors.name}>
                  <Input
                    value={form.name}
                    onChange={(e) => {
                      patch("name", e.target.value);
                      if (errors.name) setErrors((prev) => ({ ...prev, name: undefined }));
                    }}
                    placeholder="例如：清理旧日志"
                    maxLength={60}
                  />
                </Field>
                <Field label="说明（可选）">
                  <Input
                    value={form.description}
                    onChange={(e) => patch("description", e.target.value)}
                    placeholder="钩子用途说明"
                    maxLength={120}
                  />
                </Field>
              </div>
              <Field label="命令" required error={errors.command}>
                <Textarea
                  value={form.command}
                  onChange={(e) => {
                    patch("command", e.target.value);
                    if (errors.command) setErrors((prev) => ({ ...prev, command: undefined }));
                  }}
                  rows={3}
                  placeholder="本地示例：npm run lint；远程示例：ls -al /usr/local/app"
                  className="font-mono text-xs"
                />
              </Field>
              <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
                <Field label="执行位置">
                  <RadioOptions
                    value={form.target}
                    onChange={(v) => patch("target", v as FormState["target"])}
                    options={[
                      { label: "自动", value: "auto" },
                      { label: "本地", value: "local" },
                      { label: "远程", value: "remote" },
                    ]}
                  />
                </Field>
                <Field
                  label="工作目录（本地命令，可选）"
                  extra={
                    remoteTarget
                      ? "远程命令固定通过 SSH 执行，不使用工作目录"
                      : "留空默认使用项目路径，可填相对项目路径或绝对路径"
                  }
                >
                  <Input
                    value={form.cwd}
                    onChange={(e) => patch("cwd", e.target.value)}
                    placeholder="默认项目路径"
                    disabled={remoteTarget}
                  />
                </Field>
              </div>
            </>
          )}

          <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
            <Field label="超时（毫秒）" extra="0 或留空表示不限制">
              <InputNumber
                value={form.timeout}
                onChange={(v) => patch("timeout", v)}
                min={0}
                step={1000}
                placeholder="0"
              />
            </Field>
            <div className="flex flex-col gap-2.5 pt-1">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[13px] text-foreground/80">失败后继续后续钩子</span>
                <Switch checked={form.continueOnError} onCheckedChange={(v) => patch("continueOnError", v)} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[13px] text-foreground/80">非 0 退出仅告警</span>
                <Switch checked={form.allowFailure} onCheckedChange={(v) => patch("allowFailure", v)} />
              </div>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            取消
          </Button>
          <Button onClick={handleOk}>确定</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
