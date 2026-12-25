import { useEffect, useMemo, useState } from "react";
import { App, Button, Card, Dropdown, Empty, Form, Input, Modal, Radio, Space, Tag, Tooltip, Typography } from "antd";
import {
  ApiOutlined,
  ArrowDownOutlined,
  ArrowUpOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
} from "@ant-design/icons";
import HookItemModal from "../components/HookItemModal";
import {
  HOOK_STAGES,
  cloneProfile,
  countProfileHooks,
  createProfileFromTemplate,
  targetLabel,
  templateLabel,
  type HookTemplate,
} from "../constants/hooks";
import { newId } from "../db";
import { useDataStore } from "../stores/dataStore";
import { useRuntimeStore } from "../stores/runtimeStore";
import type { HookItem, HookProfile, HookStage } from "../types";

export default function HooksPage() {
  const { message, modal } = App.useApp();
  const profiles = useDataStore((s) => s.hookProfiles);
  const saveHookProfile = useDataStore((s) => s.saveHookProfile);
  const deleteHookProfile = useDataStore((s) => s.deleteHookProfile);
  const tasks = useDataStore((s) => s.tasks);
  const runs = useRuntimeStore((s) => s.runs);
  const runningCount = Object.values(runs).filter((r) => r.status === "running" || r.status === "pending").length;
  const locked = runningCount > 0;

  const [activeId, setActiveId] = useState<string>("");
  const [templateOpen, setTemplateOpen] = useState(false);
  const [templateForm] = Form.useForm<{ template: HookTemplate; name: string }>();
  const [hookModalOpen, setHookModalOpen] = useState(false);
  const [editingStage, setEditingStage] = useState<HookStage>("beforeUpload");
  const [editingHook, setEditingHook] = useState<HookItem | null>(null);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeId) || null,
    [profiles, activeId],
  );

  useEffect(() => {
    if (!activeProfile && profiles.length > 0) {
      setActiveId(profiles[0].id);
    }
    if (activeProfile && !profiles.some((p) => p.id === activeId)) {
      setActiveId(profiles[0]?.id || "");
    }
  }, [profiles, activeId, activeProfile]);

  const updateProfile = async (profile: HookProfile, patch: Partial<HookProfile>) => {
    const updated: HookProfile = { ...profile, ...patch, updatedAt: Date.now() };
    await saveHookProfile(updated);
  };

  const openTemplate = () => {
    if (locked) {
      message.warning("有任务正在运行，暂不能修改钩子方案");
      return;
    }
    templateForm.setFieldsValue({
      template: "frontend",
      name: `钩子方案 ${profiles.length + 1}`,
    });
    setTemplateOpen(true);
  };

  const handleCreate = async () => {
    let values: { template: HookTemplate; name: string };
    try {
      values = await templateForm.validateFields();
    } catch {
      return;
    }
    const profile = createProfileFromTemplate(values.template, values.name.trim());
    await saveHookProfile(profile);
    setActiveId(profile.id);
    setTemplateOpen(false);
    message.success(`已创建方案「${profile.name}」`);
  };

  const handleCopy = async () => {
    if (!activeProfile || locked) return;
    const copy = cloneProfile(activeProfile);
    await saveHookProfile(copy);
    setActiveId(copy.id);
    message.success(`已复制方案「${activeProfile.name}」`);
  };

  const handleDelete = () => {
    if (!activeProfile || locked) return;
    const profile = activeProfile;
    const refCount = tasks.filter((t) => t.hookProfileId === profile.id).length;
    modal.confirm({
      title: "删除钩子方案",
      content: `确定删除钩子方案「${profile.name}」吗？${
        refCount > 0 ? `已引用该方案的 ${refCount} 个部署任务将回到内置流程。` : "删除后不可恢复。"
      }`,
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        await deleteHookProfile(profile.id);
        message.success("方案已删除");
      },
    });
  };

  const handleReset = (template: HookTemplate) => {
    if (!activeProfile || locked) return;
    const profile = activeProfile;
    modal.confirm({
      title: "重置方案",
      content: `将「${profile.name}」重置为${templateLabel(template)}？当前阶段编排会被替换。`,
      okText: "重置",
      cancelText: "取消",
      onOk: async () => {
        const fresh = createProfileFromTemplate(template, profile.name);
        await updateProfile(profile, { stages: fresh.stages, updatedAt: Date.now() });
        message.success(`已重置为${templateLabel(template)}`);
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
    modal.confirm({
      title: "移除钩子",
      content: `确定从「${HOOK_STAGES.find((s) => s.key === stage)?.label}」阶段移除「${hook.name || hook.builtin}」吗？`,
      okText: "移除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        const stages = { ...profile.stages };
        stages[stage] = (stages[stage] || []).filter((h) => h.id !== hook.id);
        await updateProfile(profile, { stages });
        message.success("钩子已移除");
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
        <div className="mb-3 flex items-end justify-between">
          <div>
            <h1 className="m-0 flex items-center gap-2 text-[20px] font-bold text-[#14432f]">
              <ApiOutlined className="text-[#187b53]" />
              钩子管理
            </h1>
            <p className="mb-0 mt-1 text-[12.5px] text-[#6b7c74]">按阶段编排内置钩子与自定义命令</p>
          </div>
          <Button type="primary" size="small" icon={<PlusOutlined />} onClick={openTemplate} disabled={locked}>
            新增方案
          </Button>
        </div>
        {locked && (
          <div className="mb-2 rounded-[6px] border border-[#f3dca6] bg-[#fff9e8] px-3 py-2 text-[12px] text-[#9a6a00]">
            有 {runningCount} 个任务正在运行，运行期间禁止修改方案。
          </div>
        )}
        <div className="flex-1 overflow-auto rounded-lg border border-[#e3eae6] bg-white p-2">
          {profiles.length === 0 ? (
            <div className="px-3 py-8 text-center text-[12.5px] leading-relaxed text-[#7b8f85]">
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
                    className={`cursor-pointer rounded-[6px] border px-3 py-2.5 transition-colors ${
                      active
                        ? "border-[#9fd3bd] bg-[#e7f4ee]"
                        : "border-transparent hover:border-[#e3eae6] hover:bg-[#f6faf8]"
                    }`}
                  >
                    <div className={`truncate text-[13.5px] font-semibold ${active ? "text-[#146347]" : "text-[#2b3a33]"}`}>
                      {profile.name}
                    </div>
                    <div className="mt-0.5 truncate text-[12px] text-[#7b8f85]">
                      {profile.description || "未填写说明"}
                    </div>
                    <div className="mt-1 text-[11.5px] text-[#187b53]">
                      {countProfileHooks(profile)} 个钩子
                    </div>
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
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#e3eae6] bg-white px-4 py-3">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <Input
                  key={`${activeProfile.id}-name`}
                  defaultValue={activeProfile.name}
                  maxLength={60}
                  placeholder="方案名称"
                  disabled={locked}
                  className="!max-w-[260px] font-semibold"
                  onBlur={(e) => {
                    const value = e.target.value.trim();
                    if (value && value !== activeProfile.name) {
                      updateProfile(activeProfile, { name: value });
                    } else if (!value) {
                      e.target.value = activeProfile.name;
                    }
                  }}
                  onPressEnter={(e) => (e.target as HTMLInputElement).blur()}
                />
                <Input
                  key={`${activeProfile.id}-desc`}
                  defaultValue={activeProfile.description || ""}
                  maxLength={120}
                  placeholder="方案说明（可选）"
                  disabled={locked}
                  className="!max-w-[360px]"
                  onBlur={(e) => {
                    const value = e.target.value.trim();
                    if (value !== (activeProfile.description || "")) {
                      updateProfile(activeProfile, { description: value });
                    }
                  }}
                  onPressEnter={(e) => (e.target as HTMLInputElement).blur()}
                />
              </div>
              <Space size={6}>
                <Button size="small" icon={<CopyOutlined />} onClick={handleCopy} disabled={locked}>
                  复制方案
                </Button>
                <Dropdown
                  disabled={locked}
                  menu={{
                    items: [
                      { key: "frontend", label: "重置为前端默认流程" },
                      { key: "java", label: "重置为 Java 默认流程" },
                      { key: "blank", label: "重置为空白方案" },
                    ],
                    onClick: ({ key }) => handleReset(key as HookTemplate),
                  }}
                >
                  <Button size="small" icon={<ReloadOutlined />} disabled={locked}>
                    重置
                  </Button>
                </Dropdown>
                <Button size="small" danger icon={<DeleteOutlined />} onClick={handleDelete} disabled={locked}>
                  删除方案
                </Button>
              </Space>
            </div>

            <div className="min-h-0 flex-1 overflow-auto pr-1">
              {countProfileHooks(activeProfile) === 0 && (
                <div className="mb-3 rounded-[6px] border border-[#d8e8e1] bg-[#f2faf6] px-3 py-2 text-[12.5px] text-[#3d6b57]">
                  该方案还没有任何钩子，选用后部署只会建立服务器连接（连接测试仍可用），不执行上传等动作。
                </div>
              )}
              <div className="flex flex-col gap-3">
                {HOOK_STAGES.map((stage) => {
                  const list = activeProfile.stages?.[stage.key] || [];
                  return (
                    <Card
                      key={stage.key}
                      size="small"
                      title={
                        <div className="flex items-center gap-2">
                          <span className="text-[14px] font-semibold text-[#1f3d31]">{stage.label}</span>
                          <Tag color="green" bordered={false}>
                            {stage.location}
                          </Tag>
                          <span className="text-[12px] font-normal text-[#7b8f85]">{stage.description}</span>
                        </div>
                      }
                      extra={
                        <Button
                          size="small"
                          icon={<PlusOutlined />}
                          onClick={() => openAddHook(stage.key)}
                          disabled={locked}
                        >
                          添加钩子
                        </Button>
                      }
                      bodyStyle={{ padding: list.length === 0 ? "10px 12px" : "8px 12px" }}
                    >
                      {list.length === 0 ? (
                        <div className="text-[12.5px] text-[#9aa9a2]">暂未配置钩子</div>
                      ) : (
                        <div className="flex flex-col gap-2">
                          {list.map((hook, index) => (
                            <div
                              key={hook.id}
                              className="flex items-start gap-3 rounded-[6px] border border-[#e8efeb] bg-[#fbfdfc] px-3 py-2"
                            >
                              <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#e7f4ee] text-[11.5px] font-semibold text-[#187b53]">
                                {index + 1}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Tag color={hook.kind === "builtin" ? "green" : "blue"} bordered={false}>
                                    {hook.kind === "builtin" ? "内置钩子" : targetLabel(hook.target)}
                                  </Tag>
                                  <span className="text-[13px] font-semibold text-[#1f2937]">
                                    {hook.name || hook.builtin}
                                  </span>
                                  {hook.description && (
                                    <span className="truncate text-[12px] text-[#7b8f85]">{hook.description}</span>
                                  )}
                                </div>
                                {hook.kind === "command" && hook.command && (
                                  <code className="mt-1 block truncate rounded bg-[#eef3f0] px-2 py-1 font-mono text-[12px] text-[#2b4a3c]">
                                    {hook.command}
                                  </code>
                                )}
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                  {hook.timeout ? (
                                    <Tag color="orange" bordered={false} className="!text-[11px]">
                                      超时 {hook.timeout}ms
                                    </Tag>
                                  ) : null}
                                  {hook.cwd ? (
                                    <Tag bordered={false} className="!text-[11px]">
                                      目录 {hook.cwd}
                                    </Tag>
                                  ) : null}
                                  {hook.continueOnError && (
                                    <Tag bordered={false} className="!text-[11px]">
                                      失败继续
                                    </Tag>
                                  )}
                                  {hook.allowFailure && (
                                    <Tag bordered={false} className="!text-[11px]">
                                      非 0 仅告警
                                    </Tag>
                                  )}
                                </div>
                              </div>
                              <Space size={0} className="shrink-0">
                                <Tooltip title="上移">
                                  <Button
                                    type="text"
                                    size="small"
                                    icon={<ArrowUpOutlined />}
                                    disabled={locked || index === 0}
                                    onClick={() => moveHook(stage.key, index, -1)}
                                  />
                                </Tooltip>
                                <Tooltip title="下移">
                                  <Button
                                    type="text"
                                    size="small"
                                    icon={<ArrowDownOutlined />}
                                    disabled={locked || index === list.length - 1}
                                    onClick={() => moveHook(stage.key, index, 1)}
                                  />
                                </Tooltip>
                                <Button
                                  type="text"
                                  size="small"
                                  icon={<EditOutlined />}
                                  disabled={locked}
                                  onClick={() => openEditHook(stage.key, hook)}
                                >
                                  编辑
                                </Button>
                                <Button
                                  type="text"
                                  size="small"
                                  danger
                                  icon={<DeleteOutlined />}
                                  disabled={locked}
                                  onClick={() => removeHook(stage.key, hook)}
                                />
                              </Space>
                            </div>
                          ))}
                        </div>
                      )}
                    </Card>
                  );
                })}
              </div>
              <div className="mt-3 rounded-[6px] bg-[#f3f7f5] px-3 py-2 text-[12px] leading-relaxed text-[#6b7c74]">
                提示：阶段执行顺序固定为 上传前 → 连接后 → 上传 → 上传后 → 部署成功 / 部署失败，同一阶段内的钩子按列表顺序依次执行。
                部署任务选用方案后，构建命令仍会先执行（除非快捷部署 / 连接测试），之后按方案阶段执行并替代内置流水线。
              </div>
            </div>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-[#cfdcd6] bg-white">
            <Empty
              description={
                <div className="text-[#6b7c74]">
                  <div className="text-[14px] font-medium text-[#2b3a33]">请选择或新增钩子方案</div>
                  <div className="mt-1 text-[12.5px]">方案可自由组合内置钩子与自定义命令钩子，选中部署任务后生效。</div>
                </div>
              }
            />
          </div>
        )}
      </section>

      <Modal
        open={templateOpen}
        title="新增钩子方案"
        width={460}
        onCancel={() => setTemplateOpen(false)}
        onOk={handleCreate}
        okText="创建"
        cancelText="取消"
        destroyOnClose
      >
        <Form form={templateForm} layout="vertical" className="pt-2" initialValues={{ template: "frontend" }}>
          <Form.Item label="方案名称" name="name" rules={[{ required: true, message: "请输入方案名称" }]}>
            <Input maxLength={60} placeholder="例如：前端生产部署" />
          </Form.Item>
          <Form.Item label="初始模板" name="template">
            <Radio.Group className="flex flex-col gap-2">
              <Radio value="frontend">
                <span className="font-medium">前端默认流程</span>
                <Typography.Text type="secondary" className="ml-2 text-xs">
                  压缩 → 备份 → 上传 → 解压 → 通知
                </Typography.Text>
              </Radio>
              <Radio value="java">
                <span className="font-medium">Java 默认流程</span>
                <Typography.Text type="secondary" className="ml-2 text-xs">
                  备份 → 上传 → 重启 → 通知
                </Typography.Text>
              </Radio>
              <Radio value="blank">
                <span className="font-medium">空白方案</span>
                <Typography.Text type="secondary" className="ml-2 text-xs">
                  从零开始自由编排
                </Typography.Text>
              </Radio>
            </Radio.Group>
          </Form.Item>
        </Form>
      </Modal>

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
