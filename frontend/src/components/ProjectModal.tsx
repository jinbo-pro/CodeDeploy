import { useEffect, useState } from "react";
import { App, Button, Form, Input, Modal, Space } from "antd";
import { FolderOpenOutlined } from "@ant-design/icons";
import { newId } from "../db";
import * as bridge from "../services/bridge";
import { useDataStore } from "../stores/dataStore";
import type { Project } from "../types";

interface ProjectModalProps {
  open: boolean;
  project: Project | null;
  onCancel: () => void;
}

interface FormValues {
  name: string;
  path: string;
  description?: string;
}

export default function ProjectModal({ open, project, onCancel }: ProjectModalProps) {
  const { message } = App.useApp();
  const saveProject = useDataStore((s) => s.saveProject);
  const [form] = Form.useForm<FormValues>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    form.setFieldsValue({
      name: project?.name || "",
      path: project?.path || "",
      description: project?.description || "",
    });
  }, [open, project, form]);

  const pickDirectory = async () => {
    try {
      const dir = await bridge.selectDirectory("选择项目根目录");
      if (!dir) return;
      form.setFieldValue("path", dir);
      const currentName = form.getFieldValue("name");
      if (!currentName) {
        const parts = dir.split(/[\\/]/).filter(Boolean);
        form.setFieldValue("name", parts[parts.length - 1] || dir);
      }
    } catch (error) {
      message.error(`选择目录失败：${bridge.errorMessage(error)}`);
    }
  };

  const handleOk = async () => {
    let values: FormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    setSaving(true);
    try {
      const now = Date.now();
      const record: Project = {
        id: project?.id || newId(),
        name: values.name.trim(),
        path: values.path.trim(),
        description: (values.description || "").trim() || undefined,
        createdAt: project?.createdAt || now,
        updatedAt: now,
      };
      await saveProject(record);
      message.success(project ? "项目已更新" : "项目已添加");
      onCancel();
    } catch (error) {
      message.error(`保存失败：${bridge.errorMessage(error)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={project ? "编辑项目" : "新增项目"}
      width={540}
      onCancel={onCancel}
      destroyOnClose
      maskClosable={false}
      footer={
        <Space>
          <Button onClick={onCancel}>取消</Button>
          <Button type="primary" onClick={handleOk} loading={saving}>
            保存
          </Button>
        </Space>
      }
    >
      <Form form={form} layout="vertical" className="pt-2">
        <Form.Item label="项目名称" name="name" rules={[{ required: true, message: "请输入项目名称" }]}>
          <Input placeholder="例如：els-game" maxLength={80} />
        </Form.Item>
        <Form.Item label="项目根目录" name="path" rules={[{ required: true, message: "请选择或填写项目根目录" }]}>
          <Input
            placeholder="本地项目根目录绝对路径，例如 E:\\work\\my-project"
            addonAfter={
              <Button type="text" size="small" icon={<FolderOpenOutlined />} onClick={pickDirectory}>
                浏览
              </Button>
            }
          />
        </Form.Item>
        <Form.Item label="描述（可选）" name="description">
          <Input.TextArea rows={2} placeholder="项目说明" maxLength={200} />
        </Form.Item>
      </Form>
    </Modal>
  );
}
