import { useEffect, useState } from "react";
import {
  App,
  Button,
  Card,
  Checkbox,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Radio,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
} from "antd";
import {
  DeleteOutlined,
  DownloadOutlined,
  ExportOutlined,
  FolderOpenOutlined,
  ImportOutlined,
  ReloadOutlined,
  SettingOutlined,
  UploadOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import Logo from "../components/Logo";
import * as bridge from "../services/bridge";
import {
  buildExportPayload,
  importPayload,
  previewImportPayload,
  validateImportPayload,
  type ExportPayload,
} from "../services/importExport";
import { formatBytes, formatTime } from "../services/format";
import { useDataStore } from "../stores/dataStore";
import { useRuntimeStore } from "../stores/runtimeStore";
import type { BackupRecord, ImportSummary } from "../types";

export default function SettingsPage() {
  const { message, modal } = App.useApp();
  const settings = useDataStore((s) => s.settings);
  const paths = useDataStore((s) => s.paths);
  const backupRecords = useDataStore((s) => s.backupRecords);
  const saveSettings = useDataStore((s) => s.saveSettings);
  const deleteBackupRecord = useDataStore((s) => s.deleteBackupRecord);
  const clearAllData = useDataStore((s) => s.clearAllData);
  const resetMemory = useDataStore((s) => s.resetMemory);

  const [form] = Form.useForm<{ backupDir: string; parallelConcurrency: number; serialFailFast: boolean }>();
  const [savingBackup, setSavingBackup] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [includeServers, setIncludeServers] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importPayloadData, setImportPayloadData] = useState<ExportPayload | null>(null);
  const [importPreviewOpen, setImportPreviewOpen] = useState(false);
  const [importSummary, setImportSummary] = useState<ImportSummary | null>(null);

  useEffect(() => {
    form.setFieldsValue({
      backupDir: settings.backupDir,
      parallelConcurrency: settings.parallelConcurrency,
      serialFailFast: settings.serialFailFast,
    });
  }, [settings, form]);

  const defaultBackupDir = paths?.defaultBackupDir || "%APPDATA%\\CodeDeploy\\backups";
  const effectiveBackupDir = settings.backupDir || defaultBackupDir;

  const pickBackupDir = async () => {
    try {
      const dir = await bridge.selectDirectory("选择本地备份目录");
      if (dir) form.setFieldValue("backupDir", dir);
    } catch (error) {
      message.error(`选择目录失败：${bridge.errorMessage(error)}`);
    }
  };

  const handleSaveBackup = async () => {
    let values: { backupDir: string; parallelConcurrency: number; serialFailFast: boolean };
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    setSavingBackup(true);
    try {
      await saveSettings({
        backupDir: (values.backupDir || "").trim(),
        parallelConcurrency: Number(values.parallelConcurrency) || 3,
        serialFailFast: Boolean(values.serialFailFast),
      });
      message.success("设置已保存");
    } catch (error) {
      message.error(`保存失败：${bridge.errorMessage(error)}`);
    } finally {
      setSavingBackup(false);
    }
  };

  const handleResetBackupDir = () => {
    form.setFieldValue("backupDir", "");
    message.info("已恢复为默认私有目录，点击「保存设置」生效");
  };

  const handleOpenBackupDir = async () => {
    try {
      const dir = effectiveBackupDir;
      await bridge.ensureDir(dir);
      await bridge.openInExplorer(dir);
    } catch (error) {
      message.error(`打开目录失败：${bridge.errorMessage(error)}`);
    }
  };

  const handleToggleNotify = async (checked: boolean) => {
    try {
      await saveSettings({ notifyOnFinish: checked });
      message.success(checked ? "已开启任务完成通知" : "已关闭任务完成通知");
    } catch (error) {
      message.error(`保存失败：${bridge.errorMessage(error)}`);
    }
  };

  const handleOpenBackupRecord = async (record: BackupRecord) => {
    try {
      await bridge.openInExplorer(record.filePath);
    } catch (error) {
      message.error(`打开失败：${bridge.errorMessage(error)}`);
    }
  };

  const handleDeleteBackupRecord = (record: BackupRecord) => {
    let deleteFile = false;
    modal.confirm({
      title: "删除备份记录",
      content: (
        <div className="flex flex-col gap-2">
          <span>确定删除备份记录「{record.fileName}」吗？</span>
          <Checkbox
            onChange={(e) => {
              deleteFile = e.target.checked;
            }}
          >
            同时删除本地备份文件（不可恢复）
          </Checkbox>
        </div>
      ),
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        try {
          if (deleteFile) {
            await bridge.removeFile(record.filePath);
          }
          await deleteBackupRecord(record.id);
          message.success(deleteFile ? "记录与备份文件已删除" : "备份记录已删除");
        } catch (error) {
          message.error(`删除失败：${bridge.errorMessage(error)}`);
        }
      },
    });
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const content = await buildExportPayload(includeServers);
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      const defaultName = `codedeploy-backup-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(
        now.getDate(),
      )}.json`;
      const path = await bridge.selectSavePath("导出 CodeDeploy 数据", defaultName);
      if (!path) {
        setExporting(false);
        return;
      }
      await bridge.writeTextFile(path, content);
      message.success(`数据已导出：${path}`);
      setExportOpen(false);
      setIncludeServers(false);
    } catch (error) {
      message.error(`导出失败：${bridge.errorMessage(error)}`);
    } finally {
      setExporting(false);
    }
  };

  const handlePickImport = async () => {
    try {
      const file = await bridge.selectFile("选择要导入的 JSON 文件", [
        { displayName: "JSON 文件 (*.json)", pattern: "*.json" },
      ]);
      if (!file) return;
      const text = await bridge.readTextFile(file);
      const payload = validateImportPayload(text);
      setImportPayloadData(payload);
      setImportPreviewOpen(true);
    } catch (error) {
      message.error(`读取导入文件失败：${bridge.errorMessage(error)}`);
    }
  };

  const handleConfirmImport = async () => {
    if (!importPayloadData) return;
    setImporting(true);
    try {
      const summary = await importPayload(importPayloadData);
      setImportPreviewOpen(false);
      setImportPayloadData(null);
      setImportSummary(summary);
    } catch (error) {
      message.error(`导入失败：${bridge.errorMessage(error)}`);
    } finally {
      setImporting(false);
    }
  };

  const handleClearAll = () => {
    modal.confirm({
      title: "清空全部数据",
      content: "将清空本机全部项目、任务、服务器、钩子方案、设置、备份记录与部署历史（不会删除本地备份文件）。",
      okText: "继续",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: () => {
        modal.confirm({
          title: "再次确认清空",
          content: "此操作不可恢复，确定清空全部数据吗？",
          okText: "确认清空",
          okButtonProps: { danger: true },
          cancelText: "取消",
          onOk: async () => {
            try {
              await clearAllData();
              useRuntimeStore.getState().clearRuns();
              message.success("全部数据已清空");
            } catch (error) {
              message.error(`清空失败：${bridge.errorMessage(error)}`);
            }
          },
        });
      },
    });
  };

  const preview = importPayloadData ? previewImportPayload(importPayloadData) : null;

  const backupColumns: ColumnsType<BackupRecord> = [
    { title: "版本", dataIndex: "version", width: 100, render: (v: string) => <span className="font-mono">{v}</span> },
    { title: "文件名", dataIndex: "fileName", ellipsis: true },
    { title: "任务", dataIndex: "taskName", width: 140, ellipsis: true },
    { title: "项目", dataIndex: "projectName", width: 120, ellipsis: true },
    { title: "大小", dataIndex: "size", width: 90, render: (v: number) => formatBytes(v) },
    { title: "备份时间", dataIndex: "createdAt", width: 165, render: (v: number) => formatTime(v) },
    {
      title: "操作",
      key: "actions",
      width: 180,
      fixed: "right",
      render: (_, record) => (
        <Space size={2}>
          <Button type="text" size="small" icon={<FolderOpenOutlined />} onClick={() => handleOpenBackupRecord(record)}>
            所在目录
          </Button>
          <Button type="text" size="small" danger icon={<DeleteOutlined />} onClick={() => handleDeleteBackupRecord(record)}>
            删除
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <div className="mx-auto max-w-[1100px] px-6 py-5">
      <div className="mb-4">
        <h1 className="m-0 flex items-center gap-2 text-[20px] font-bold text-[#14432f]">
          <SettingOutlined className="text-[#187b53]" />
          设置
        </h1>
        <p className="mb-0 mt-1 text-[13px] text-[#6b7c74]">备份目录、批量部署策略、通知、数据导入导出与应用信息。</p>
      </div>

      <div className="flex flex-col gap-4">
        {/* 备份与批量设置 */}
        <Card
          title="备份与批量部署设置"
          extra={
            <Button type="primary" size="small" loading={savingBackup} onClick={handleSaveBackup}>
              保存设置
            </Button>
          }
        >
          <Form form={form} layout="vertical" className="mb-0">
            <Form.Item
              label="本地备份目录"
              name="backupDir"
              extra={
                <div className="text-xs leading-relaxed text-[#7b8f85]">
                  留空使用默认私有目录：<code className="rounded bg-[#eef3f0] px-1">{defaultBackupDir}</code>
                  <br />
                  备份结构：<code className="rounded bg-[#eef3f0] px-1">&lt;备份目录&gt;/&lt;taskId&gt;/&lt;版本&gt;-&lt;文件名&gt;</code>，
                  同目录写入 <code className="rounded bg-[#eef3f0] px-1">&lt;版本&gt;.meta.json</code> 元信息（不含密码）。
                  版本号格式为 yyMMdd + 两位递增序号，不自动清理旧备份。
                </div>
              }
            >
              <Input
                placeholder={defaultBackupDir}
                addonAfter={
                  <Space size={0}>
                    <Button type="text" size="small" icon={<FolderOpenOutlined />} onClick={pickBackupDir}>
                      浏览目录
                    </Button>
                    <Button type="text" size="small" icon={<ReloadOutlined />} onClick={handleResetBackupDir}>
                      恢复默认
                    </Button>
                    <Button type="text" size="small" icon={<ExportOutlined />} onClick={handleOpenBackupDir}>
                      打开目录
                    </Button>
                  </Space>
                }
              />
            </Form.Item>
            <div className="grid grid-cols-2 gap-x-6">
              <Form.Item
                label="批量并行并发上限"
                name="parallelConcurrency"
                extra="并行批量部署时同时执行的任务数量，默认 3"
                rules={[
                  {
                    validator: async (_, value) => {
                      const num = Number(value);
                      if (!Number.isInteger(num) || num < 1 || num > 20) {
                        throw new Error("并发数范围为 1-20");
                      }
                    },
                  },
                ]}
              >
                <InputNumber min={1} max={20} className="!w-[140px]" />
              </Form.Item>
              <Form.Item
                label="串行部署失败后终止后续任务"
                name="serialFailFast"
                valuePropName="checked"
                extra="开启：失败即停；关闭：失败后继续执行后续任务"
              >
                <Switch />
              </Form.Item>
            </div>
          </Form>
        </Card>

        {/* 本地备份记录 */}
        <Card
          title="本地备份记录"
          extra={
            <span className="text-[12px] text-[#7b8f85]">共 {backupRecords.length} 条，记录保存在本机，不参与数据导出</span>
          }
          bodyStyle={{ padding: 0 }}
        >
          <Table<BackupRecord>
            rowKey="id"
            size="small"
            columns={backupColumns}
            dataSource={[...backupRecords].sort((a, b) => b.createdAt - a.createdAt)}
            pagination={{ pageSize: 8, hideOnSinglePage: true, showSizeChanger: false }}
            scroll={{ x: 980 }}
            locale={{ emptyText: <div className="py-6 text-center text-[12.5px] text-[#8a9a93]">暂无本地备份记录</div> }}
          />
        </Card>

        {/* 通知设置 */}
        <Card title="通知设置">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[13.5px] font-medium text-[#1f2937]">任务 / 批次完成后发送 Windows 系统通知</div>
              <div className="mt-0.5 text-[12.5px] text-[#7b8f85]">
                单任务部署、批量部署与连接测试结束后通过系统通知中心提醒；钩子方案中已包含 notify 钩子时不会重复发送。
              </div>
            </div>
            <Switch checked={settings.notifyOnFinish} onChange={handleToggleNotify} />
          </div>
        </Card>

        {/* 数据管理 */}
        <Card title="数据管理">
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-[13.5px] font-medium text-[#1f2937]">导出数据</div>
                <div className="mt-0.5 text-[12.5px] text-[#7b8f85]">
                  导出项目、任务、钩子方案与设置；服务器数据默认不导出，不包含部署历史与备份记录。
                </div>
              </div>
              <Button icon={<DownloadOutlined />} onClick={() => setExportOpen(true)}>
                导出数据
              </Button>
            </div>
            <div className="h-px bg-[#eef2f0]" />
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-[13.5px] font-medium text-[#1f2937]">导入数据</div>
                <div className="mt-0.5 text-[12.5px] text-[#7b8f85]">
                  选择导出的 JSON 文件，校验后预览数量；按配置哈希自动去重：相同配置覆盖现有记录，不同配置新增。
                </div>
              </div>
              <Button icon={<UploadOutlined />} loading={importing} onClick={handlePickImport}>
                导入数据
              </Button>
            </div>
            <div className="h-px bg-[#eef2f0]" />
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-[13.5px] font-medium text-[#b42318]">清空全部数据</div>
                <div className="mt-0.5 text-[12.5px] text-[#7b8f85]">
                  清空本机 IndexedDB 中的全部数据（不会删除本地备份文件），需要二次确认。
                </div>
              </div>
              <Button danger icon={<DeleteOutlined />} onClick={handleClearAll}>
                清空全部数据
              </Button>
            </div>
          </div>
        </Card>

        {/* 关于 */}
        <Card title="关于">
          <div className="flex items-start gap-5">
            <Logo size={64} />
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-semibold text-[#14432f]">CodeDeploy</div>
              <div className="mt-0.5 text-[12.5px] text-[#7b8f85]">
                基于 Wails3 的 Windows 桌面部署工具 · 版本 1.0.0
              </div>
              <Descriptions column={1} size="small" className="mt-3">
                <Descriptions.Item label="数据目录">
                  <span className="font-mono text-[12px]">{paths?.dataDir || "-"}</span>
                </Descriptions.Item>
                <Descriptions.Item label="默认备份目录">
                  <span className="font-mono text-[12px]">{paths?.defaultBackupDir || "-"}</span>
                </Descriptions.Item>
                <Descriptions.Item label="日志目录">
                  <span className="font-mono text-[12px]">{paths?.logsDir || "-"}</span>
                </Descriptions.Item>
              </Descriptions>
              <Space size={8} className="mt-1">
                <Button
                  size="small"
                  icon={<FolderOpenOutlined />}
                  onClick={() => paths && bridge.openInExplorer(paths.dataDir).catch((e) => message.error(bridge.errorMessage(e)))}
                >
                  打开数据目录
                </Button>
                <Button
                  size="small"
                  icon={<FolderOpenOutlined />}
                  onClick={async () => {
                    if (!paths) return;
                    try {
                      await bridge.ensureDir(paths.logsDir);
                      await bridge.openInExplorer(paths.logsDir);
                    } catch (e) {
                      message.error(bridge.errorMessage(e));
                    }
                  }}
                >
                  打开日志目录
                </Button>
                <Button
                  size="small"
                  onClick={() => {
                    resetMemory();
                    useDataStore
                      .getState()
                      .loadAll()
                      .then(() => message.success("数据已重新载入"))
                      .catch((e) => message.error(bridge.errorMessage(e)));
                  }}
                >
                  重新载入数据
                </Button>
              </Space>
            </div>
          </div>
        </Card>
      </div>

      {/* 导出弹窗 */}
      <Modal
        open={exportOpen}
        title="导出数据"
        width={520}
        onCancel={() => setExportOpen(false)}
        destroyOnClose
        footer={
          <Space>
            <Button onClick={() => setExportOpen(false)}>取消</Button>
            <Button type="primary" icon={<DownloadOutlined />} loading={exporting} onClick={handleExport}>
              选择保存位置并导出
            </Button>
          </Space>
        }
      >
        <div className="flex flex-col gap-3 pt-2">
          <div className="text-[13px] leading-relaxed text-[#44564e]">
            将导出：项目、部署任务、钩子方案、设置（<code>schemaVersion: 1</code>）。
            <br />
            不会导出：部署历史（含日志）、本地备份记录、本地日志文件。
          </div>
          <Checkbox checked={includeServers} onChange={(e) => setIncludeServers(e.target.checked)}>
            同时包含服务器数据（host、用户名、密码、私钥、root 密码等）
          </Checkbox>
          {includeServers && (
            <div className="flex items-start gap-2 rounded-[6px] border border-[#f5c2c2] bg-[#fff3f3] px-3 py-2 text-[12.5px] leading-relaxed text-[#b42318]">
              <WarningOutlined className="mt-0.5" />
              <span>
                安全提示：勾选后导出的 JSON 文件将包含服务器明文密码、私钥内容与 root 密码，请妥善保管，切勿提交到公共仓库或发送给不可信的人。
              </span>
            </div>
          )}
          <Tag color="green" bordered={false} className="!w-fit">
            当前包含：{includeServers ? "项目 / 任务 / 钩子方案 / 设置 / 服务器" : "项目 / 任务 / 钩子方案 / 设置（不含服务器）"}
          </Tag>
        </div>
      </Modal>

      {/* 导入预览弹窗 */}
      <Modal
        open={importPreviewOpen}
        title="导入数据预览"
        width={480}
        onCancel={() => {
          setImportPreviewOpen(false);
          setImportPayloadData(null);
        }}
        destroyOnClose
        footer={
          <Space>
            <Button
              onClick={() => {
                setImportPreviewOpen(false);
                setImportPayloadData(null);
              }}
            >
              取消
            </Button>
            <Button type="primary" loading={importing} onClick={handleConfirmImport}>
              确认导入
            </Button>
          </Space>
        }
      >
        {preview && (
          <div className="flex flex-col gap-3 pt-2">
            <div className="text-[13px] text-[#44564e]">
              文件校验通过（app = CodeDeploy，schemaVersion = 1）。导入规则：相同配置覆盖现有记录，不同配置新增。
            </div>
            <Descriptions column={1} size="small" bordered>
              <Descriptions.Item label="项目">{preview.projects} 条</Descriptions.Item>
              <Descriptions.Item label="服务器">
                {preview.servers} 条{preview.servers === 0 ? "（文件未包含服务器数据）" : ""}
              </Descriptions.Item>
              <Descriptions.Item label="钩子方案">{preview.hookProfiles} 条</Descriptions.Item>
              <Descriptions.Item label="部署任务">{preview.tasks} 条</Descriptions.Item>
              <Descriptions.Item label="设置">{preview.hasSettings ? "包含" : "未包含（保持当前设置）"}</Descriptions.Item>
            </Descriptions>
            <Typography.Text type="secondary" className="text-xs">
              导入后任务、服务器、钩子方案的引用关系会自动重映射；已有任务被覆盖时保留原有 id 与运行态（备份版本号等）。
            </Typography.Text>
          </div>
        )}
      </Modal>

      {/* 导入结果弹窗 */}
      <Modal
        open={Boolean(importSummary)}
        title="导入完成"
        width={440}
        onCancel={() => setImportSummary(null)}
        footer={
          <Button type="primary" onClick={() => setImportSummary(null)}>
            知道了
          </Button>
        }
      >
        {importSummary && (
          <Descriptions column={1} size="small" bordered className="mt-2">
            <Descriptions.Item label="项目">
              新增 {importSummary.projects.added} 条，覆盖 {importSummary.projects.updated} 条
            </Descriptions.Item>
            <Descriptions.Item label="服务器">
              新增 {importSummary.servers.added} 条，覆盖 {importSummary.servers.updated} 条
            </Descriptions.Item>
            <Descriptions.Item label="钩子方案">
              新增 {importSummary.hookProfiles.added} 条，覆盖 {importSummary.hookProfiles.updated} 条
            </Descriptions.Item>
            <Descriptions.Item label="部署任务">
              新增 {importSummary.tasks.added} 条，覆盖 {importSummary.tasks.updated} 条
            </Descriptions.Item>
            <Descriptions.Item label="设置">{importSummary.settings ? "已覆盖" : "未导入"}</Descriptions.Item>
          </Descriptions>
        )}
      </Modal>
    </div>
  );
}
