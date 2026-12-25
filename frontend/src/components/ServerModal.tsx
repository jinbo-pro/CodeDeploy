import { useEffect, useState } from "react";
import { App, Button, Form, Input, InputNumber, Modal, Radio, Space, Typography } from "antd";
import { ImportOutlined } from "@ant-design/icons";
import { newId } from "../db";
import * as bridge from "../services/bridge";
import { buildSSHTarget } from "../services/deploy";
import { useDataStore } from "../stores/dataStore";
import type { Server, ServerAuthType } from "../types";

interface ServerModalProps {
  open: boolean;
  server: Server | null;
  onCancel: () => void;
}

interface FormValues {
  name: string;
  host: string;
  port: number;
  username: string;
  authType: ServerAuthType;
  password?: string;
  privateKey?: string;
  passphrase?: string;
  rootPassword?: string;
}

export default function ServerModal({ open, server, onCancel }: ServerModalProps) {
  const { message } = App.useApp();
  const saveServer = useDataStore((s) => s.saveServer);
  const [form] = Form.useForm<FormValues>();
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const authType = Form.useWatch("authType", form) || "password";

  useEffect(() => {
    if (!open) return;
    if (server) {
      form.setFieldsValue({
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
      form.setFieldsValue({
        name: "",
        host: "",
        port: 22,
        username: "",
        authType: "password",
        password: "",
        privateKey: "",
        passphrase: "",
        rootPassword: "",
      });
    }
  }, [open, server, form]);

  const toTarget = (values: FormValues) => {
    const temp: Server = {
      id: "temp",
      name: values.name || "temp",
      host: (values.host || "").trim(),
      port: Number(values.port) || 22,
      username: (values.username || "").trim(),
      authType: values.authType || "password",
      password: values.password || "",
      privateKey: values.privateKey || "",
      passphrase: values.passphrase || "",
      rootPassword: values.rootPassword || "",
      createdAt: 0,
      updatedAt: 0,
    };
    return buildSSHTarget(temp);
  };

  const handleTest = async () => {
    let values: FormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    setTesting(true);
    const hide = message.loading("正在测试连接...", 0);
    try {
      await bridge.testConnection(toTarget(values));
      message.success(`连接成功：${values.username}@${values.host}:${values.port || 22}`);
    } catch (error) {
      message.error(`连接失败：${bridge.errorMessage(error)}`);
    } finally {
      hide();
      setTesting(false);
    }
  };

  const handleSave = async () => {
    let values: FormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    setSaving(true);
    try {
      const now = Date.now();
      const record: Server = {
        id: server?.id || newId(),
        name: values.name.trim(),
        host: values.host.trim(),
        port: Number(values.port) || 22,
        username: values.username.trim(),
        authType: values.authType,
        password: values.authType === "password" ? values.password || "" : undefined,
        privateKey: values.authType === "privateKey" ? values.privateKey || "" : undefined,
        passphrase: values.authType === "privateKey" ? values.passphrase || "" : undefined,
        rootPassword: values.rootPassword || undefined,
        createdAt: server?.createdAt || now,
        updatedAt: now,
      };
      await saveServer(record);
      message.success(server ? "服务器已更新" : "服务器已添加");
      onCancel();
    } catch (error) {
      message.error(`保存失败：${bridge.errorMessage(error)}`);
    } finally {
      setSaving(false);
    }
  };

  const handleImportKey = async () => {
    try {
      const selected = await bridge.selectFile("选择私钥文件", [
        { displayName: "私钥文件", pattern: "*.pem;*.key;*" },
      ]);
      if (!selected) return;
      const content = await bridge.readTextFile(selected);
      form.setFieldValue("privateKey", content);
      form.setFieldValue("authType", "privateKey");
      message.success("私钥已导入");
    } catch (error) {
      message.error(`导入私钥失败：${bridge.errorMessage(error)}`);
    }
  };

  return (
    <Modal
      open={open}
      title={server ? "编辑服务器" : "新增服务器"}
      width={620}
      onCancel={onCancel}
      destroyOnClose
      maskClosable={false}
      footer={
        <div className="flex items-center justify-between">
          <Button icon={<ImportOutlined />} onClick={handleTest} loading={testing}>
            测试连接
          </Button>
          <Space>
            <Button onClick={onCancel}>取消</Button>
            <Button type="primary" onClick={handleSave} loading={saving}>
              保存
            </Button>
          </Space>
        </div>
      }
    >
      <Form form={form} layout="vertical" className="pt-2" initialValues={{ port: 22, authType: "password" }}>
        <div className="grid grid-cols-2 gap-x-4">
          <Form.Item label="名称" name="name" rules={[{ required: true, message: "请输入服务器名称" }]}>
            <Input placeholder="例如：测试服务器" maxLength={60} />
          </Form.Item>
          <Form.Item label="主机" name="host" rules={[{ required: true, message: "请输入主机地址" }]}>
            <Input placeholder="例如：192.168.2.253" />
          </Form.Item>
          <Form.Item
            label="端口"
            name="port"
            rules={[
              { required: true, message: "请输入端口" },
              {
                validator: async (_, value) => {
                  const num = Number(value);
                  if (!Number.isInteger(num) || num < 1 || num > 65535) {
                    throw new Error("端口范围为 1-65535");
                  }
                },
              },
            ]}
          >
            <InputNumber min={1} max={65535} className="!w-full" />
          </Form.Item>
          <Form.Item label="用户名" name="username" rules={[{ required: true, message: "请输入用户名" }]}>
            <Input placeholder="例如：root" autoComplete="off" />
          </Form.Item>
        </div>

        <Form.Item label="认证方式" name="authType">
          <Radio.Group>
            <Radio value="password">密码</Radio>
            <Radio value="privateKey">私钥</Radio>
          </Radio.Group>
        </Form.Item>

        {authType === "password" ? (
          <Form.Item label="密码" name="password" rules={[{ required: true, message: "请输入密码" }]}>
            <Input.Password placeholder="服务器登录密码" autoComplete="new-password" />
          </Form.Item>
        ) : (
          <>
            <Form.Item
              label={
                <div className="flex w-full items-center justify-between">
                  <span>私钥内容</span>
                  <Button type="link" size="small" icon={<ImportOutlined />} onClick={handleImportKey}>
                    从文件导入
                  </Button>
                </div>
              }
              name="privateKey"
              rules={[{ required: true, message: "请粘贴私钥内容或从文件导入" }]}
            >
              <Input.TextArea
                rows={6}
                placeholder={"-----BEGIN OPENSSH PRIVATE KEY-----\n...\n-----END OPENSSH PRIVATE KEY-----"}
                className="font-mono text-xs"
              />
            </Form.Item>
            <Form.Item label="私钥口令（可选）" name="passphrase">
              <Input.Password placeholder="私钥有口令时填写" autoComplete="new-password" />
            </Form.Item>
          </>
        )}

        <Form.Item
          label="root 密码（可选）"
          name="rootPassword"
          extra={
            <Typography.Text type="secondary" className="text-xs">
              用于 Java 任务「提权切换 root」时执行 su - root，SSH 用户已是 root 时不会使用。
            </Typography.Text>
          }
        >
          <Input.Password placeholder="未配置则 Java 任务无法开启提权" autoComplete="new-password" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
