import { useEffect, useState } from "react";
import { FileInput, PlugZap } from "lucide-react";
import { toast } from "sonner";
import { newId } from "../db";
import * as bridge from "../services/bridge";
import { buildSSHTarget } from "../services/deploy";
import { useDataStore } from "../stores/dataStore";
import type { Server, ServerAuthType } from "../types";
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
import { Input, InputGroup, Textarea } from "./ui/input";
import { InputNumber } from "./ui/input-number";
import { RadioOptions } from "./ui/radio-group";

interface ServerModalProps {
  open: boolean;
  server: Server | null;
  onCancel: () => void;
}

interface FormState {
  name: string;
  host: string;
  port: number | undefined;
  username: string;
  authType: ServerAuthType;
  password: string;
  privateKey: string;
  passphrase: string;
  rootPassword: string;
}

const EMPTY_FORM: FormState = {
  name: "",
  host: "",
  port: 22,
  username: "",
  authType: "password",
  password: "",
  privateKey: "",
  passphrase: "",
  rootPassword: "",
};

type FormErrors = Partial<Record<"name" | "host" | "port" | "username" | "password" | "privateKey", string>>;

export default function ServerModal({ open, server, onCancel }: ServerModalProps) {
  const saveServer = useDataStore((s) => s.saveServer);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [errors, setErrors] = useState<FormErrors>({});
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (server) {
      setForm({
        name: server.name,
        host: server.host,
        port: server.port || 22,
        username: server.username,
        authType: server.authType,
        password: server.password || "",
        privateKey: server.privateKey || "",
        passphrase: server.passphrase || "",
        rootPassword: server.rootPassword || "",
      });
    } else {
      setForm({ ...EMPTY_FORM });
    }
    setErrors({});
  }, [open, server]);

  const patch = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (errors[key as keyof FormErrors]) {
      setErrors((prev) => ({ ...prev, [key]: undefined }));
    }
  };

  const validate = (requireAuth = true): FormErrors => {
    const next: FormErrors = {};
    if (!form.name.trim()) next.name = "请输入服务器名称";
    if (!form.host.trim()) next.host = "请输入主机地址";
    if (form.port === undefined || !Number.isInteger(form.port) || form.port < 1 || form.port > 65535) {
      next.port = "端口范围为 1-65535";
    }
    if (!form.username.trim()) next.username = "请输入用户名";
    if (requireAuth) {
      if (form.authType === "password" && !form.password) next.password = "请输入密码";
      if (form.authType === "privateKey" && !form.privateKey.trim()) next.privateKey = "请粘贴私钥内容或从文件导入";
    }
    return next;
  };

  const isRootUser = form.username.trim() === "root";

  // SSH 用户已是 root 时，root 密码直接复用登录密码，无需单独填写。
  const effectiveRootPassword = isRootUser
    ? form.authType === "password"
      ? form.password
      : form.rootPassword
    : form.rootPassword;

  const toTarget = () =>
    buildSSHTarget({
      id: server?.id || "temp",
      name: form.name || "temp",
      host: form.host.trim(),
      port: form.port || 22,
      username: form.username.trim(),
      authType: form.authType,
      password: form.authType === "password" ? form.password : "",
      privateKey: form.authType === "privateKey" ? form.privateKey : "",
      passphrase: form.authType === "privateKey" ? form.passphrase : "",
      rootPassword: effectiveRootPassword,
      createdAt: 0,
      updatedAt: 0,
    });

  const handleTest = async () => {
    const nextErrors = validate(true);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    setTesting(true);
    const toastId = toast.loading("正在测试连接...");
    try {
      await bridge.testConnection(toTarget());
      toast.success(`连接成功：${form.username.trim()}@${form.host.trim()}:${form.port || 22}`, { id: toastId });
    } catch (error) {
      toast.error(`连接失败：${bridge.errorMessage(error)}`, { id: toastId });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    const nextErrors = validate(true);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    setSaving(true);
    try {
      const now = Date.now();
      const record: Server = {
        id: server?.id || newId(),
        name: form.name.trim(),
        host: form.host.trim(),
        port: form.port || 22,
        username: form.username.trim(),
        authType: form.authType,
        password: form.authType === "password" ? form.password : undefined,
        privateKey: form.authType === "privateKey" ? form.privateKey : undefined,
        passphrase: form.authType === "privateKey" ? form.passphrase || undefined : undefined,
        rootPassword: effectiveRootPassword || undefined,
        createdAt: server?.createdAt || now,
        updatedAt: now,
      };
      await saveServer(record);
      toast.success(server ? "服务器已更新" : "服务器已添加");
      onCancel();
    } catch (error) {
      toast.error(`保存失败：${bridge.errorMessage(error)}`);
    } finally {
      setSaving(false);
    }
  };

  const handleImportKey = async () => {
    try {
      const selected = await bridge.selectFile("选择私钥文件");
      if (!selected) return;
      const content = await bridge.readTextFile(selected);
      setForm((prev) => ({ ...prev, privateKey: content, authType: "privateKey" }));
      setErrors((prev) => ({ ...prev, privateKey: undefined }));
      toast.success("私钥已导入");
    } catch (error) {
      toast.error(`导入私钥失败：${bridge.errorMessage(error)}`);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="max-w-[620px]">
        <DialogHeader>
          <DialogTitle>{server ? "编辑服务器" : "新增服务器"}</DialogTitle>
          <DialogDescription className="sr-only">服务器连接配置</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3.5 pt-1">
          <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
            <Field label="名称" required error={errors.name}>
              <Input
                value={form.name}
                onChange={(e) => patch("name", e.target.value)}
                placeholder="例如：测试服务器"
                maxLength={60}
              />
            </Field>
            <Field label="主机" required error={errors.host}>
              <Input value={form.host} onChange={(e) => patch("host", e.target.value)} placeholder="例如：192.168.2.253" />
            </Field>
            <Field label="端口" required error={errors.port}>
              <InputNumber value={form.port} onChange={(v) => patch("port", v)} min={1} max={65535} />
            </Field>
            <Field label="用户名" required error={errors.username}>
              <Input
                value={form.username}
                onChange={(e) => patch("username", e.target.value)}
                placeholder="例如：root"
                autoComplete="off"
              />
            </Field>
          </div>

          <Field label="认证方式">
            <RadioOptions
              value={form.authType}
              onChange={(v) => patch("authType", v as ServerAuthType)}
              options={[
                { label: "密码", value: "password" },
                { label: "私钥", value: "privateKey" },
              ]}
            />
          </Field>

          {form.authType === "password" ? (
            <Field label="密码" required error={errors.password}>
              <Input
                type="password"
                value={form.password}
                onChange={(e) => patch("password", e.target.value)}
                placeholder="服务器登录密码"
                autoComplete="new-password"
              />
            </Field>
          ) : (
            <>
              <Field
                label={
                  <span className="flex w-full items-center justify-between">
                    <span>私钥内容</span>
                    <Button variant="link" size="xs" className="ml-auto" onClick={handleImportKey}>
                      <FileInput className="size-3.5" />
                      从文件导入
                    </Button>
                  </span>
                }
                required
                error={errors.privateKey}
              >
                <Textarea
                  value={form.privateKey}
                  onChange={(e) => patch("privateKey", e.target.value)}
                  rows={6}
                  placeholder={"-----BEGIN OPENSSH PRIVATE KEY-----\n...\n-----END OPENSSH PRIVATE KEY-----"}
                  className="font-mono text-xs"
                />
              </Field>
              <Field label="私钥口令（可选）">
                <Input
                  type="password"
                  value={form.passphrase}
                  onChange={(e) => patch("passphrase", e.target.value)}
                  placeholder="私钥有口令时填写"
                  autoComplete="new-password"
                />
              </Field>
            </>
          )}

          {!isRootUser && (
            <Field
              label="root 密码（可选）"
              extra="用于 Java 任务「提权切换 root」时执行 su root，SSH 用户已是 root 时不会使用。"
            >
              <Input
                type="password"
                value={form.rootPassword}
                onChange={(e) => patch("rootPassword", e.target.value)}
                placeholder="未配置则 Java 任务无法开启提权"
                autoComplete="new-password"
              />
            </Field>
          )}
        </div>

        <DialogFooter className="sm:justify-between">
          <Button variant="outline" onClick={handleTest} loading={testing}>
            <PlugZap className="size-3.5" />
            测试连接
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={onCancel}>
              取消
            </Button>
            <Button onClick={handleSave} loading={saving}>
              保存
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
