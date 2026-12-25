import { useEffect, useState } from "react";
import { toast } from "sonner";
import { startBatch } from "../services/deploy";
import { useDataStore } from "../stores/dataStore";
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
import { InputNumber } from "./ui/input-number";
import { RadioOptions } from "./ui/radio-group";

interface BatchDeployModalProps {
  open: boolean;
  taskIds: string[];
  onCancel: () => void;
}

export default function BatchDeployModal({ open, taskIds, onCancel }: BatchDeployModalProps) {
  const settings = useDataStore((s) => s.settings);
  const [mode, setMode] = useState<"serial" | "parallel">("serial");
  const [concurrency, setConcurrency] = useState<number | undefined>(3);
  const [failPolicy, setFailPolicy] = useState<"stop" | "continue">("stop");
  const [concurrencyError, setConcurrencyError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMode("serial");
    setConcurrency(settings.parallelConcurrency || 3);
    setFailPolicy(settings.serialFailFast === false ? "continue" : "stop");
    setConcurrencyError("");
  }, [open, settings]);

  const handleOk = () => {
    if (mode === "parallel") {
      const num = Number(concurrency);
      if (!Number.isInteger(num) || num < 1 || num > 20) {
        setConcurrencyError("并发数范围为 1-20");
        return;
      }
    }
    setSubmitting(true);
    try {
      const failFast = failPolicy !== "continue";
      const ids = [...taskIds];
      onCancel();
      startBatch(ids, {
        mode,
        concurrency: concurrency || settings.parallelConcurrency || 3,
        failFast,
      }).catch((error) => {
        toast.error(`批量部署异常：${error instanceof Error ? error.message : String(error)}`);
      });
      toast.success(`已创建批量部署批次：共 ${ids.length} 个任务`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="max-w-[500px]">
        <DialogHeader>
          <DialogTitle>批量部署（已选 {taskIds.length} 个任务）</DialogTitle>
          <DialogDescription className="sr-only">批量部署执行方式</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3.5 pt-1">
          <Field label="执行方式">
            <RadioOptions
              vertical
              value={mode}
              onChange={(v) => setMode(v as "serial" | "parallel")}
              options={[
                { label: "串行（按顺序逐个执行）", value: "serial" },
                { label: "并行（按并发上限同时执行）", value: "parallel" },
              ]}
            />
          </Field>

          {mode === "serial" ? (
            <Field label="串行失败策略" extra="默认取设置中的「串行部署失败后是否终止后续任务」">
              <RadioOptions
                value={failPolicy}
                onChange={(v) => setFailPolicy(v as "stop" | "continue")}
                options={[
                  { label: "失败即停", value: "stop" },
                  { label: "失败后继续", value: "continue" },
                ]}
              />
            </Field>
          ) : (
            <Field
              label="并行并发上限"
              required
              error={concurrencyError}
              extra={`默认取设置中的并发上限（当前 ${settings.parallelConcurrency}），失败不影响其他任务`}
            >
              <InputNumber
                value={concurrency}
                onChange={(v) => {
                  setConcurrency(v);
                  if (concurrencyError) setConcurrencyError("");
                }}
                min={1}
                max={20}
                className="w-[160px]"
              />
            </Field>
          )}

          <p className="m-0 text-[12px] leading-relaxed text-muted-foreground">
            确认后将创建部署批次并跳转到控制台，可在控制台查看每个任务的实时日志、上传进度并取消全部任务。
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            取消
          </Button>
          <Button onClick={handleOk} loading={submitting}>
            开始部署
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
