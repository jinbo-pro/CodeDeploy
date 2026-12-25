import { useEffect } from "react";
import { Button, Form, Input, InputNumber, Modal, Radio, Select, Space, Switch, Typography } from "antd";
import {
  BUILTIN_HOOKS,
  HOOK_STAGES,
  builtinMeta,
  createBuiltinHook,
  createCommandHook,
} from "../constants/hooks";
import { newId } from "../db";
import type { BuiltinHookName, HookItem, HookStage } from "../types";

interface HookItemModalProps {
  open: boolean;
  stage: HookStage;
  hook: HookItem | null;
  onCancel: () => void;
  onSubmit: (item: HookItem) => void;
}

interface FormValues {
  kind: "builtin" | "command";
  builtin?: BuiltinHookName;
  name?: string;
  description?: string;
  command?: string;
  cwd?: string;
  target?: "local" | "remote" | "auto";
  timeout?: number;
  continueOnError?: boolean;
  allowFailure?: boolean;
}

export default function HookItemModal({ open, stage, hook, onCancel, onSubmit }: HookItemModalProps) {
  const [form] = Form.useForm<FormValues>();
  const kind = Form.useWatch("kind", form) || "builtin";
  const target = Form.useWatch("target", form) || "auto";
  const stageMeta = HOOK_STAGES.find((s) => s.key === stage) || HOOK_STAGES[0];

  useEffect(() => {
    if (!open) return;
    if (hook) {
      form.setFieldsValue({
        kind: hook.kind,
        builtin: hook.builtin,
        name: hook.name,
        description: hook.description || "",
        command: hook.command || "",
        cwd: hook.cwd || "",
        target: hook.target || "auto",
        timeout: hook.timeout || 0,
        continueOnError: Boolean(hook.continueOnError),
        allowFailure: Boolean(hook.allowFailure),
      });
    } else {
      form.setFieldsValue({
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
  }, [open, hook, stage, stageMeta.defaultTarget, form]);

  const handleOk = async () => {
    let values: FormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    if (values.kind === "builtin") {
      if (!values.builtin) return;
      const base = hook?.kind === "builtin" ? hook : createBuiltinHook(values.builtin);
      const meta = builtinMeta(values.builtin);
      onSubmit({
        ...base,
        id: hook?.id || newId(),
        kind: "builtin",
        builtin: values.builtin,
        name: meta.name,
        description: meta.description,
        command: undefined,
        cwd: undefined,
        target: values.target || "auto",
        timeout: Number(values.timeout) || 0,
        continueOnError: Boolean(values.continueOnError),
        allowFailure: Boolean(values.allowFailure),
      });
      return;
    }
    const base = hook?.kind === "command" ? hook : createCommandHook(stage);
    onSubmit({
      ...base,
      id: hook?.id || newId(),
      kind: "command",
      builtin: undefined,
      name: (values.name || "").trim(),
      description: (values.description || "").trim(),
      command: (values.command || "").trim(),
      cwd: (values.cwd || "").trim(),
      target: values.target || "auto",
      timeout: Number(values.timeout) || 0,
      continueOnError: Boolean(values.continueOnError),
      allowFailure: Boolean(values.allowFailure),
    });
  };

  return (
    <Modal
      open={open}
      title={`${hook ? "编辑钩子" : "添加钩子"} · ${stageMeta.label}（${stageMeta.location}）`}
      width={580}
      onCancel={onCancel}
      destroyOnClose
      maskClosable={false}
      footer={
        <Space>
          <Button onClick={onCancel}>取消</Button>
          <Button type="primary" onClick={handleOk}>
            确定
          </Button>
        </Space>
      }
    >
      <Form form={form} layout="vertical" className="pt-2">
        <Form.Item label="钩子类型" name="kind">
          <Radio.Group
            options={[
              { label: "内置钩子", value: "builtin" },
              { label: "自定义命令", value: "command" },
            ]}
            optionType="button"
            buttonStyle="solid"
          />
        </Form.Item>

        {kind === "builtin" ? (
          <Form.Item label="内置钩子" name="builtin" rules={[{ required: true, message: "请选择内置钩子" }]}>
            <Select
              options={BUILTIN_HOOKS.map((item) => ({ label: item.label, value: item.name }))}
              placeholder="选择内置钩子"
            />
          </Form.Item>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-x-4">
              <Form.Item label="名称" name="name" rules={[{ required: true, message: "请输入钩子名称" }]}>
                <Input placeholder="例如：清理旧日志" maxLength={60} />
              </Form.Item>
              <Form.Item label="说明（可选）" name="description">
                <Input placeholder="钩子用途说明" maxLength={120} />
              </Form.Item>
            </div>
            <Form.Item label="命令" name="command" rules={[{ required: true, message: "请输入要执行的命令" }]}>
              <Input.TextArea rows={3} placeholder="本地示例：npm run lint；远程示例：ls -al /usr/local/app" className="font-mono text-xs" />
            </Form.Item>
            <div className="grid grid-cols-2 gap-x-4">
              <Form.Item label="执行位置" name="target">
                <Radio.Group
                  options={[
                    { label: "自动", value: "auto" },
                    { label: "本地", value: "local" },
                    { label: "远程", value: "remote" },
                  ]}
                />
              </Form.Item>
              <Form.Item
                label="工作目录（本地命令，可选）"
                name="cwd"
                extra={
                  <Typography.Text type="secondary" className="text-xs">
                    {target === "local" || target === "auto"
                      ? "留空默认使用项目路径，可填相对项目路径或绝对路径"
                      : "远程命令固定通过 SSH 执行，不使用工作目录"}
                  </Typography.Text>
                }
              >
                <Input placeholder="默认项目路径" disabled={target === "remote"} />
              </Form.Item>
            </div>
          </>
        )}

        <div className="grid grid-cols-2 gap-x-4">
          <Form.Item label="超时（毫秒）" name="timeout" extra="0 或留空表示不限制">
            <InputNumber min={0} step={1000} className="w-full" placeholder="0" />
          </Form.Item>
          <div className="pt-1">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[13px] text-[#4b5a53]">失败后继续后续钩子</span>
              <Form.Item name="continueOnError" valuePropName="checked" noStyle>
                <Switch size="small" />
              </Form.Item>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[13px] text-[#4b5a53]">非 0 退出仅告警</span>
              <Form.Item name="allowFailure" valuePropName="checked" noStyle>
                <Switch size="small" />
              </Form.Item>
            </div>
          </div>
        </div>
      </Form>
    </Modal>
  );
}
