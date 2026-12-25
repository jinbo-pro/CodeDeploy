import * as React from "react";
import { cn } from "../../lib/utils";

export interface InputNumberProps {
  value?: number | null;
  onChange?: (value: number | undefined) => void;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  id?: string;
}

/** 轻量数字输入：空值回调 undefined，数值合法性交由表单校验 */
export function InputNumber({
  value,
  onChange,
  min,
  max,
  step = 1,
  placeholder,
  className,
  disabled,
  id,
}: InputNumberProps) {
  return (
    <input
      id={id}
      type="number"
      inputMode="numeric"
      value={value === null || value === undefined || Number.isNaN(value) ? "" : value}
      min={min}
      max={max}
      step={step}
      placeholder={placeholder}
      disabled={disabled}
      onChange={(e) => {
        const raw = e.target.value;
        if (raw === "") {
          onChange?.(undefined);
          return;
        }
        const parsed = Number(raw);
        if (Number.isNaN(parsed)) return;
        onChange?.(parsed);
      }}
      className={cn(
        "flex h-9 w-full rounded-md border border-input bg-card px-3 py-1 text-[13px] shadow-xs transition-[border-color,box-shadow] outline-none placeholder:text-muted-foreground/60 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
    />
  );
}
