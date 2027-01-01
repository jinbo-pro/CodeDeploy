import { Loader2 } from "lucide-react";
import { useRuntimeStore } from "../stores/runtimeStore";

export default function StatusBar() {
  const runs = useRuntimeStore((s) => s.runs);
  const workflowRuns = useRuntimeStore((s) => s.workflowRuns);
  const lastStatusText = useRuntimeStore((s) => s.lastStatusText);
  const setPage = useRuntimeStore((s) => s.setPage);

  const running =
    Object.values(runs).filter((r) => r.status === "running" || r.status === "pending").length +
    Object.values(workflowRuns).filter((r) => r.status === "running" || r.status === "pending").length;

  return (
    <button
      type="button"
      onClick={() => setPage("console")}
      title="点击进入控制台"
      className="flex h-[30px] w-full shrink-0 cursor-pointer items-center gap-3 border-t border-border bg-card px-4 text-left text-[12px] text-muted-foreground transition-colors hover:bg-accent/60"
    >
      <span className="flex items-center gap-1.5">
        {running > 0 ? (
          <Loader2 className="size-3.5 animate-spin text-primary" />
        ) : (
          <span className="inline-block size-2 rounded-full bg-primary/40" />
        )}
        <span>
          运行中 <span className="font-semibold text-primary">{running}</span> 个任务
        </span>
      </span>
      <span className="h-3 w-px bg-border" />
      <span className="truncate">{lastStatusText}</span>
    </button>
  );
}
