package mcp

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"

	"codedeploy/internal/deploy"
)

// DataReader 是本地只读工具依赖的数据读取接口，由 *app.DataService 实现。
type DataReader interface {
	List(store string) (string, error)
}

func (s *Server) listRecords(store string) ([]map[string]any, error) {
	if s.data == nil {
		return nil, fmt.Errorf("数据服务不可用")
	}
	raw, err := s.data.List(store)
	if err != nil {
		return nil, err
	}
	raw = strings.TrimSpace(raw)
	if raw == "" || raw == "null" {
		return []map[string]any{}, nil
	}
	var items []map[string]any
	if err := json.Unmarshal([]byte(raw), &items); err != nil {
		return nil, fmt.Errorf("解析 %s 数据失败：%w", store, err)
	}
	if items == nil {
		items = []map[string]any{}
	}
	return items, nil
}

func mapString(m map[string]any, key string) string {
	if m == nil {
		return ""
	}
	if v, ok := m[key].(string); ok {
		return v
	}
	return ""
}

func mapTrimmedString(m map[string]any, key string) string {
	return strings.TrimSpace(mapString(m, key))
}

func mapFloat(m map[string]any, key string) (float64, bool) {
	if m == nil {
		return 0, false
	}
	switch v := m[key].(type) {
	case float64:
		return v, true
	case float32:
		return float64(v), true
	case int:
		return float64(v), true
	case int64:
		return float64(v), true
	case json.Number:
		f, err := v.Float64()
		return f, err == nil
	}
	return 0, false
}

func mapInt64(m map[string]any, key string) int64 {
	if f, ok := mapFloat(m, key); ok {
		return int64(f)
	}
	return 0
}

func mapBool(m map[string]any, key string, fallback bool) bool {
	if m == nil {
		return fallback
	}
	if v, ok := m[key].(bool); ok {
		return v
	}
	return fallback
}

// sortRecordsByName 按 sort 升序（未设置 sort 的排在后），其余按名称排序。
func sortRecordsByName(items []map[string]any) {
	sort.SliceStable(items, func(i, j int) bool {
		ai, aok := mapFloat(items[i], "sort")
		bj, bok := mapFloat(items[j], "sort")
		if aok && bok && ai != bj {
			return ai < bj
		}
		if aok != bok {
			return aok
		}
		return mapString(items[i], "name") < mapString(items[j], "name")
	})
}

func sortRecordsByStartedAtDesc(items []map[string]any) {
	sort.SliceStable(items, func(i, j int) bool {
		return mapInt64(items[i], "startedAt") > mapInt64(items[j], "startedAt")
	})
}

func publicServer(rec map[string]any) map[string]any {
	port := 22
	if p, ok := mapFloat(rec, "port"); ok && p > 0 {
		port = int(p)
	}
	return map[string]any{
		"id":              mapString(rec, "id"),
		"name":            mapString(rec, "name"),
		"host":            mapString(rec, "host"),
		"port":            port,
		"username":        mapString(rec, "username"),
		"authType":        mapString(rec, "authType"),
		"hasPassword":     mapTrimmedString(rec, "password") != "",
		"hasPrivateKey":   mapTrimmedString(rec, "privateKey") != "",
		"hasRootPassword": mapTrimmedString(rec, "rootPassword") != "",
		"createdAt":       mapInt64(rec, "createdAt"),
		"updatedAt":       mapInt64(rec, "updatedAt"),
	}
}

func localRequireString(args map[string]any, key, message string) (string, *ToolError) {
	v := mapTrimmedString(args, key)
	if v == "" {
		return "", newToolError("VALIDATION_ERROR", message)
	}
	return v, nil
}

func localLimit(args map[string]any) int {
	if v, ok := mapFloat(args, "limit"); ok {
		limit := int(v)
		if limit < 1 {
			return 20
		}
		if limit > 100 {
			return 100
		}
		return limit
	}
	return 20
}

func (s *Server) execLocal(name string, args map[string]any) (any, *ToolError) {
	if args == nil {
		args = map[string]any{}
	}
	switch name {
	case "list_servers":
		return s.localListServers()
	case "list_projects":
		return s.localListProjects()
	case "list_tasks":
		return s.localListTasks(args)
	case "get_task":
		return s.localGetTask(args)
	case "list_workflows":
		return s.localListWorkflows(args)
	case "get_workflow":
		return s.localGetWorkflow(args)
	case "list_hook_profiles":
		return s.localListHookProfiles()
	case "get_settings":
		return s.localGetSettings()
	case "list_runs":
		return s.localListRuns(args)
	case "list_workflow_runs":
		return s.localListWorkflowRuns(args)
	case "test_server_connection":
		return s.localTestServerConnection(args)
	default:
		return nil, newToolError("VALIDATION_ERROR", "未知本地工具："+name)
	}
}

func (s *Server) localListServers() (any, *ToolError) {
	records, err := s.listRecords("servers")
	if err != nil {
		return nil, newToolError("INTERNAL", err.Error())
	}
	out := make([]map[string]any, 0, len(records))
	for _, rec := range records {
		out = append(out, publicServer(rec))
	}
	sortRecordsByName(out)
	return out, nil
}

func (s *Server) localListProjects() (any, *ToolError) {
	records, err := s.listRecords("projects")
	if err != nil {
		return nil, newToolError("INTERNAL", err.Error())
	}
	sortRecordsByName(records)
	return records, nil
}

func (s *Server) localListTasks(args map[string]any) (any, *ToolError) {
	tasks, err := s.listRecords("tasks")
	if err != nil {
		return nil, newToolError("INTERNAL", err.Error())
	}
	projects, _ := s.listRecords("projects")
	servers, _ := s.listRecords("servers")
	projectNames := make(map[string]string, len(projects))
	for _, p := range projects {
		projectNames[mapString(p, "id")] = mapString(p, "name")
	}
	serverNames := make(map[string]string, len(servers))
	for _, sv := range servers {
		serverNames[mapString(sv, "id")] = mapString(sv, "name")
	}
	projectID := strings.TrimSpace(mapString(args, "projectId"))
	out := make([]map[string]any, 0, len(tasks))
	for _, task := range tasks {
		if projectID != "" && mapString(task, "projectId") != projectID {
			continue
		}
		if pn, ok := projectNames[mapString(task, "projectId")]; ok {
			task["projectName"] = pn
		}
		if sn, ok := serverNames[mapString(task, "serverId")]; ok {
			task["serverName"] = sn
		}
		out = append(out, task)
	}
	sortRecordsByName(out)
	return out, nil
}

func (s *Server) localGetTask(args map[string]any) (any, *ToolError) {
	id, toolErr := localRequireString(args, "id", "任务 ID 不能为空")
	if toolErr != nil {
		return nil, toolErr
	}
	tasks, err := s.listRecords("tasks")
	if err != nil {
		return nil, newToolError("INTERNAL", err.Error())
	}
	for _, task := range tasks {
		if mapString(task, "id") != id {
			continue
		}
		projects, _ := s.listRecords("projects")
		servers, _ := s.listRecords("servers")
		for _, p := range projects {
			if mapString(p, "id") == mapString(task, "projectId") {
				task["projectName"] = mapString(p, "name")
				break
			}
		}
		for _, sv := range servers {
			if mapString(sv, "id") == mapString(task, "serverId") {
				task["serverName"] = mapString(sv, "name")
				break
			}
		}
		return task, nil
	}
	return nil, newToolError("NOT_FOUND", "任务不存在："+id)
}

func (s *Server) localListWorkflows(args map[string]any) (any, *ToolError) {
	workflows, err := s.listRecords("workflows")
	if err != nil {
		return nil, newToolError("INTERNAL", err.Error())
	}
	projects, _ := s.listRecords("projects")
	projectNames := make(map[string]string, len(projects))
	for _, p := range projects {
		projectNames[mapString(p, "id")] = mapString(p, "name")
	}
	projectID := strings.TrimSpace(mapString(args, "projectId"))
	out := make([]map[string]any, 0, len(workflows))
	for _, wf := range workflows {
		if projectID != "" && mapString(wf, "projectId") != projectID {
			continue
		}
		if pn, ok := projectNames[mapString(wf, "projectId")]; ok {
			wf["projectName"] = pn
		}
		stageCount := 0
		nodeCount := 0
		if stages, ok := wf["stages"].([]any); ok {
			stageCount = len(stages)
			for _, st := range stages {
				if stageMap, ok := st.(map[string]any); ok {
					if nodes, ok := stageMap["nodes"].([]any); ok {
						nodeCount += len(nodes)
					}
				}
			}
		}
		wf["stageCount"] = stageCount
		wf["nodeCount"] = nodeCount
		out = append(out, wf)
	}
	sortRecordsByName(out)
	return out, nil
}

func (s *Server) localGetWorkflow(args map[string]any) (any, *ToolError) {
	id, toolErr := localRequireString(args, "id", "工作流 ID 不能为空")
	if toolErr != nil {
		return nil, toolErr
	}
	workflows, err := s.listRecords("workflows")
	if err != nil {
		return nil, newToolError("INTERNAL", err.Error())
	}
	for _, wf := range workflows {
		if mapString(wf, "id") != id {
			continue
		}
		servers, _ := s.listRecords("servers")
		serverNames := make(map[string]string, len(servers))
		for _, sv := range servers {
			serverNames[mapString(sv, "id")] = mapString(sv, "name")
		}
		if stages, ok := wf["stages"].([]any); ok {
			for _, st := range stages {
				stageMap, ok := st.(map[string]any)
				if !ok {
					continue
				}
				nodes, ok := stageMap["nodes"].([]any)
				if !ok {
					continue
				}
				for _, node := range nodes {
					nodeMap, ok := node.(map[string]any)
					if !ok {
						continue
					}
					switch mapString(nodeMap, "type") {
					case "deploy":
						targets, ok := nodeMap["servers"].([]any)
						if !ok {
							continue
						}
						for _, target := range targets {
							targetMap, ok := target.(map[string]any)
							if !ok {
								continue
							}
							if sn, ok := serverNames[mapString(targetMap, "serverId")]; ok {
								targetMap["serverName"] = sn
							}
						}
					case "command":
						ids, ok := nodeMap["servers"].([]any)
						if !ok {
							continue
						}
						names := make([]string, 0, len(ids))
						for _, rawID := range ids {
							if serverID, ok := rawID.(string); ok {
								if sn, ok := serverNames[serverID]; ok {
									names = append(names, sn)
								} else {
									names = append(names, serverID)
								}
							}
						}
						nodeMap["serverNames"] = names
					}
				}
			}
		}
		return wf, nil
	}
	return nil, newToolError("NOT_FOUND", "工作流不存在："+id)
}

func (s *Server) localListHookProfiles() (any, *ToolError) {
	profiles, err := s.listRecords("hookProfiles")
	if err != nil {
		return nil, newToolError("INTERNAL", err.Error())
	}
	out := make([]map[string]any, 0, len(profiles))
	for _, profile := range profiles {
		stageCounts := map[string]int{}
		total := 0
		if stages, ok := profile["stages"].(map[string]any); ok {
			for stage, rawList := range stages {
				if list, ok := rawList.([]any); ok {
					stageCounts[stage] = len(list)
					total += len(list)
				} else {
					stageCounts[stage] = 0
				}
			}
		}
		out = append(out, map[string]any{
			"id":          mapString(profile, "id"),
			"name":        mapString(profile, "name"),
			"description": mapString(profile, "description"),
			"stageCounts": stageCounts,
			"hookCount":   total,
		})
	}
	sortRecordsByName(out)
	return out, nil
}

func (s *Server) localGetSettings() (any, *ToolError) {
	records, err := s.listRecords("settings")
	if err != nil {
		return nil, newToolError("INTERNAL", err.Error())
	}
	var rec map[string]any
	if len(records) > 0 {
		rec = records[0]
	}
	concurrency := 3
	if v, ok := mapFloat(rec, "parallelConcurrency"); ok && v > 0 {
		concurrency = int(v)
	}
	return map[string]any{
		"backupDir":           mapString(rec, "backupDir"),
		"parallelConcurrency": concurrency,
		"serialFailFast":      mapBool(rec, "serialFailFast", true),
		"notifyOnFinish":      mapBool(rec, "notifyOnFinish", true),
	}, nil
}

func (s *Server) localListRuns(args map[string]any) (any, *ToolError) {
	history, err := s.listRecords("runHistory")
	if err != nil {
		return nil, newToolError("INTERNAL", err.Error())
	}
	taskID := strings.TrimSpace(mapString(args, "taskId"))
	projectID := strings.TrimSpace(mapString(args, "projectId"))
	projectName := ""
	if projectID != "" {
		projects, _ := s.listRecords("projects")
		for _, p := range projects {
			if mapString(p, "id") == projectID {
				projectName = mapString(p, "name")
				break
			}
		}
	}
	filtered := make([]map[string]any, 0, len(history))
	for _, rec := range history {
		if taskID != "" && mapString(rec, "taskId") != taskID {
			continue
		}
		if projectID != "" && mapString(rec, "projectName") != projectName {
			continue
		}
		filtered = append(filtered, rec)
	}
	sortRecordsByStartedAtDesc(filtered)
	limit := localLimit(args)
	if len(filtered) > limit {
		filtered = filtered[:limit]
	}
	out := make([]map[string]any, 0, len(filtered))
	for _, rec := range filtered {
		summary := make(map[string]any, len(rec))
		for k, v := range rec {
			if k == "logs" {
				continue
			}
			summary[k] = v
		}
		out = append(out, summary)
	}
	return out, nil
}

func (s *Server) localListWorkflowRuns(args map[string]any) (any, *ToolError) {
	history, err := s.listRecords("workflowRunHistory")
	if err != nil {
		return nil, newToolError("INTERNAL", err.Error())
	}
	projectID := strings.TrimSpace(mapString(args, "projectId"))
	workflowID := strings.TrimSpace(mapString(args, "workflowId"))
	filtered := make([]map[string]any, 0, len(history))
	for _, rec := range history {
		if projectID != "" && mapString(rec, "projectId") != projectID {
			continue
		}
		if workflowID != "" && mapString(rec, "workflowId") != workflowID {
			continue
		}
		filtered = append(filtered, rec)
	}
	sortRecordsByStartedAtDesc(filtered)
	limit := localLimit(args)
	if len(filtered) > limit {
		filtered = filtered[:limit]
	}
	out := make([]map[string]any, 0, len(filtered))
	for _, rec := range filtered {
		summary := make(map[string]any, len(rec))
		for k, v := range rec {
			if k == "logs" {
				continue
			}
			summary[k] = v
		}
		out = append(out, summary)
	}
	return out, nil
}

func (s *Server) localTestServerConnection(args map[string]any) (any, *ToolError) {
	serverID, toolErr := localRequireString(args, "serverId", "服务器 ID 不能为空")
	if toolErr != nil {
		return nil, toolErr
	}
	servers, err := s.listRecords("servers")
	if err != nil {
		return nil, newToolError("INTERNAL", err.Error())
	}
	for _, rec := range servers {
		if mapString(rec, "id") != serverID {
			continue
		}
		port := 22
		if p, ok := mapFloat(rec, "port"); ok && p > 0 {
			port = int(p)
		}
		authType := mapString(rec, "authType")
		if authType == "" {
			authType = "password"
		}
		target := deploy.SSHTarget{
			Host:         mapString(rec, "host"),
			Port:         port,
			Username:     mapString(rec, "username"),
			AuthType:     authType,
			Password:     mapString(rec, "password"),
			PrivateKey:   mapString(rec, "privateKey"),
			Passphrase:   mapString(rec, "passphrase"),
			RootPassword: mapString(rec, "rootPassword"),
		}
		if err := deploy.TestSSHConnection(target); err != nil {
			return nil, newToolError("CONNECTION_FAILED", err.Error())
		}
		return map[string]any{
			"ok":       true,
			"serverId": serverID,
			"host":     target.Host,
			"port":     port,
		}, nil
	}
	return nil, newToolError("NOT_FOUND", "服务器不存在："+serverID)
}
