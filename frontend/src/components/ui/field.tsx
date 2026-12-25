import * as React from "react";
import { Label } from "./label";
import { cn } from "../../lib/utils";

export interface FieldProps {
  label?: React.ReactNode;
  required?: boolean;
  error?: string;
  extra?: React.ReactNode;
  htmlFor?: string;
  className?: string;
  children: React.ReactNode;
}

/** 表单字段：标签 + 控件 + 错误/说明 */
export function Field({ label, required, error, extra, htmlFor, className, children }: FieldProps) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {label ? (
        <Label htmlFor={htmlFor} className="text-[12.5px] font-medium text-foreground/85">
          {label}
          {required && <span className="ml-0.5 text-destructive">*</span>}
        </Label>
      ) : null}
      {children}
      {error ? (
        <p className="text-[12px] leading-snug text-destructive">{error}</p>
      ) : extra ? (
        <div className="text-[12px] leading-relaxed text-muted-foreground">{extra}</div>
      ) : null}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "inline-block size-5 animate-spin rounded-full border-2 border-muted border-t-primary",
        className,
      )}
    />
  );
}
