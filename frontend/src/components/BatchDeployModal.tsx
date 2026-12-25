import { useEffect, useState } from "react";
import { App, Button, Form, InputNumber, Modal, Radio, Space, Typography } from "antd";
import { startBatch } from "../services/deploy";
import { useDataStore } from "../stores/dataStore";

interface BatchDeployModalProps {
  open: boolean;
  taskIds: string[];
  onCancel: () => void;
}

interface FormValues {
  mode: "serial" | "parallel";
  concurrency: number;
  failPolicy: "stop" | "continue";
}

export default function BatchDeployModal({ open, taskIds, onCancel }: BatchDeployModalProps) {
  const { message } = App.useApp();
  const settings = useDataStore((s) => s.settings);
  const [form] = Form.useForm<FormValues>();
  const [submitting, setSubmitting] = useState(false);
  const mode = Form.useWatch("mode", form) || "serial";

  useEffect(() => {
    if (!open) return;
    form.setFieldsValue({
      mode: "serial",
      concurrency: settings.parallelConcurrency || 3,
      failPolicy: settings.serialFailFast === false ? "continue" : "stop",
    });
  }, [open, settings, form]);

  const handleOk = async () => {
    let values: FormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    setSubmitting(true);
    try {
      const failFast = values.failPolicy !== "continue";
      const ids = [...taskIds];
      onCancel();
      // 不阻塞弹窗关闭，任务进度通过控制台查看。
      startBatch(ids, {
        mode: values.mode,
        concurrency: values.concurrency || settings.parallelConcurrency || 3,
        failFast,
      }).catch((error) => {
        message.error(`批量部署异常：${error instanceof Error ? error.message : String(error)}`);
      });
      message.success(`已创建批量部署批次：共 ${ids.length} 个任务`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      title={`批量部署（已选 ${taskIds.length} 个任务）`}
      width={500}
      onCancel={onCancel}
      destroyOnClose
      maskClosable={false}
      footer={
        <Space>
          <Button onClick={onCancel}>取消</Button>
          <Button type="primary" onClick={handleOk} loading={submitting}>
            开始部署
          </Button>
        </Space>
      }
    >
      <Form form={form} layout="vertical" className="pt-2" initialValues={{ mode: "serial", concurrency: 3 }}>
        <Form.Item label="执行方式" name="mode">
          <Radio.Group
            options={[
              { label: "串行（按顺序逐个执行）", value: "serial" },
              { label: "并行（按并发上限同时执行）", value: "parallel" },
            ]}
            className="flex flex-col gap-2"
          />
        </Form.Item>

        {mode === "serial" ? (
          <Form.Item
            label="串行失败策略"
            name="failPolicy"
            extra="默认取设置中的「串行部署失败后是否终止后续任务」"
          >
            <Radio.Group
              options={[
                { label: "失败即停", value: "stop" },
                { label: "失败后继续", value: "continue" },
              ]}
            />
          </Form.Item>
        ) : (
          <Form.Item
            label="并行并发上限"
            name="concurrency"
            rules={[
              { required: true, message: "请输入并发数" },
              {
                validator: async (_, value) => {
                  const num = Number(value);
                  if (!Number.isInteger(num) || num < 1 || num > 20) {
                    throw new Error("并发数范围为 1-20");
                  }
                },
              },
            ]}
            extra={`默认取设置中的并发上限（当前 ${settings.parallelConcurrency}），失败不影响其他任务`}
          >
            <InputNumber min={1} max={20} className="!w-[160px]" />
          </Form.Item>
        )}

        <Typography.Text type="secondary" className="text-xs">
          确认后将创建部署批次并跳转到控制台，可在控制台查看每个任务的实时日志、上传进度并取消全部任务。
        </Typography.Text>
      </Form>
    </Modal>
  );
}
