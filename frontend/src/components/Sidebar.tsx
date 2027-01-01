import { useState } from "react";
import { Moon, Rocket, Server, Settings, SquareTerminal, Sun, Webhook, Workflow, type LucideIcon } from "lucide-react";
import { useRuntimeStore } from "../stores/runtimeStore";
import type { AppPage } from "../types";
import Logo from "./Logo";
import { Button } from "./ui/button";
import { Tip } from "./ui/tooltip";
import { getInitialTheme, toggleTheme, type ThemeMode } from "../lib/theme";
import { cn } from "../lib/utils";

interface NavItem {
  key: AppPage;
  label: string;
  icon: LucideIcon;
}

const NAV_ITEMS: NavItem[] = [
  { key: "deploy", label: "部署任务", icon: Rocket },
  { key: "workflows", label: "工作流", icon: Workflow },
  { key: "console", label: "控制台", icon: SquareTerminal },
  { key: "servers", label: "服务器管理", icon: Server },
  { key: "hooks", label: "钩子管理", icon: Webhook },
  { key: "settings", label: "设置", icon: Settings },
];

export default function Sidebar() {
  const page = useRuntimeStore((s) => s.page);
  const setPage = useRuntimeStore((s) => s.setPage);
  const runs = useRuntimeStore((s) => s.runs);
  const workflowRuns = useRuntimeStore((s) => s.workflowRuns);
  const runningCount =
    Object.values(runs).filter((r) => r.status === "running" || r.status === "pending").length +
    Object.values(workflowRuns).filter((r) => r.status === "running" || r.status === "pending").length;
  const [isDark, setIsDark] = useState(() => getInitialTheme() === "dark");

  const handleToggleTheme = (e: React.MouseEvent<HTMLButtonElement>) => {
    const next: ThemeMode = isDark ? "light" : "dark";
    toggleTheme(next, { x: e.clientX, y: e.clientY });
    setIsDark(next === "dark");
  };

  return (
    <aside className="flex w-[200px] shrink-0 flex-col border-r border-border bg-card">
      <div className="flex items-center gap-2.5 px-4 pb-5 pt-5">
        <Logo size={34} />
        <div className="leading-tight">
          <div className="text-[16px] font-bold tracking-tight text-foreground">CodeDeploy</div>
          <div className="text-[11px] text-muted-foreground">项目部署工具</div>
        </div>
      </div>

      <nav className="flex flex-1 flex-col gap-1 px-2.5">
        {NAV_ITEMS.map((item) => {
          const active = page === item.key;
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setPage(item.key)}
              className={cn(
                "flex h-10 w-full cursor-pointer items-center gap-2.5 rounded-md px-3 text-left text-[13.5px] transition-colors",
                active
                  ? "bg-primary/10 font-semibold text-primary"
                  : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
              )}
            >
              <Icon className="size-4" />
              <span className="flex-1">{item.label}</span>
              {item.key === "console" && runningCount > 0 && (
                <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground">
                  {runningCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="flex items-center justify-between gap-2 border-t border-border/70 px-4 py-3 text-[11px] leading-relaxed text-muted-foreground">
        <div>
          <div>桌面端</div>
          <div>v{__APP_VERSION__}</div>
        </div>
        <Tip content={isDark ? "切换亮色模式" : "切换暗黑模式"}>
          <span className="inline-flex">
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground hover:text-foreground"
              aria-label={isDark ? "切换亮色模式" : "切换暗黑模式"}
              onClick={handleToggleTheme}
            >
              {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </Button>
          </span>
        </Tip>
      </div>
    </aside>
  );
}
