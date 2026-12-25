import { LoadingOutlined } from "@ant-design/icons";
import { useRuntimeStore } from "../stores/runtimeStore";

export default function StatusBar() {
  const runs = useRuntimeStore((s) => s.runs);
  const lastStatusText = useRuntimeStore((s) => s.lastStatusText);
  const setPage = useRuntimeStore((s) => s.setPage);

  const running = Object.values(runs).filter((r) => r.status === "running" || r.status === "pending").length;

  return (
    <button
      type="button"
      onClick={() => setPage("console")}
      title="点击进入控制台"
      className="flex h-[30px] w-full shrink-0 items-center gap-3 border-t border-[#e3eae6] bg-white px-4 text-left text-[12px] text-[#5c6f66] hover:bg-[#f6faf8]"
    >
      <span className="flex items-center gap-1.5">
        {running > 0 ? (
          <LoadingOutlined className="text-[#187b53]" />
        ) : (
          <span className="inline-block h-2 w-2 rounded-full bg-[#9fc4b3]" />
        )}
        <span>
          运行中 <span className="font-semibold text-[#187b53]">{running}</span> 个任务
        </span>
      </span>
      <span className="h-3 w-px bg-[#e0e8e4]" />
      <span className="truncate">{lastStatusText}</span>
    </button>
  );
}
