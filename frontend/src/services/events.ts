import { Events } from "@wailsio/runtime";
import { useRuntimeStore } from "../stores/runtimeStore";
import type { DeployEventLog, DeployEventProgress, DeployEventStatus } from "../types";

let registered = false;

/**
 * 应用启动时注册一次部署事件订阅，按 runId 分发到对应 RunState。
 */
export function registerDeployEvents(): void {
  if (registered) return;
  registered = true;

  Events.On("deploy:log", (event) => {
    useRuntimeStore.getState().handleLog(event.data as DeployEventLog);
  });
  Events.On("deploy:status", (event) => {
    useRuntimeStore.getState().handleStatus(event.data as DeployEventStatus);
  });
  Events.On("deploy:progress", (event) => {
    useRuntimeStore.getState().handleProgress(event.data as DeployEventProgress);
  });
}
