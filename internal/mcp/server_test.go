package mcp

import (
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type fakeReader map[string]string

func (f fakeReader) List(store string) (string, error) {
	if raw, ok := f[store]; ok {
		return raw, nil
	}
	return "[]", nil
}

func fixtureReader() fakeReader {
	return fakeReader{
		"servers": `[
			{"id":"srv-1","name":"测试服务器","host":"10.0.0.1","port":22,"username":"deploy","authType":"password","password":"secret-pass","privateKey":"KEY-DATA","passphrase":"pp","rootPassword":"root-pass","createdAt":1,"updatedAt":2}
		]`,
		"projects": `[
			{"id":"p-1","name":"项目A","path":"/tmp/proj-a","sort":2,"createdAt":1,"updatedAt":1},
			{"id":"p-2","name":"项目B","path":"/tmp/proj-b","sort":1,"createdAt":1,"updatedAt":1},
			{"id":"p-3","name":"项目C","path":"/tmp/proj-c","createdAt":1,"updatedAt":1}
		]`,
		"tasks": `[
			{"id":"t-1","projectId":"p-1","serverId":"srv-1","name":"web","type":"frontend","artifactPath":"dist","deployDirs":["/var/www"],"buildCommand":"npm run build","backup":"local","autoCreateDir":true,"createdAt":1,"updatedAt":1}
		]`,
		"workflows": `[
			{"id":"wf-1","projectId":"p-1","name":"集群发布","concurrency":3,"failFast":true,"createdAt":1,"updatedAt":1,"stages":[{"id":"st-1","name":"部署","nodes":[{"id":"n-1","type":"deploy","name":"部署订单","enabled":true,"artifactType":"java","artifactPath":"target/order.jar","servers":[{"serverId":"srv-1","remotePath":"/opt/app/order.jar"}],"backup":"remote","restartStrategy":"rolling_strict"}]}]}
		]`,
		"hookProfiles": `[
			{"id":"hp-1","name":"默认方案","description":"d","stages":{"beforeBuild":[{"id":"h1"}],"afterUpload":[{"id":"h2"},{"id":"h3"}]}}
		]`,
		"settings": `[{"key":"app","backupDir":"D:/backups","parallelConcurrency":4,"serialFailFast":false,"notifyOnFinish":true}]`,
		"runHistory": `[
			{"runId":"r-1","taskId":"t-1","taskName":"web","projectName":"项目A","serverLabel":"测试服务器","mode":"single","status":"success","startedAt":100,"endedAt":200,"durationMs":100,"logs":[{"ts":1,"level":"info","step":"build","stream":"system","text":"done"}]},
			{"runId":"r-2","taskId":"t-1","taskName":"web","projectName":"项目A","serverLabel":"测试服务器","mode":"single","status":"failed","startedAt":300,"endedAt":400,"durationMs":100,"error":"boom","logs":[]}
		]`,
		"workflowRunHistory": `[
			{"runId":"wf-r-1","workflowId":"wf-1","workflowName":"集群发布","projectId":"p-1","projectName":"项目A","status":"success","startedAt":100,"endedAt":300,"durationMs":200,"nodes":[{"nodeId":"n-1","stageId":"st-1","stageName":"部署","nodeName":"部署订单","nodeType":"deploy","status":"success"}],"logs":[{"ts":1,"level":"info","step":"deploy","stream":"system","text":"wf done"}]}
		]`,
	}
}

func newTestServer(t *testing.T, cfg Config, data DataReader) *Server {
	t.Helper()
	path := filepath.Join(t.TempDir(), "mcp.json")
	if err := SaveConfig(path, cfg); err != nil {
		t.Fatalf("save config: %v", err)
	}
	return NewServer(path, data, nil)
}

func doMCPRequest(t *testing.T, s *Server, token, origin, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/mcp", strings.NewReader(body))
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	s.handleHTTP(rec, req)
	return rec
}

func decodeResponse(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var payload map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode response %q: %v", rec.Body.String(), err)
	}
	return payload
}

func toolCallText(t *testing.T, payload map[string]any) (string, bool) {
	t.Helper()
	result, ok := payload["result"].(map[string]any)
	if !ok {
		t.Fatalf("missing result: %v", payload)
	}
	isError, _ := result["isError"].(bool)
	content, ok := result["content"].([]any)
	if !ok || len(content) == 0 {
		t.Fatalf("missing content: %v", result)
	}
	item, ok := content[0].(map[string]any)
	if !ok {
		t.Fatalf("invalid content item: %v", content[0])
	}
	text, _ := item["text"].(string)
	return text, isError
}

func callTool(t *testing.T, s *Server, token, name string, args map[string]any) (map[string]any, bool) {
	t.Helper()
	params, _ := json.Marshal(map[string]any{"name": name, "arguments": args})
	body, _ := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      1,
		"method":  "tools/call",
		"params":  json.RawMessage(params),
	})
	rec := doMCPRequest(t, s, token, "", string(body))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	resp := decodeResponse(t, rec)
	text, isError := toolCallText(t, resp)
	var parsed map[string]any
	if err := json.Unmarshal([]byte(text), &parsed); err != nil {
		t.Fatalf("decode tool payload %q: %v", text, err)
	}
	return parsed, isError
}

func TestConfigLifecycle(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sub", "mcp.json")
	cfg, err := LoadConfig(path)
	if err != nil {
		t.Fatalf("LoadConfig missing: %v", err)
	}
	if cfg.Enabled || cfg.Port != DefaultPort || cfg.Token != "" || cfg.ReadOnly {
		t.Fatalf("unexpected default config: %+v", cfg)
	}
	cfg.Enabled = true
	cfg.Port = 40000
	cfg.Token = "abc"
	cfg.ReadOnly = true
	if err := SaveConfig(path, cfg); err != nil {
		t.Fatalf("SaveConfig: %v", err)
	}
	loaded, err := LoadConfig(path)
	if err != nil {
		t.Fatalf("LoadConfig: %v", err)
	}
	if loaded != cfg {
		t.Fatalf("roundtrip mismatch: %+v vs %+v", loaded, cfg)
	}
	token, err := GenerateToken()
	if err != nil || len(token) < 32 {
		t.Fatalf("GenerateToken: %q, %v", token, err)
	}
	if err := ValidatePort(0); err == nil {
		t.Fatal("expected port 0 invalid")
	}
	if err := ValidatePort(65536); err == nil {
		t.Fatal("expected port 65536 invalid")
	}
}

func TestProtocolAndLocalTools(t *testing.T) {
	cfg := Config{Enabled: true, Port: DefaultPort, Token: "test-token"}
	s := newTestServer(t, cfg, fixtureReader())

	// 鉴权与 Origin
	if rec := doMCPRequest(t, s, "", "", `{}`); rec.Code != http.StatusUnauthorized {
		t.Fatalf("missing token status = %d", rec.Code)
	}
	if rec := doMCPRequest(t, s, "wrong", "", `{}`); rec.Code != http.StatusUnauthorized {
		t.Fatalf("wrong token status = %d", rec.Code)
	}
	if rec := doMCPRequest(t, s, "test-token", "https://evil.example.com", `{}`); rec.Code != http.StatusForbidden {
		t.Fatalf("bad origin status = %d", rec.Code)
	}
	if rec := doMCPRequest(t, s, "test-token", "http://127.0.0.1:39217", `{}`); rec.Code != http.StatusOK {
		t.Fatalf("local origin status = %d", rec.Code)
	}

	// initialize
	rec := doMCPRequest(t, s, "test-token", "", `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}`)
	resp := decodeResponse(t, rec)
	result := resp["result"].(map[string]any)
	if result["protocolVersion"] != "2025-03-26" {
		t.Fatalf("protocolVersion = %v", result["protocolVersion"])
	}
	info := result["serverInfo"].(map[string]any)
	if info["name"] != "codedeploy" {
		t.Fatalf("serverInfo = %v", info)
	}

	// notification -> 202
	rec = doMCPRequest(t, s, "test-token", "", `{"jsonrpc":"2.0","method":"notifications/initialized"}`)
	if rec.Code != http.StatusAccepted || rec.Body.Len() != 0 {
		t.Fatalf("notification status=%d body=%q", rec.Code, rec.Body.String())
	}

	// ping
	rec = doMCPRequest(t, s, "test-token", "", `{"jsonrpc":"2.0","id":2,"method":"ping"}`)
	if decodeResponse(t, rec)["result"] == nil {
		t.Fatal("ping result missing")
	}

	// tools/list
	rec = doMCPRequest(t, s, "test-token", "", `{"jsonrpc":"2.0","id":3,"method":"tools/list"}`)
	resp = decodeResponse(t, rec)
	tools := resp["result"].(map[string]any)["tools"].([]any)
	if len(tools) < 30 {
		t.Fatalf("expected >= 30 tools, got %d", len(tools))
	}

	// list_servers 脱敏
	payload, isError := callTool(t, s, "test-token", "list_servers", nil)
	if isError {
		t.Fatalf("list_servers error: %v", payload)
	}
	servers := payload["data"].([]any)
	server := servers[0].(map[string]any)
	for _, secretKey := range []string{"password", "privateKey", "passphrase", "rootPassword"} {
		if _, exists := server[secretKey]; exists {
			t.Fatalf("list_servers leaked %s: %v", secretKey, server)
		}
	}
	if server["hasPassword"] != true || server["hasPrivateKey"] != true || server["hasRootPassword"] != true {
		t.Fatalf("credential flags mismatch: %v", server)
	}

	// 排序：sort 升序，未设置排后，其余按名称
	payload, _ = callTool(t, s, "test-token", "list_projects", nil)
	projects := payload["data"].([]any)
	order := make([]string, 0, len(projects))
	for _, item := range projects {
		order = append(order, item.(map[string]any)["id"].(string))
	}
	if strings.Join(order, ",") != "p-2,p-1,p-3" {
		t.Fatalf("project order = %v", order)
	}

	// list_tasks 过滤与关联名称
	payload, _ = callTool(t, s, "test-token", "list_tasks", map[string]any{"projectId": "p-1"})
	tasks := payload["data"].([]any)
	if len(tasks) != 1 || tasks[0].(map[string]any)["projectName"] != "项目A" || tasks[0].(map[string]any)["serverName"] != "测试服务器" {
		t.Fatalf("list_tasks = %v", payload)
	}
	payload, _ = callTool(t, s, "test-token", "list_tasks", map[string]any{"projectId": "p-2"})
	if len(payload["data"].([]any)) != 0 {
		t.Fatalf("list_tasks filter failed: %v", payload)
	}

	// get_task 校验与不存在
	payload, isError = callTool(t, s, "test-token", "get_task", map[string]any{})
	if !isError || payload["error"].(map[string]any)["code"] != "VALIDATION_ERROR" {
		t.Fatalf("get_task validation: %v", payload)
	}
	payload, isError = callTool(t, s, "test-token", "get_task", map[string]any{"id": "missing"})
	if !isError || payload["error"].(map[string]any)["code"] != "NOT_FOUND" {
		t.Fatalf("get_task missing: %v", payload)
	}

	// get_workflow 关联服务器名
	payload, isError = callTool(t, s, "test-token", "get_workflow", map[string]any{"id": "wf-1"})
	if isError {
		t.Fatalf("get_workflow error: %v", payload)
	}
	wf := payload["data"].(map[string]any)
	nodes := wf["stages"].([]any)[0].(map[string]any)["nodes"].([]any)
	target := nodes[0].(map[string]any)["servers"].([]any)[0].(map[string]any)
	if target["serverName"] != "测试服务器" {
		t.Fatalf("workflow target serverName = %v", target)
	}

	// list_hook_profiles / get_settings
	payload, _ = callTool(t, s, "test-token", "list_hook_profiles", nil)
	profile := payload["data"].([]any)[0].(map[string]any)
	if profile["hookCount"].(float64) != 3 {
		t.Fatalf("hook profile = %v", profile)
	}
	payload, _ = callTool(t, s, "test-token", "get_settings", nil)
	settings := payload["data"].(map[string]any)
	if settings["parallelConcurrency"].(float64) != 4 || settings["serialFailFast"] != false {
		t.Fatalf("settings = %v", settings)
	}

	// list_runs 倒序、截断日志、过滤
	payload, _ = callTool(t, s, "test-token", "list_runs", map[string]any{"projectId": "p-1"})
	runs := payload["data"].([]any)
	if len(runs) != 2 {
		t.Fatalf("list_runs len = %d", len(runs))
	}
	firstRun := runs[0].(map[string]any)
	if firstRun["runId"] != "r-2" {
		t.Fatalf("list_runs order = %v", runs)
	}
	if _, hasLogs := firstRun["logs"]; hasLogs {
		t.Fatalf("list_runs should omit logs: %v", firstRun)
	}
	payload, _ = callTool(t, s, "test-token", "list_workflow_runs", map[string]any{"workflowId": "wf-1"})
	wfRuns := payload["data"].([]any)
	if len(wfRuns) != 1 {
		t.Fatalf("list_workflow_runs = %v", payload)
	}
	if _, hasLogs := wfRuns[0].(map[string]any)["logs"]; hasLogs {
		t.Fatalf("list_workflow_runs should omit logs")
	}

	// 未知工具 -> JSON-RPC error
	rec = doMCPRequest(t, s, "test-token", "", `{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"nope"}}`)
	resp = decodeResponse(t, rec)
	rpcErr := resp["error"].(map[string]any)
	if rpcErr["code"].(float64) != rpcInvalidParams {
		t.Fatalf("unknown tool error = %v", rpcErr)
	}

	// 畸形 JSON -> parse error
	rec = doMCPRequest(t, s, "test-token", "", `{`)
	resp = decodeResponse(t, rec)
	if resp["error"].(map[string]any)["code"].(float64) != rpcParseError {
		t.Fatalf("parse error = %v", resp)
	}
}

func TestReadOnlyMode(t *testing.T) {
	cfg := Config{Enabled: true, Port: DefaultPort, Token: "tok", ReadOnly: true}
	s := newTestServer(t, cfg, fixtureReader())

	payload, isError := callTool(t, s, "tok", "create_project", map[string]any{"name": "x", "path": "/tmp"})
	if !isError || payload["error"].(map[string]any)["code"] != "FORBIDDEN" {
		t.Fatalf("readonly create_project = %v", payload)
	}
	payload, isError = callTool(t, s, "tok", "delete_server", map[string]any{"id": "srv-1", "confirm": true})
	if !isError || payload["error"].(map[string]any)["code"] != "FORBIDDEN" {
		t.Fatalf("readonly delete_server = %v", payload)
	}
	payload, isError = callTool(t, s, "tok", "deploy_task", map[string]any{"taskId": "t-1"})
	if !isError || payload["error"].(map[string]any)["code"] != "FORBIDDEN" {
		t.Fatalf("readonly deploy_task = %v", payload)
	}
	if _, isError = callTool(t, s, "tok", "list_projects", nil); isError {
		t.Fatal("readonly list_projects should succeed")
	}
}

func TestBridgeDispatch(t *testing.T) {
	events := make(chan map[string]any, 1)
	path := filepath.Join(t.TempDir(), "mcp.json")
	cfg := Config{Enabled: true, Port: DefaultPort, Token: "tok"}
	if err := SaveConfig(path, cfg); err != nil {
		t.Fatal(err)
	}
	s := NewServer(path, fixtureReader(), func(name string, data any) {
		if name == "mcp:call" {
			events <- data.(map[string]any)
		}
	})

	// 前端未就绪
	if _, toolErr := s.Bridge().Dispatch("list_tasks", nil, time.Second); toolErr == nil || toolErr.Code != "APP_NOT_READY" {
		t.Fatalf("expected APP_NOT_READY, got %v", toolErr)
	}

	s.SetFrontendReady()
	done := make(chan struct {
		data any
		err  *ToolError
	}, 1)
	go func() {
		data, toolErr := s.Bridge().Dispatch("create_project", map[string]any{"name": "p"}, 2*time.Second)
		done <- struct {
			data any
			err  *ToolError
		}{data, toolErr}
	}()
	select {
	case ev := <-events:
		if ev["tool"] != "create_project" {
			t.Fatalf("unexpected event: %v", ev)
		}
		requestID := ev["requestId"].(string)
		reply := map[string]any{
			"requestId": requestID,
			"ok":        true,
			"result":    map[string]any{"id": "p-new"},
		}
		raw, _ := json.Marshal(reply)
		if err := s.Respond(string(raw)); err != nil {
			t.Fatalf("Respond: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("no mcp:call event emitted")
	}
	res := <-done
	if res.err != nil {
		t.Fatalf("dispatch error: %v", res.err)
	}
	raw, _ := res.data.(json.RawMessage)
	var parsed map[string]any
	if err := json.Unmarshal(raw, &parsed); err != nil || parsed["id"] != "p-new" {
		t.Fatalf("unexpected result: %s (%v)", raw, err)
	}
}

func TestBridgeDispatchTimeout(t *testing.T) {
	path := filepath.Join(t.TempDir(), "mcp.json")
	if err := SaveConfig(path, Config{Enabled: true, Port: DefaultPort, Token: "tok"}); err != nil {
		t.Fatal(err)
	}
	s := NewServer(path, fixtureReader(), func(string, any) {})
	s.SetFrontendReady()
	_, toolErr := s.Bridge().Dispatch("get_deploy_status", map[string]any{"runId": "x"}, 20*time.Millisecond)
	if toolErr == nil || toolErr.Code != "TIMEOUT" {
		t.Fatalf("expected TIMEOUT, got %v", toolErr)
	}
}

func TestServerStartStop(t *testing.T) {
	// 找一个空闲端口
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	_ = ln.Close()

	path := filepath.Join(t.TempDir(), "mcp.json")
	if err := SaveConfig(path, Config{Enabled: false, Port: port}); err != nil {
		t.Fatal(err)
	}
	s := NewServer(path, fixtureReader(), nil)
	status, err := s.SetEnabled(true)
	if err != nil {
		t.Fatalf("SetEnabled: %v", err)
	}
	if !status.Running || status.Token == "" || status.URL != "http://127.0.0.1:"+itoa(port)+"/mcp" {
		t.Fatalf("unexpected status after enable: %+v", status)
	}
	// 端口占用时修改端口应失败且保留原配置
	occupied, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer occupied.Close()
	occupiedPort := occupied.Addr().(*net.TCPAddr).Port
	if _, err := s.UpdateConfig(Config{Enabled: true, Port: occupiedPort, Token: status.Token}); err == nil {
		t.Fatal("expected UpdateConfig port conflict error")
	}
	if cur := s.Status(); !cur.Running || cur.Port != port {
		t.Fatalf("config should rollback after port conflict: %+v", cur)
	}
	status, err = s.SetEnabled(false)
	if err != nil || status.Running {
		t.Fatalf("SetEnabled(false) = %+v, %v", status, err)
	}
	s.Stop()
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	digits := ""
	for n > 0 {
		digits = string(rune('0'+n%10)) + digits
		n /= 10
	}
	return digits
}
