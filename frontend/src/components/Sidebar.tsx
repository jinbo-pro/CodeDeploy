import {
  ApiOutlined,
  CloudServerOutlined,
  DesktopOutlined,
  RocketOutlined,
  SettingOutlined,
} from "@ant-design/icons";
import type { ReactNode } from "react";
import { useRuntimeStore } from "../stores/runtimeStore";
import type { AppPage } from "../types";
import Logo from "./Logo";

interface NavItem {
  key: AppPage;
  label: string;
  icon: ReactNode;
}

const NAV_ITEMS: NavItem[] = [
  { key: "deploy", label: "部署任务", icon: <RocketOutlined /> },
  { key: "servers", label: "服务器管理", icon: <CloudServerOutlined /> },
  { key: "hooks", label: "钩子管理", icon: <ApiOutlined /> },
  { key: "console", label: "控制台", icon: <DesktopOutlined /> },
  { key: "settings", label: "设置", icon: <SettingOutlined /> },
];

export default function Sidebar() {
  const page = useRuntimeStore((s) => s.page);
  const setPage = useRuntimeStore((s) => s.setPage);
  const runs = useRuntimeStore((s) => s.runs);
  const runningCount = Object.values(runs).filter((r) => r.status === "running" || r.status === "pending").length;

  return (
    <aside className="flex w-[200px] shrink-0 flex-col border-r border-[#e3eae6] bg-white">
      <div className="flex items-center gap-2.5 px-4 pb-5 pt-5">
        <Logo size={34} />
        <div className="leading-tight">
          <div className="text-[16px] font-bold tracking-tight text-[#14432f]">CodeDeploy</div>
          <div className="text-[11px] text-[#7b8f85]">项目部署工具</div>
        </div>
      </div>

      <nav className="flex flex-1 flex-col gap-1 px-2.5">
        {NAV_ITEMS.map((item) => {
          const active = page === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setPage(item.key)}
              className={`flex h-10 w-full items-center gap-2.5 rounded-[6px] px-3 text-left text-[13.5px] transition-colors ${
                active
                  ? "bg-[#e7f4ee] font-semibold text-[#187b53]"
                  : "text-[#44564e] hover:bg-[#f1f6f3] hover:text-[#187b53]"
              }`}
            >
              <span className="text-[15px]">{item.icon}</span>
              <span className="flex-1">{item.label}</span>
              {item.key === "console" && runningCount > 0 && (
                <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#187b53] px-1.5 text-[11px] font-semibold text-white">
                  {runningCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="border-t border-[#eef2f0] px-4 py-3 text-[11px] leading-relaxed text-[#8a9a93]">
        <div>Windows 桌面端</div>
        <div>v1.0.0</div>
      </div>
    </aside>
  );
}
