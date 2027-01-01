package app

import "codedeploy/internal/mcp"

// McpService 暴露内嵌 MCP 服务的配置、状态与桥接响应能力。
type McpService struct {
	Server *mcp.Server
}

func NewMcpService(server *mcp.Server) *McpService {
	return &McpService{Server: server}
}

// GetStatus 返回 MCP 服务当前配置与运行状态。
func (s *McpService) GetStatus() (mcp.Status, error) {
	return s.Server.Status(), nil
}

// SetEnabled 启用或停用 MCP 服务。
func (s *McpService) SetEnabled(enabled bool) (mcp.Status, error) {
	return s.Server.SetEnabled(enabled)
}

// UpdateConfig 更新端口、只读模式与启用状态。
func (s *McpService) UpdateConfig(cfg mcp.Config) (mcp.Status, error) {
	return s.Server.UpdateConfig(cfg)
}

// RegenerateToken 重新生成访问令牌。
func (s *McpService) RegenerateToken() (mcp.Status, error) {
	return s.Server.RegenerateToken()
}

// Respond 接收前端回传的工具执行结果。
func (s *McpService) Respond(payloadJSON string) error {
	return s.Server.Respond(payloadJSON)
}

// SetFrontendReady 标记前端数据加载完成，可接收工具调用。
func (s *McpService) SetFrontendReady() error {
	s.Server.SetFrontendReady()
	return nil
}
