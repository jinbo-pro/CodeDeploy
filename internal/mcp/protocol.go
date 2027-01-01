package mcp

import (
	"encoding/json"
)

// ProtocolVersion 是服务端默认协商的 MCP 协议版本。
const ProtocolVersion = "2025-03-26"

// JSON-RPC 错误码。
const (
	rpcParseError     = -32700
	rpcInvalidRequest = -32600
	rpcMethodNotFound = -32601
	rpcInvalidParams  = -32602
	rpcInternalError  = -32603
)

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    any    `json:"data,omitempty"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

// ToolError 是工具业务错误，通过 tools/call 的 isError 结果返回。
type ToolError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	Details any    `json:"details,omitempty"`
}

func (e *ToolError) Error() string {
	if e == nil {
		return ""
	}
	return e.Message
}

func newToolError(code, message string) *ToolError {
	return &ToolError{Code: code, Message: message}
}

func newToolErrorWithDetails(code, message string, details any) *ToolError {
	return &ToolError{Code: code, Message: message, Details: details}
}

type textContent struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

type toolCallResult struct {
	Content           []textContent `json:"content"`
	StructuredContent any           `json:"structuredContent,omitempty"`
	IsError           bool          `json:"isError,omitempty"`
}

func successToolResult(data any) toolCallResult {
	payload := map[string]any{"ok": true}
	if data != nil {
		payload["data"] = data
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return errorToolResult(newToolError("INTERNAL", "序列化工具结果失败"))
	}
	return toolCallResult{
		Content:           []textContent{{Type: "text", Text: string(raw)}},
		StructuredContent: payload,
	}
}

func errorToolResult(toolErr *ToolError) toolCallResult {
	if toolErr == nil {
		toolErr = newToolError("INTERNAL", "未知错误")
	}
	payload := map[string]any{"ok": false, "error": toolErr}
	raw, err := json.Marshal(payload)
	if err != nil {
		raw = []byte(`{"ok":false,"error":{"code":"INTERNAL","message":"序列化错误失败"}}`)
	}
	return toolCallResult{
		Content: []textContent{{Type: "text", Text: string(raw)}},
		IsError: true,
	}
}

type serverInfo struct {
	Name    string `json:"name"`
	Version string `json:"version"`
}

type initializeResult struct {
	ProtocolVersion string         `json:"protocolVersion"`
	Capabilities    map[string]any `json:"capabilities"`
	ServerInfo      serverInfo     `json:"serverInfo"`
	Instructions    string         `json:"instructions,omitempty"`
}

type toolsCallParams struct {
	Name      string         `json:"name"`
	Arguments map[string]any `json:"arguments"`
}

type toolAnnotations struct {
	ReadOnlyHint    bool `json:"readOnlyHint"`
	DestructiveHint bool `json:"destructiveHint"`
	IdempotentHint  bool `json:"idempotentHint"`
	OpenWorldHint   bool `json:"openWorldHint"`
}

type toolDescriptor struct {
	Name        string          `json:"name"`
	Title       string          `json:"title,omitempty"`
	Description string          `json:"description"`
	InputSchema map[string]any  `json:"inputSchema"`
	Annotations toolAnnotations `json:"annotations"`
}
