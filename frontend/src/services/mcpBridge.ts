import { Events } from "@wailsio/runtime";
import * as bridge from "./bridge";
import { handleMcpTool, McpToolError } from "./mcpTools";

interface McpCallEvent {
  requestId?: string;
  tool?: string;
  arguments?: Record<string, unknown>;
  timeoutMs?: number;
}

let registered = false;

async function dispatchCall(requestId: string, tool: string, args: Record<string, unknown>): Promise<void> {
  try {
    const result = await handleMcpTool(tool, args);
    await bridge.mcpRespond(JSON.stringify({ requestId, ok: true, result: result ?? null }));
  } catch (error) {
    const toolError =
      error instanceof McpToolError
        ? {
            code: error.code,
            message: error.message,
            ...(error.details !== undefined ? { details: error.details } : {}),
          }
        : { code: "INTERNAL", message: bridge.errorMessage(error) };
    try {
      await bridge.mcpRespond(JSON.stringify({ requestId, ok: false, error: toolError }));
    } catch {
      // 回传失败（如应用正在退出）时忽略，Go 侧会超时结束等待。
    }
  }
}

/**
 * 订阅 Go 侧 mcp:call 事件，将桥接类工具调用分发到 mcpTools 执行。
 */
export function registerMcpBridge(): void {
  if (registered) return;
  registered = true;
  Events.On("mcp:call", (event) => {
    const payload = event.data as McpCallEvent;
    if (!payload?.requestId || !payload.tool) return;
    void dispatchCall(payload.requestId, payload.tool, payload.arguments || {});
  });
}

/**
 * 数据加载完成后调用：登记桥接并通知 Go 侧前端已就绪。
 */
export async function markMcpFrontendReady(): Promise<void> {
  registerMcpBridge();
  try {
    await bridge.mcpSetFrontendReady();
  } catch {
    // MCP 未启用或服务尚未初始化时忽略。
  }
}
