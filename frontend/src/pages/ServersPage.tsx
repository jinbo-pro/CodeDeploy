import { useState } from "react";
import { App, Button, Card, Space, Table, Tag, Tooltip, Typography } from "antd";
import {
  ApiOutlined,
  CloudServerOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
} from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import ServerModal from "../components/ServerModal";
import { newId } from "../db";
import * as bridge from "../services/bridge";
import { buildSSHTarget } from "../services/deploy";
import { formatTime } from "../services/format";
import { useDataStore } from "../stores/dataStore";
import type { Server } from "../types";

export default function ServersPage() {
  const { message, modal } = App.useApp();
  const servers = useDataStore((s) => s.servers);
  const tasks = useDataStore((s) => s.tasks);
  const saveServer = useDataStore((s) => s.saveServer);
  const deleteServer = useDataStore((s) => s.deleteServer);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Server | null>(null);
  const [testingId, setTestingId] = useState<string>("");

  const openAdd = () => {
    setEditing(null);
    setModalOpen(true);
  };

  const openEdit = (server: Server) => {
    setEditing(server);
    setModalOpen(true);
  };

  const handleTest = async (server: Server) => {
    setTestingId(server.id);
    try {
      await bridge.testConnection(buildSSHTarget(server));
      message.success(`连接成功：${server.username}@${server.host}:${server.port || 22}`);
    } catch (error) {
      message.error(`连接失败：${bridge.errorMessage(error)}`);
    } finally {
      setTestingId("");
    }
  };

  const handleCopy = async (server: Server) => {
    const now = Date.now();
    const copy: Server = {
      ...server,
      id: newId(),
      name: `${server.name} 副本`,
      createdAt: now,
      updatedAt: now,
    };
    await saveServer(copy);
    message.success(`已复制服务器「${server.name}」`);
  };

  const handleDelete = (server: Server) => {
    const usedBy = tasks.filter((t) => t.serverId === server.id);
    if (usedBy.length > 0) {
      modal.warning({
        title: "无法删除服务器",
        content: `有 ${usedBy.length} 个部署任务正在引用「${server.name}」（${usedBy
          .slice(0, 3)
          .map((t) => t.name)
          .join("、")}${usedBy.length > 3 ? " 等" : ""}），请先修改这些任务使用的服务器。`,
      });
      return;
    }
    modal.confirm({
      title: "删除服务器",
      content: `确定删除服务器「${server.name}」吗？删除后不可恢复。`,
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        await deleteServer(server.id);
        message.success("服务器已删除");
      },
    });
  };

  const columns: ColumnsType<Server> = [
    {
      title: "名称",
      dataIndex: "name",
      width: 160,
      render: (name: string) => <span className="font-medium text-[#1f2937]">{name}</span>,
    },
    {
      title: "主机",
      key: "host",
      width: 190,
      render: (_, record) => (
        <span className="font-mono text-[12.5px]">
          {record.host}:{record.port || 22}
        </span>
      ),
    },
    { title: "用户名", dataIndex: "username", width: 110 },
    {
      title: "认证方式",
      dataIndex: "authType",
      width: 100,
      render: (value: string) =>
        value === "privateKey" ? <Tag color="blue">私钥</Tag> : <Tag color="green">密码</Tag>,
    },
    {
      title: "root 密码",
      dataIndex: "rootPassword",
      width: 100,
      render: (value?: string) =>
        value ? <Tag color="green">已配置</Tag> : <Tag color="default">未配置</Tag>,
    },
    {
      title: "更新时间",
      dataIndex: "updatedAt",
      width: 170,
      render: (value: number) => <span className="text-[#6b7c74]">{formatTime(value)}</span>,
    },
    {
      title: "操作",
      key: "actions",
      width: 280,
      fixed: "right",
      render: (_, record) => (
        <Space size={2}>
          <Tooltip title="使用已保存的配置测试 SSH 登录">
            <Button
              type="text"
              size="small"
              icon={<ApiOutlined />}
              loading={testingId === record.id}
              onClick={() => handleTest(record)}
            >
              测试连接
            </Button>
          </Tooltip>
          <Button type="text" size="small" icon={<EditOutlined />} onClick={() => openEdit(record)}>
            编辑
          </Button>
          <Button type="text" size="small" icon={<CopyOutlined />} onClick={() => handleCopy(record)}>
            复制
          </Button>
          <Button type="text" size="small" danger icon={<DeleteOutlined />} onClick={() => handleDelete(record)}>
            删除
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <div className="mx-auto max-w-[1240px] px-6 py-5">
      <div className="mb-4 flex items-end justify-between">
        <div>
          <h1 className="m-0 flex items-center gap-2 text-[20px] font-bold text-[#14432f]">
            <CloudServerOutlined className="text-[#187b53]" />
            服务器管理
          </h1>
          <p className="mb-0 mt-1 text-[13px] text-[#6b7c74]">
            统一维护部署目标服务器，支持密码与私钥认证；凭据保存在本机 IndexedDB 中。
          </p>
        </div>
        <Button type="primary" icon={<PlusOutlined />} onClick={openAdd}>
          新增服务器
        </Button>
      </div>

      <Card bodyStyle={{ padding: 0 }} className="overflow-hidden">
        <Table<Server>
          rowKey="id"
          columns={columns}
          dataSource={[...servers].sort((a, b) => a.createdAt - b.createdAt)}
          pagination={false}
          scroll={{ x: 1080, y: "calc(100vh - 260px)" }}
          locale={{
            emptyText: (
              <div className="flex flex-col items-center gap-2 py-12 text-[#6b7c74]">
                <Typography.Text type="secondary">
                  还没有服务器，点击右上角「新增服务器」添加第一个部署目标。
                </Typography.Text>
              </div>
            ),
          }}
        />
      </Card>

      <ServerModal open={modalOpen} server={editing} onCancel={() => setModalOpen(false)} />
    </div>
  );
}
