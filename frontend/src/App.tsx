import { useEffect } from "react";
import { App as AntApp, Button, ConfigProvider, Result, Spin } from "antd";
import zhCN from "antd/locale/zh_CN";
import Sidebar from "./components/Sidebar";
import StatusBar from "./components/StatusBar";
import ConsolePage from "./pages/ConsolePage";
import DeployPage from "./pages/DeployPage";
import HooksPage from "./pages/HooksPage";
import ServersPage from "./pages/ServersPage";
import SettingsPage from "./pages/SettingsPage";
import * as bridge from "./services/bridge";
import { registerDeployEvents } from "./services/events";
import { useDataStore } from "./stores/dataStore";
import { useRuntimeStore } from "./stores/runtimeStore";

function PageContent() {
  const page = useRuntimeStore((s) => s.page);
  switch (page) {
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
  const loading = useDataStore((s) => s.loading);
  const loadError = useDataStore((s) => s.loadError);

  const bootstrap = () => {
    useDataStore
      .getState()
      .loadAll()
      .catch(() => {
        // 错误信息已写入 loadError，界面展示重试入口。
      });
  };

  useEffect(() => {
    registerDeployEvents();
    bridge
      .getPaths()
      .then((paths) => useDataStore.getState().setPaths(paths))
      .catch(() => {
        // 路径信息仅用于设置页展示，失败不影响核心功能。
      });
    bootstrap();
  }, []);

  return (
    <ConfigProvider
      locale={zhCN}
      theme={{
        token: {
          colorPrimary: "#187b53",
          colorInfo: "#187b53",
          colorSuccess: "#187b53",
          borderRadius: 6,
          fontFamily:
            '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
        },
        components: {
          Card: { borderRadiusLG: 8 },
          Button: { controlHeight: 32 },
          Modal: { borderRadiusLG: 10 },
        },
      }}
    >
      <AntApp>
        <div className="flex h-screen w-screen overflow-hidden">
          <Sidebar />
          <div className="flex min-w-0 flex-1 flex-col">
            <main className="min-h-0 flex-1 overflow-auto">
              {loadError && !loaded ? (
                <div className="flex h-full items-center justify-center">
                  <Result
                    status="error"
                    title="数据加载失败"
                    subTitle={loadError}
                    extra={
                      <Button type="primary" onClick={bootstrap}>
                        重试
                      </Button>
                    }
                  />
                </div>
              ) : !loaded ? (
                <div className="flex h-full items-center justify-center">
                  <Spin size="large" tip="正在加载数据..." />
                </div>
              ) : loading && !loaded ? (
                <div className="flex h-full items-center justify-center">
                  <Spin size="large" />
                </div>
              ) : (
                <PageContent />
              )}
            </main>
            <StatusBar />
          </div>
        </div>
      </AntApp>
    </ConfigProvider>
  );
}
