import * as React from "react";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { Circle } from "lucide-react";
import { cn } from "../../lib/utils";

export const RadioGroup = React.forwardRef<
  React.ComponentRef<typeof RadioGroupPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Root>
>(({ className, ...props }, ref) => (
  <RadioGroupPrimitive.Root ref={ref} className={cn("grid gap-2", className)} {...props} />
));
RadioGroup.displayName = "RadioGroup";

export const RadioGroupItem = React.forwardRef<
  React.ComponentRef<typeof RadioGroupPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Item>
>(({ className, ...props }, ref) => (
  <RadioGroupPrimitive.Item
    ref={ref}
    className={cn(
      "aspect-square size-4 shrink-0 cursor-pointer rounded-full border border-input bg-card text-primary shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/35 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary",
      className,
    )}
    {...props}
  >
    <RadioGroupPrimitive.Indicator className="flex items-center justify-center">
      <Circle className="size-2 fill-primary text-primary" />
    </RadioGroupPrimitive.Indicator>
  </RadioGroupPrimitive.Item>
));
RadioGroupItem.displayName = "RadioGroupItem";

export interface RadioOption {
  label: React.ReactNode;
  value: string;
  description?: React.ReactNode;
}

export interface RadioOptionsProps {
  options: RadioOption[];
  value?: string;
  onChange?: (value: string) => void;
  className?: string;
  optionClassName?: string;
  disabled?: boolean;
  vertical?: boolean;
}

/** 便捷单选组：支持横向/纵向与描述文字 */
export function RadioOptions({
  options,
  value,
  onChange,
  className,
  optionClassName,
  disabled,
  vertical = false,
}: RadioOptionsProps) {
  const baseId = React.useId();
  return (
    <RadioGroup
      value={value}
      onValueChange={(v) => onChange?.(v)}
      disabled={disabled}
      className={cn(vertical ? "flex flex-col gap-2.5" : "flex flex-wrap items-center gap-x-5 gap-y-2", className)}
    >
      {options.map((option) => {
        const id = `${baseId}-${option.value}`;
        return (
          <div key={option.value} className={cn("flex items-start gap-2", optionClassName)}>
            <RadioGroupItem value={option.value} id={id} className="mt-0.5" />
            <label htmlFor={id} className="cursor-pointer text-[13px] leading-5 text-foreground">
              {option.label}
              {option.description ? (
                <div className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{option.description}</div>
              ) : null}
            </label>
          </div>
        );
      })}
    </RadioGroup>
  );
}
