import { useEffect, useRef, useState } from "react";
import {
  App,
  Button,
  Checkbox,
  Form,
  Input,
  InputNumber,
  Modal,
  Radio,
  Select,
  Space,
  Switch,
  Typography,
} from "antd";
import {
  DeleteOutlined,
  FileSearchOutlined,
  FolderOpenOutlined,
  MinusCircleOutlined,
  PlusOutlined,
} from "@ant-design/icons";
import { newId } from "../db";
import * as bridge from "../services/bridge";
import { buildSSHTarget } from "../services/deploy";
import { useDataStore } from "../stores/dataStore";
import { useRuntimeStore } from "../stores/runtimeStore";
import type { BackupMode, DeployTask, TaskType } from "../types";

interface TaskModalProps {
  open: boolean;
  task: DeployTask | null;
  defaultProjectId?: string;
  onCancel: () => void;
}

interface EnvRow {
  key?: string;
  value?: string;
}

interface FormValues {
  name: string;
  projectId: string;
  sort?: number | null;
  type: TaskType;
  serverId: string;
  buildCommand?: string;
  artifactPath: string;
  backup: BackupMode;
  autoCreateDir: boolean;
  hookProfileId?: string;
  envList?: EnvRow[];
  // frontend
  zipName?: string;
  deployDirsText?: string;
  autoExtract?: boolean;
  stripComponents?: number;
  // java
  remotePath?: string;
  restartCommand?: string;
  elevateToRoot?: boolean;
}

const FRONTEND_DEFAULTS = {
  buildCommand: "npm run build",
  artifactPath: "dist",
  zipName: "dist.tar.gz",
  deployDirsText: "",
  autoExtract: true,
  stripComponents: 1,
};

const JAVA_DEFAULTS = {
  buildCommand: "mvn clean package",
  artifactPath: "",
  remotePath: "",
  restartCommand: "./restart.sh",
  elevateToRoot: false,
};

export default function TaskModal({ open, task, defaultProjectId, onCancel }: TaskModalProps) {
  const { message, modal } = App.useApp();
  const projects = useDataStore((s) => s.projects);
  const servers = useDataStore((s) => s.servers);
  const hookProfiles = useDataStore((s) => s.hookProfiles);
  const saveTask = useDataStore((s) => s.saveTask);
  const setPage = useRuntimeStore((s) => s.setPage);
  const [form] = Form.useForm<FormValues>();
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const type = (Form.useWatch("type", form) as TaskType) || "frontend";
  const serverId = Form.useWatch("serverId", form);
  const prevTypeRef = useRef<TaskType>("frontend");

  useEffect(() => {
    if (!open) return;
    if (task) {
      prevTypeRef.current = task.type;
      form.setFieldsValue({
        name: task.name,
        projectId: task.projectId,
        sort: task.sort ?? null,
        type: task.type,
        serverId: task.serverId,
        buildCommand: task.buildCommand,
        artifactPath: task.artifactPath,
        backup: task.backup || "none",
        autoCreateDir: Boolean(task.autoCreateDir),
        hookProfileId: task.hookProfileId || undefined,
        envList: Object.entries(task.env || {}).map(([key, value]) => ({ key, value })),
        ...(task.type === "frontend"
          ? {
              zipName: task.zipName || "dist.tar.gz",
              deployDirsText: (task.deployDirs || []).join("\n"),
              autoExtract: task.autoExtract !== false,
              stripComponents: Number.isFinite(Number(task.stripComponents)) ? Number(task.stripComponents) : 1,
              remotePath: "",
              restartCommand: "./restart.sh",
              elevateToRoot: false,
            }
          : {
              remotePath: task.remotePath || "",
              restartCommand: task.restartCommand || "./restart.sh",
              elevateToRoot: Boolean(task.elevateToRoot),
              zipName: "dist.tar.gz",
              deployDirsText: "",
              autoExtract: true,
              stripComponents: 1,
            }),
      });
    } else {
      prevTypeRef.current = "frontend";
      const projectId = defaultProjectId || projects[0]?.id || "";
      form.setFieldsValue({
        name: "",
        projectId,
        sort: null,
        type: "frontend",
        serverId: servers[0]?.id || undefined,
        buildCommand: FRONTEND_DEFAULTS.buildCommand,
        artifactPath: FRONTEND_DEFAULTS.artifactPath,
        backup: "none",
        autoCreateDir: false,
        hookProfileId: undefined,
        envList: [],
        zipName: FRONTEND_DEFAULTS.zipName,
        deployDirsText: "",
        autoExtract: true,
        stripComponents: 1,
        remotePath: "",
        restartCommand: "./restart.sh",
        elevateToRoot: false,
      });
    }
  }, [open, task, defaultProjectId, projects, servers, form]);

  const handleValuesChange = (changed: Partial<FormValues>) => {
    if (changed.type && changed.type !== prevTypeRef.current) {
      const nextType = changed.type;
      prevTypeRef.current = nextType;
      if (nextType === "java") {
        form.setFieldsValue({
          buildCommand: JAVA_DEFAULTS.buildCommand,
          artifactPath: JAVA_DEFAULTS.artifactPath,
          remotePath: JAVA_DEFAULTS.remotePath,
          restartCommand: JAVA_DEFAULTS.restartCommand,
          elevateToRoot: false,
        });
      } else {
        form.setFieldsValue({
          buildCommand: FRONTEND_DEFAULTS.buildCommand,
          artifactPath: FRONTEND_DEFAULTS.artifactPath,
          zipName: FRONTEND_DEFAULTS.zipName,
          deployDirsText: FRONTEND_DEFAULTS.deployDirsText,
          autoExtract: true,
          stripComponents: 1,
        });
      }
    }
  };

  const pickDirectory = async (field: "artifactPath" | "projectPath") => {
    try {
      const dir = await bridge.selectDirectory(field === "artifactPath" ? "选择产物目录" : "选择项目根目录");
      if (dir && field === "artifactPath") {
        form.setFieldValue("artifactPath", dir);
      }
    } catch (error) {
      message.error(`选择目录失败：${bridge.errorMessage(error)}`);
    }
  };

  const pickFile = async (field: "artifactPath") => {
    try {
      const filters =
        type === "java"
          ? [{ displayName: "JAR 文件 (*.jar)", pattern: "*.jar" }]
          : [{ displayName: "所有文件", pattern: "*.*" }];
      const file = await bridge.selectFile(type === "java" ? "选择 jar 文件" : "选择产物文件", filters);
      if (file) form.setFieldValue(field, file);
    } catch (error) {
      message.error(`选择文件失败：${bridge.errorMessage(error)}`);
    }
  };

  const toEnvRecord = (rows?: EnvRow[]): Record<string, string> | undefined => {
    const result: Record<string, string> = {};
    for (const row of rows || []) {
      const key = (row?.key || "").trim();
      if (!key) continue;
      result[key] = row?.value ?? "";
    }
    return Object.keys(result).length > 0 ? result : undefined;
  };

  const buildRecord = (values: FormValues): DeployTask => {
    const now = Date.now();
    const env = toEnvRecord(values.envList);
    const base = {
      id: task?.id || newId(),
      projectId: values.projectId,
      name: values.name.trim(),
      sort: values.sort === null || values.sort === undefined ? undefined : Number(values.sort),
      serverId: values.serverId,
      buildCommand: (values.buildCommand || "").trim(),
      artifactPath: (values.artifactPath || "").trim(),
      env,
      backup: values.backup || "none",
      autoCreateDir: Boolean(values.autoCreateDir),
      hookProfileId: values.hookProfileId || undefined,
      runtime: task?.runtime,
      createdAt: task?.createdAt || now,
      updatedAt: now,
    };
    if (values.type === "java") {
      return {
        ...base,
        type: "java",
        remotePath: (values.remotePath || "").trim(),
        restartCommand: (values.restartCommand || "./restart.sh").trim() || "./restart.sh",
        elevateToRoot: Boolean(values.elevateToRoot),
      };
    }
    const deployDirs = (values.deployDirsText || "")
      .split(/\r?\n/)
      .map((d) => d.trim())
      .filter(Boolean);
    return {
      ...base,
      type: "frontend",
      zipName: (values.zipName || "dist.tar.gz").trim() || "dist.tar.gz",
      deployDirs,
      autoExtract: values.autoExtract !== false,
      stripComponents: Number.isFinite(Number(values.stripComponents)) ? Number(values.stripComponents) : 1,
    };
  };

  const handleTest = async () => {
    let values: FormValues;
    try {
      values = await form.validateFields(["serverId"]);
    } catch {
      return;
    }
    const server = servers.find((s) => s.id === values.serverId);
    if (!server) {
      message.warning("请先选择服务器");
      return;
    }
    setTesting(true);
    const hide = message.loading("正在测试连接...", 0);
    try {
      await bridge.testConnection(buildSSHTarget(server));
      message.success(`连接成功：${server.username}@${server.host}:${server.port || 22}`);
    } catch (error) {
      message.error(`连接失败：${bridge.errorMessage(error)}`);
    } finally {
      hide();
      setTesting(false);
    }
  };

  const handleOk = async () => {
    let values: FormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    const record = buildRecord(values);
    if (record.type === "java" && record.elevateToRoot) {
      const server = servers.find((s) => s.id === record.serverId);
      if (!server?.rootPassword) {
        modal.confirm({
          title: "服务器未配置 root 密码",
          content: `任务「${record.name}」开启了「提权切换 root」，但所选服务器「${
            server?.name || record.serverId
          }」未配置 root 密码。请先到服务器管理完善配置后再保存。`,
          okText: "去完善",
          cancelText: "留在此处",
          onOk: () => {
            setPage("servers");
            onCancel();
          },
        });
        return;
      }
    }
    setSaving(true);
    try {
      await saveTask(record);
      message.success(task ? "任务已更新" : "任务已添加");
      onCancel();
    } catch (error) {
      message.error(`保存失败：${bridge.errorMessage(error)}`);
    } finally {
      setSaving(false);
    }
  };

  const selectedServer = servers.find((s) => s.id === serverId);

  return (
    <Modal
      open={open}
      title={task ? "编辑部署任务" : "新增部署任务"}
      width={760}
      onCancel={onCancel}
      destroyOnClose
      maskClosable={false}
      footer={
        <div className="flex items-center justify-between">
          <Button
            icon={<FileSearchOutlined />}
            onClick={handleTest}
            loading={testing}
            disabled={!serverId}
          >
            连接测试
          </Button>
          <Space>
            <Button onClick={onCancel}>取消</Button>
            <Button type="primary" onClick={handleOk} loading={saving}>
              确定
            </Button>
          </Space>
        </div>
      }
    >
      <Form
        form={form}
        layout="vertical"
        className="pt-2"
        onValuesChange={handleValuesChange}
        initialValues={{ backup: "none", autoCreateDir: false, autoExtract: true, stripComponents: 1 }}
      >
        <div className="grid grid-cols-2 gap-x-4">
          <Form.Item label="任务名称" name="name" rules={[{ required: true, message: "请输入任务名称" }]}>
            <Input placeholder="例如：生产环境部署" maxLength={80} />
          </Form.Item>
          <Form.Item label="所属项目" name="projectId" rules={[{ required: true, message: "请选择所属项目" }]}>
            <Select
              placeholder="选择项目"
              options={projects.map((p) => ({ label: p.name, value: p.id }))}
              notFoundContent="暂无项目，请先新增项目"
            />
          </Form.Item>
          <Form.Item label="排序值（可选）" name="sort" extra="数值越小越靠前，未填按名称排序">
            <InputNumber className="w-full" placeholder="例如：10" />
          </Form.Item>
          <Form.Item label="任务类型" name="type" rules={[{ required: true }]}>
            <Radio.Group
              options={[
                { label: "前端项目", value: "frontend" },
                { label: "Java 项目", value: "java" },
              ]}
              optionType="button"
              buttonStyle="solid"
            />
          </Form.Item>
        </div>

        <Form.Item
          label="服务器"
          name="serverId"
          rules={[{ required: true, message: "请选择服务器" }]}
          extra={
            servers.length === 0 ? (
              <Typography.Text type="warning" className="text-xs">
                还没有服务器，
                <Button
                  type="link"
                  size="small"
                  className="!px-1"
                  onClick={() => {
                    onCancel();
                    setPage("servers");
                  }}
                >
                  去添加服务器
                </Button>
              </Typography.Text>
            ) : selectedServer && type === "java" && !selectedServer.rootPassword ? (
              <Typography.Text type="secondary" className="text-xs">
                该服务器未配置 root 密码，无法开启「提权切换 root」。
                <Button
                  type="link"
                  size="small"
                  className="!px-1"
                  onClick={() => {
                    onCancel();
                    setPage("servers");
                  }}
                >
                  去完善
                </Button>
              </Typography.Text>
            ) : undefined
          }
        >
          <Select
            placeholder="选择部署目标服务器"
            options={servers.map((s) => ({
              label: `${s.name}（${s.username}@${s.host}:${s.port || 22}）`,
              value: s.id,
            }))}
            notFoundContent="暂无服务器"
          />
        </Form.Item>

        <div className="grid grid-cols-2 gap-x-4">
          <Form.Item
            label="构建命令"
            name="buildCommand"
            extra={type === "java" ? "默认 mvn clean package，可按任务改写；快捷部署时跳过" : "默认 npm run build，快捷部署时跳过"}
          >
            <Input placeholder={type === "java" ? "mvn clean package" : "npm run build"} />
          </Form.Item>
          <Form.Item
            label="产物路径"
            name="artifactPath"
            rules={[{ required: true, message: "请填写产物路径" }]}
            extra="相对项目根目录或绝对路径；前端可填目录（自动打包 tar.gz），Java 必须为 jar 文件"
          >
            <Input
              placeholder={type === "java" ? "例如：target/app.jar 或绝对路径" : "例如：dist"}
              addonAfter={
                <Space size={0}>
                  <Button
                    type="text"
                    size="small"
                    icon={<FolderOpenOutlined />}
                    title="选择目录"
                    onClick={() => pickDirectory("artifactPath")}
                  />
                  <Button
                    type="text"
                    size="small"
                    icon={<FileSearchOutlined />}
                    title="选择文件"
                    onClick={() => pickFile("artifactPath")}
                  />
                </Space>
              }
            />
          </Form.Item>
        </div>

        {type === "frontend" ? (
          <>
            <Form.Item
              label="部署目录（每行一个）"
              name="deployDirsText"
              rules={[
                {
                  validator: async (_, value) => {
                    const dirs = String(value || "")
                      .split(/\r?\n/)
                      .map((d) => d.trim())
                      .filter(Boolean);
                    if (dirs.length === 0) throw new Error("请至少填写一个部署目录");
                  },
                },
              ]}
            >
              <Input.TextArea
                rows={2}
                placeholder={"/usr/webtool/apache-tomcat-8.5.65/webapps/web-test/dp-test/"}
                className="font-mono text-xs"
              />
            </Form.Item>
            <div className="grid grid-cols-3 gap-x-4">
              <Form.Item label="压缩包名" name="zipName">
                <Input placeholder="dist.tar.gz" />
              </Form.Item>
              <Form.Item label="自动解压" name="autoExtract" valuePropName="checked">
                <Switch />
              </Form.Item>
              <Form.Item label="strip-components" name="stripComponents">
                <InputNumber min={0} max={10} className="w-full" />
              </Form.Item>
            </div>
          </>
        ) : (
          <>
            <Form.Item
              label="远端 jar 路径"
              name="remotePath"
              rules={[{ required: true, message: "请填写远端 jar 完整路径" }]}
              extra="例如：/usr/local/sky-nk/financial-office/financial-consumer-control/financial-consumer-control.jar"
            >
              <Input placeholder="/usr/local/app/app.jar" className="font-mono text-xs" />
            </Form.Item>
            <div className="grid grid-cols-2 gap-x-4">
              <Form.Item label="重启命令" name="restartCommand" extra="在 jar 所在目录执行，默认 ./restart.sh">
                <Input placeholder="./restart.sh" />
              </Form.Item>
              <Form.Item
                label="提权切换 root"
                name="elevateToRoot"
                valuePropName="checked"
                extra="开启后通过 su - root 执行重启命令；要求所选服务器已配置 root 密码"
              >
                <Switch />
              </Form.Item>
            </div>
          </>
        )}

        <div className="grid grid-cols-2 gap-x-4">
          <Form.Item label="备份方式" name="backup">
            <Radio.Group
              options={[
                { label: "不备份", value: "none" },
                { label: "本地备份", value: "local" },
                { label: "远程备份", value: "remote" },
              ]}
            />
          </Form.Item>
          <Form.Item
            label=" "
            name="autoCreateDir"
            valuePropName="checked"
            colon={false}
            extra="关闭时远程目标目录不存在将直接报错"
          >
            <Checkbox>远程目录不存在时自动创建</Checkbox>
          </Form.Item>
        </div>

        <Form.Item
          label="钩子方案"
          name="hookProfileId"
          extra="不选则使用任务类型内置流水线；选择方案后按方案阶段执行并替代内置流水线（构建命令仍会先执行）"
        >
          <Select
            allowClear
            placeholder="任务类型内置流程"
            options={hookProfiles.map((p) => ({ label: p.name, value: p.id }))}
            notFoundContent="暂无钩子方案，可到「钩子管理」创建"
          />
        </Form.Item>

        <Form.Item label="构建环境变量（可选）" className="!mb-0">
          <Form.List name="envList">
            {(fields, { add, remove }) => (
              <div className="flex flex-col gap-2">
                {fields.map((field) => (
                  <div key={field.key} className="flex items-center gap-2">
                    <Form.Item name={[field.name, "key"]} className="!mb-0 flex-1">
                      <Input placeholder="变量名，如 JAVA_HOME" />
                    </Form.Item>
                    <span className="text-[#7b8f85]">=</span>
                    <Form.Item name={[field.name, "value"]} className="!mb-0 flex-[1.6]">
                      <Input placeholder="变量值，如 D:\\Java\\jdk17" />
                    </Form.Item>
                    <Button
                      type="text"
                      danger
                      icon={<MinusCircleOutlined />}
                      onClick={() => remove(field.name)}
                    />
                  </div>
                ))}
                <Button type="dashed" icon={<PlusOutlined />} onClick={() => add({ key: "", value: "" })}>
                  添加环境变量
                </Button>
              </div>
            )}
          </Form.List>
        </Form.Item>
      </Form>
    </Modal>
  );
}
