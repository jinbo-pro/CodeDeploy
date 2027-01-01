import { Events } from "@wailsio/runtime";
import { useRuntimeStore } from "../stores/runtimeStore";
import type {
  DeployEventLog,
  DeployEventProgress,
  DeployEventStatus,
  WorkflowEventLog,
  WorkflowEventNode,
  WorkflowEventProgress,
  WorkflowEventStatus,
} from "../types";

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
  Events.On("workflow:log", (event) => {
    useRuntimeStore.getState().handleWorkflowLog(event.data as WorkflowEventLog);
  });
  Events.On("workflow:node", (event) => {
    useRuntimeStore.getState().handleWorkflowNode(event.data as WorkflowEventNode);
  });
  Events.On("workflow:status", (event) => {
    useRuntimeStore.getState().handleWorkflowStatus(event.data as WorkflowEventStatus);
  });
  Events.On("workflow:progress", (event) => {
    useRuntimeStore.getState().handleWorkflowProgress(event.data as WorkflowEventProgress);
  });
}
