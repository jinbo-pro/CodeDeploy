import { cn } from "../../lib/utils";

export function Progress({
  value = 0,
  className,
  indicatorClassName,
}: {
  value?: number;
  className?: string;
  indicatorClassName?: string;
}) {
  const percent = Math.min(100, Math.max(0, value));
  return (
    <div className={cn("relative h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}>
      <div
        className={cn("h-full rounded-full bg-primary transition-[width] duration-200", indicatorClassName)}
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}
