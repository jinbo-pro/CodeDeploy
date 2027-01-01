import { useEffect } from "react";
import { Toaster } from "sonner";
import Sidebar from "./components/Sidebar";
import StatusBar from "./components/StatusBar";
import { Button } from "./components/ui/button";
import { ConfirmHost } from "./components/ui/confirm";
import { Spinner } from "./components/ui/field";
import { TooltipProvider } from "./components/ui/tooltip";
import ConsolePage from "./pages/ConsolePage";
import DeployPage from "./pages/DeployPage";
import HooksPage from "./pages/HooksPage";
import ServersPage from "./pages/ServersPage";
import SettingsPage from "./pages/SettingsPage";
import WorkflowsPage from "./pages/WorkflowsPage";
import * as bridge from "./services/bridge";
import { registerDeployEvents } from "./services/events";
import { markMcpFrontendReady, registerMcpBridge } from "./services/mcpBridge";
import { useDataStore } from "./stores/dataStore";
import { useRuntimeStore } from "./stores/runtimeStore";

function PageContent() {
  const page = useRuntimeStore((s) => s.page);
  switch (page) {
    case "workflows":
      return <WorkflowsPage />;
    case "servers":
      return <ServersPage />;
    case "hooks":
      return <HooksPage />;
    case "console":
      return <ConsolePage />;
    case "settings":
      return <SettingsPage />;
    default:
      return <DeployPage />;
  }
}

export default function App() {
  const loaded = useDataStore((s) => s.loaded);
  const loadError = useDataStore((s) => s.loadError);

  const bootstrap = () => {
    useDataStore
      .getState()
      .loadAll()
      .then(() => {
        // 数据加载完成后登记 MCP 桥接并通知 Go 侧前端已就绪。
        void markMcpFrontendReady();
      })
      .catch(() => {
        // 错误信息已写入 loadError，界面展示重试入口。
      });
  };

  useEffect(() => {
    registerDeployEvents();
    registerMcpBridge();
    bridge
      .getPaths()
      .then((paths) => useDataStore.getState().setPaths(paths))
      .catch(() => {
        // 路径信息仅用于设置页展示，失败不影响核心功能。
      });
    bootstrap();
  }, []);

  return (
    <TooltipProvider delayDuration={250}>
      <div className="flex h-screen w-screen overflow-hidden">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <main className="min-h-0 flex-1 overflow-auto">
            {loadError && !loaded ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                <div className="text-[16px] font-semibold text-destructive">数据加载失败</div>
                <div className="max-w-[420px] text-[13px] text-muted-foreground">{loadError}</div>
                <Button onClick={bootstrap}>重试</Button>
              </div>
            ) : !loaded ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
                <Spinner className="size-7" />
                <span className="text-[13px]">正在加载数据...</span>
              </div>
            ) : (
              <PageContent />
            )}
          </main>
          <StatusBar />
        </div>
      </div>
      <ConfirmHost />
      <Toaster
        position="top-center"
        toastOptions={{
          style: { fontSize: "13px", borderRadius: "8px" },
        }}
      />
    </TooltipProvider>
  );
}
