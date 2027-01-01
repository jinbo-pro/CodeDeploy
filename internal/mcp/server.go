package mcp

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

// Status 是 MCP 服务的运行状态（含配置），供设置页展示。
type Status struct {
	Enabled   bool   `json:"enabled"`
	Running   bool   `json:"running"`
	Port      int    `json:"port"`
	Token     string `json:"token"`
	ReadOnly  bool   `json:"readOnly"`
	LastError string `json:"lastError"`
	URL       string `json:"url"`
}

// Server 是内嵌在桌面应用中的 MCP 服务。
type Server struct {
	mu         sync.Mutex
	cfgPath    string
	data       DataReader
	bridge     *Bridge
	cfg        Config
	httpServer *http.Server
	listener   net.Listener
	running    bool
	lastError  string
	tools      []toolSpec
	toolMap    map[string]toolSpec
}

// NewServer 加载配置并创建 MCP 服务（尚不启动监听，需调用 ApplyStartup）。
func NewServer(cfgPath string, data DataReader, emit func(name string, data any)) *Server {
	s := &Server{
		cfgPath: cfgPath,
		data:    data,
		bridge:  NewBridge(emit),
		tools:   buildToolSpecs(),
	}
	s.toolMap = make(map[string]toolSpec, len(s.tools))
	for _, tool := range s.tools {
		s.toolMap[tool.Name] = tool
	}
	cfg, err := LoadConfig(cfgPath)
	s.cfg = cfg
	if err != nil {
		s.lastError = err.Error()
	}
	return s
}

// Bridge 返回桥接器。
func (s *Server) Bridge() *Bridge {
	return s.bridge
}

// Respond 处理前端回传的工具响应。
func (s *Server) Respond(payloadJSON string) error {
	return s.bridge.HandleResponse(payloadJSON)
}

// SetFrontendReady 标记前端已加载完成。
func (s *Server) SetFrontendReady() {
	s.bridge.SetReady(true)
}

func (s *Server) statusLocked() Status {
	return Status{
		Enabled:   s.cfg.Enabled,
		Running:   s.running,
		Port:      s.cfg.Port,
		Token:     s.cfg.Token,
		ReadOnly:  s.cfg.ReadOnly,
		LastError: s.lastError,
		URL:       fmt.Sprintf("http://127.0.0.1:%d/mcp", s.cfg.Port),
	}
}

// Status 返回当前状态。
func (s *Server) Status() Status {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.statusLocked()
}

func (s *Server) configSnapshot() Config {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.cfg
}

// ApplyStartup 按配置文件决定是否启动监听（应用启动时调用）。
func (s *Server) ApplyStartup() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.cfg.Enabled {
		return nil
	}
	if s.cfg.Token == "" {
		token, err := GenerateToken()
		if err != nil {
			s.lastError = err.Error()
			return err
		}
		s.cfg.Token = token
		if err := SaveConfig(s.cfgPath, s.cfg); err != nil {
			s.lastError = err.Error()
			return err
		}
	}
	if s.running {
		return nil
	}
	return s.startLocked(s.cfg)
}

// SetEnabled 启用或停用 MCP 服务。
func (s *Server) SetEnabled(enabled bool) (Status, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	newCfg := s.cfg
	newCfg.Enabled = enabled
	if enabled {
		if newCfg.Token == "" {
			token, err := GenerateToken()
			if err != nil {
				return s.statusLocked(), err
			}
			newCfg.Token = token
		}
		s.cfg = newCfg
		if err := SaveConfig(s.cfgPath, s.cfg); err != nil {
			return s.statusLocked(), err
		}
		if !s.running {
			if err := s.startLocked(s.cfg); err != nil {
				return s.statusLocked(), err
			}
		}
		return s.statusLocked(), nil
	}
	s.stopLocked()
	s.lastError = ""
	s.cfg = newCfg
	if err := SaveConfig(s.cfgPath, s.cfg); err != nil {
		return s.statusLocked(), err
	}
	return s.statusLocked(), nil
}

// UpdateConfig 更新端口、只读模式与启用状态；修改运行中的端口时先试监听新端口，失败则回滚。
func (s *Server) UpdateConfig(cfg Config) (Status, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := ValidatePort(cfg.Port); err != nil {
		return s.statusLocked(), err
	}
	newCfg := cfg.Normalized()
	if newCfg.Token == "" {
		newCfg.Token = s.cfg.Token
	}
	if newCfg.Enabled && newCfg.Token == "" {
		token, err := GenerateToken()
		if err != nil {
			return s.statusLocked(), err
		}
		newCfg.Token = token
	}

	// 运行中且端口变化：先尝试监听新端口，成功后再替换并持久化。
	if newCfg.Enabled && s.running && newCfg.Port != s.cfg.Port {
		addr := fmt.Sprintf("127.0.0.1:%d", newCfg.Port)
		ln, err := net.Listen("tcp", addr)
		if err != nil {
			s.lastError = fmt.Sprintf("启动 MCP 服务失败：%v", err)
			return s.statusLocked(), err
		}
		s.stopLocked()
		s.cfg = newCfg
		if err := s.startWithListenerLocked(s.cfg, ln); err != nil {
			return s.statusLocked(), err
		}
		if err := SaveConfig(s.cfgPath, s.cfg); err != nil {
			return s.statusLocked(), err
		}
		return s.statusLocked(), nil
	}

	if newCfg.Enabled && !s.running {
		s.cfg = newCfg
		if err := SaveConfig(s.cfgPath, s.cfg); err != nil {
			return s.statusLocked(), err
		}
		if err := s.startLocked(s.cfg); err != nil {
			return s.statusLocked(), err
		}
		return s.statusLocked(), nil
	}

	if !newCfg.Enabled && s.running {
		s.stopLocked()
		s.lastError = ""
	}
	s.cfg = newCfg
	if newCfg.Enabled {
		s.lastError = ""
	}
	if err := SaveConfig(s.cfgPath, s.cfg); err != nil {
		return s.statusLocked(), err
	}
	return s.statusLocked(), nil
}

// RegenerateToken 重新生成访问令牌，旧令牌立即失效。
func (s *Server) RegenerateToken() (Status, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	token, err := GenerateToken()
	if err != nil {
		return s.statusLocked(), err
	}
	newCfg := s.cfg
	newCfg.Token = token
	s.cfg = newCfg
	if err := SaveConfig(s.cfgPath, s.cfg); err != nil {
		return s.statusLocked(), err
	}
	return s.statusLocked(), nil
}

// Stop 停止监听（应用退出时调用）。
func (s *Server) Stop() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.stopLocked()
}

func (s *Server) startLocked(cfg Config) error {
	addr := fmt.Sprintf("127.0.0.1:%d", cfg.Port)
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		s.lastError = fmt.Sprintf("启动 MCP 服务失败：%v", err)
		return err
	}
	return s.startWithListenerLocked(cfg, ln)
}

func (s *Server) startWithListenerLocked(_ Config, ln net.Listener) error {
	srv := &http.Server{
		Handler:           http.HandlerFunc(s.handleHTTP),
		ReadHeaderTimeout: 10 * time.Second,
	}
	s.listener = ln
	s.httpServer = srv
	s.running = true
	s.lastError = ""
	go func() {
		err := srv.Serve(ln)
		if err != nil && !errors.Is(err, http.ErrServerClosed) && !errors.Is(err, net.ErrClosed) {
			s.mu.Lock()
			if s.httpServer == srv {
				s.running = false
				s.lastError = fmt.Sprintf("MCP 服务异常退出：%v", err)
			}
			s.mu.Unlock()
		}
	}()
	return nil
}

func (s *Server) stopLocked() {
	if s.httpServer != nil {
		_ = s.httpServer.Close()
		s.httpServer = nil
	}
	if s.listener != nil {
		_ = s.listener.Close()
		s.listener = nil
	}
	s.running = false
}

func isAllowedOrigin(origin string) bool {
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return false
	}
	host := strings.ToLower(u.Hostname())
	return host == "127.0.0.1" || host == "localhost" || host == "::1"
}

func validBearer(header, token string) bool {
	expected := "Bearer " + token
	return len(header) == len(expected) && subtle.ConstantTimeCompare([]byte(header), []byte(expected)) == 1
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func rpcErrorResponse(id json.RawMessage, code int, message string) rpcResponse {
	if len(id) == 0 {
		id = json.RawMessage("null")
	}
	return rpcResponse{
		JSONRPC: "2.0",
		ID:      id,
		Error:   &rpcError{Code: code, Message: message},
	}
}

func (s *Server) handleHTTP(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/mcp" {
		http.NotFound(w, r)
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if origin := r.Header.Get("Origin"); origin != "" && !isAllowedOrigin(origin) {
		http.Error(w, "forbidden origin", http.StatusForbidden)
		return
	}
	cfg := s.configSnapshot()
	if cfg.Token == "" || !validBearer(r.Header.Get("Authorization"), cfg.Token) {
		w.Header().Set("WWW-Authenticate", `Bearer realm="CodeDeploy MCP"`)
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	const maxBody = 1 << 20
	if r.ContentLength > maxBody {
		http.Error(w, "request entity too large", http.StatusRequestEntityTooLarge)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxBody)
	body, err := io.ReadAll(r.Body)
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			http.Error(w, "request entity too large", http.StatusRequestEntityTooLarge)
			return
		}
		http.Error(w, "failed to read request body", http.StatusBadRequest)
		return
	}

	var req rpcRequest
	if err := json.Unmarshal(body, &req); err != nil {
		writeJSON(w, http.StatusOK, rpcErrorResponse(nil, rpcParseError, "Parse error"))
		return
	}
	if req.Method == "" {
		writeJSON(w, http.StatusOK, rpcErrorResponse(req.ID, rpcInvalidRequest, "Invalid Request"))
		return
	}
	// 通知（无 id 或 notifications/*）无需响应体。
	if len(req.ID) == 0 || strings.TrimSpace(string(req.ID)) == "null" || strings.HasPrefix(req.Method, "notifications/") {
		w.WriteHeader(http.StatusAccepted)
		return
	}
	writeJSON(w, http.StatusOK, s.handleRPC(req))
}

func (s *Server) handleRPC(req rpcRequest) rpcResponse {
	resp := rpcResponse{JSONRPC: "2.0", ID: req.ID}
	switch req.Method {
	case "initialize":
		resp.Result = s.handleInitialize(req.Params)
	case "ping":
		resp.Result = map[string]any{}
	case "tools/list":
		resp.Result = map[string]any{"tools": toolDescriptors(s.tools)}
	case "tools/call":
		result, rpcErr := s.handleToolsCall(req.Params)
		if rpcErr != nil {
			resp.Error = rpcErr
		} else {
			resp.Result = result
		}
	default:
		resp.Error = &rpcError{Code: rpcMethodNotFound, Message: "Method not found: " + req.Method}
	}
	return resp
}

func (s *Server) handleInitialize(raw json.RawMessage) initializeResult {
	version := ProtocolVersion
	if len(raw) > 0 {
		var params struct {
			ProtocolVersion string `json:"protocolVersion"`
		}
		if err := json.Unmarshal(raw, &params); err == nil {
			switch params.ProtocolVersion {
			case "2024-11-05", "2025-03-26":
				version = params.ProtocolVersion
			}
		}
	}
	return initializeResult{
		ProtocolVersion: version,
		Capabilities: map[string]any{
			"tools": map[string]any{"listChanged": false},
		},
		ServerInfo:   serverInfo{Name: "codedeploy", Version: "1.0.0"},
		Instructions: "CodeDeploy MCP 服务：可查询与维护项目、服务器、部署任务与工作流，并触发部署或工作流运行。",
	}
}

func bridgeTimeout(tool string, args map[string]any) time.Duration {
	base := 15 * time.Second
	if tool == "deploy_task" || tool == "run_workflow" {
		wait := mapBool(args, "wait", true)
		if !wait {
			return base
		}
		seconds := 60
		if v, ok := mapFloat(args, "timeoutSeconds"); ok {
			seconds = int(v)
		}
		if seconds < 1 {
			seconds = 1
		}
		if seconds > 300 {
			seconds = 300
		}
		return time.Duration(seconds+15) * time.Second
	}
	return base
}

func (s *Server) handleToolsCall(raw json.RawMessage) (any, *rpcError) {
	var params toolsCallParams
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &params); err != nil {
			return nil, &rpcError{Code: rpcInvalidParams, Message: "参数格式不正确"}
		}
	}
	spec, ok := s.toolMap[params.Name]
	if !ok {
		return nil, &rpcError{Code: rpcInvalidParams, Message: "未知工具：" + params.Name}
	}
	args := params.Arguments
	if args == nil {
		args = map[string]any{}
	}
	if spec.Mutating && s.configSnapshot().ReadOnly {
		return errorToolResult(newToolError("FORBIDDEN", "只读模式已开启，禁止调用写操作或执行类工具")), nil
	}
	var data any
	var toolErr *ToolError
	if spec.Location == locationLocal {
		data, toolErr = s.execLocal(spec.Name, args)
	} else {
		data, toolErr = s.bridge.Dispatch(spec.Name, args, bridgeTimeout(spec.Name, args))
	}
	if toolErr != nil {
		return errorToolResult(toolErr), nil
	}
	return successToolResult(data), nil
}
