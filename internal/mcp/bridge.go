package mcp

import (
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"sync/atomic"
	"time"
)

type bridgeReply struct {
	RequestID string          `json:"requestId"`
	OK        bool            `json:"ok"`
	Result    json.RawMessage `json:"result,omitempty"`
	Error     *ToolError      `json:"error,omitempty"`
}

type bridgeResponse struct {
	OK     bool
	Result json.RawMessage
	Error  *ToolError
}

// Bridge 维护 Go ↔ 前端的 mcp:call 请求/响应桥接。
type Bridge struct {
	mu      sync.Mutex
	ready   bool
	pending map[string]chan bridgeResponse
	emit    func(name string, data any)
	seq     atomic.Int64
}

// NewBridge 创建桥接器，emit 通常为 wailsApp.Event.Emit。
func NewBridge(emit func(name string, data any)) *Bridge {
	return &Bridge{
		pending: make(map[string]chan bridgeResponse),
		emit:    emit,
	}
}

func (b *Bridge) SetReady(ready bool) {
	b.mu.Lock()
	b.ready = ready
	b.mu.Unlock()
}

func (b *Bridge) Ready() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.ready
}

// Dispatch 将工具调用转发给前端并等待响应。
func (b *Bridge) Dispatch(tool string, args map[string]any, timeout time.Duration) (any, *ToolError) {
	if !b.Ready() {
		return nil, newToolError("APP_NOT_READY", "CodeDeploy 界面尚未加载完成，请稍后重试")
	}
	if timeout <= 0 {
		timeout = 15 * time.Second
	}
	if args == nil {
		args = map[string]any{}
	}
	requestID := fmt.Sprintf("mcp-%d-%d", time.Now().UnixMilli(), b.seq.Add(1))
	ch := make(chan bridgeResponse, 1)
	b.mu.Lock()
	b.pending[requestID] = ch
	b.mu.Unlock()
	defer func() {
		b.mu.Lock()
		delete(b.pending, requestID)
		b.mu.Unlock()
	}()

	if b.emit == nil {
		return nil, newToolError("INTERNAL", "事件通道不可用")
	}
	b.emit("mcp:call", map[string]any{
		"requestId": requestID,
		"tool":      tool,
		"arguments": args,
		"timeoutMs": timeout.Milliseconds(),
	})

	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case resp := <-ch:
		if !resp.OK {
			if resp.Error != nil {
				return nil, resp.Error
			}
			return nil, newToolError("INTERNAL", "工具执行失败")
		}
		if len(resp.Result) == 0 {
			return nil, nil
		}
		return json.RawMessage(resp.Result), nil
	case <-timer.C:
		return nil, newToolError("TIMEOUT", "等待 CodeDeploy 响应超时")
	}
}

// HandleResponse 处理前端 McpService.Respond 回传的 JSON 载荷。
func (b *Bridge) HandleResponse(payloadJSON string) error {
	var reply bridgeReply
	if err := json.Unmarshal([]byte(payloadJSON), &reply); err != nil {
		return fmt.Errorf("解析 MCP 响应失败：%w", err)
	}
	if reply.RequestID == "" {
		return errors.New("缺少 requestId")
	}
	b.mu.Lock()
	ch, ok := b.pending[reply.RequestID]
	b.mu.Unlock()
	if !ok {
		// 未知 requestId（已超时或重复响应）直接忽略。
		return nil
	}
	select {
	case ch <- bridgeResponse{OK: reply.OK, Result: reply.Result, Error: reply.Error}:
	default:
	}
	return nil
}
