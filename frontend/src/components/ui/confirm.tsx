import * as React from "react";
import { create } from "zustand";
import { Button } from "./button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./dialog";

export interface ConfirmOptions {
  title: string;
  content?: React.ReactNode;
  okText?: string;
  cancelText?: string;
  danger?: boolean;
  hideCancel?: boolean;
  onOk?: () => void | Promise<void>;
  onCancel?: () => void;
}

interface ConfirmState {
  current: { id: number; options: ConfirmOptions } | null;
  loading: boolean;
  open: (options: ConfirmOptions) => void;
  close: (id: number) => void;
  setLoading: (loading: boolean) => void;
}

let seq = 0;

const useConfirmStore = create<ConfirmState>((set) => ({
  current: null,
  loading: false,
  open: (options) => set({ current: { id: ++seq, options }, loading: false }),
  close: (id) =>
    set((state) => (state.current?.id === id ? { current: null, loading: false } : state)),
  setLoading: (loading) => set({ loading }),
}));

/** 命令式确认框，替代 antd Modal.confirm */
export function confirm(options: ConfirmOptions) {
  useConfirmStore.getState().open(options);
}

/** 挂载在 App 根部的确认框宿主 */
export function ConfirmHost() {
  const current = useConfirmStore((s) => s.current);
  const loading = useConfirmStore((s) => s.loading);
  const close = useConfirmStore((s) => s.close);
  const setLoading = useConfirmStore((s) => s.setLoading);

  const options = current?.options;
  const id = current?.id ?? 0;

  const handleOpenChange = (open: boolean) => {
    if (open || !current) return;
    const opts = current.options;
    close(current.id);
    opts.onCancel?.();
  };

  const handleOk = async () => {
    if (!current) return;
    const { id: currentId, options: opts } = current;
    setLoading(true);
    try {
      await opts.onOk?.();
    } catch {
      // 由调用方自行提示错误，这里只负责关闭
    } finally {
      setLoading(false);
      close(currentId);
    }
  };

  return (
    <Dialog open={Boolean(current)} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-[460px]" showClose={false}>
        <DialogHeader>
          <DialogTitle>{options?.title}</DialogTitle>
          <DialogDescription className="sr-only">{options?.title}</DialogDescription>
        </DialogHeader>
        {options?.content ? (
          <div className="text-[13px] leading-relaxed text-muted-foreground">{options.content}</div>
        ) : null}
        <DialogFooter>
          {!options?.hideCancel && (
            <Button variant="outline" onClick={() => handleOpenChange(false)} disabled={loading}>
              {options?.cancelText || "取消"}
            </Button>
          )}
          <Button variant={options?.danger ? "destructive" : "default"} loading={loading} onClick={handleOk}>
            {options?.okText || "确定"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
