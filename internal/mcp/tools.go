package mcp

const (
	locationLocal  = "local"
	locationBridge = "bridge"
)

type toolSpec struct {
	Name        string
	Title       string
	Description string
	InputSchema map[string]any
	Annotations toolAnnotations
	Location    string
	Mutating    bool
}

func schemaObject(props map[string]any, required ...string) map[string]any {
	out := map[string]any{
		"type":       "object",
		"properties": props,
	}
	if len(required) > 0 {
		out["required"] = required
	}
	return out
}

func strProp(desc string) map[string]any {
	return map[string]any{"type": "string", "description": desc}
}

func numProp(desc string) map[string]any {
	return map[string]any{"type": "number", "description": desc}
}

func boolProp(desc string) map[string]any {
	return map[string]any{"type": "boolean", "description": desc}
}

func strArrayProp(desc string) map[string]any {
	return map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": desc}
}

func schemaProp(desc string) map[string]any {
	return map[string]any{"type": "object", "description": desc}
}

func objectProp(desc string) map[string]any {
	return map[string]any{
		"type":                 "object",
		"description":          desc,
		"additionalProperties": true,
	}
}

func objectArrayProp(desc string) map[string]any {
	return map[string]any{
		"type":        "array",
		"description": desc,
		"items":       map[string]any{"type": "object"},
	}
}

var (
	annRead = toolAnnotations{ReadOnlyHint: true, DestructiveHint: false, IdempotentHint: true, OpenWorldHint: false}
	annDial = toolAnnotations{ReadOnlyHint: true, DestructiveHint: false, IdempotentHint: true, OpenWorldHint: true}
	annAdd  = toolAnnotations{ReadOnlyHint: false, DestructiveHint: false, IdempotentHint: false, OpenWorldHint: false}
	annEdit = toolAnnotations{ReadOnlyHint: false, DestructiveHint: false, IdempotentHint: true, OpenWorldHint: false}
	annDel  = toolAnnotations{ReadOnlyHint: false, DestructiveHint: true, IdempotentHint: true, OpenWorldHint: false}
	annRun  = toolAnnotations{ReadOnlyHint: false, DestructiveHint: true, IdempotentHint: false, OpenWorldHint: true}
	annStop = toolAnnotations{ReadOnlyHint: false, DestructiveHint: true, IdempotentHint: false, OpenWorldHint: true}
)

func serverToolProps() map[string]any {
	return map[string]any{
		"name":           strProp("服务器显示名称"),
		"host":           strProp("主机 IP 或域名"),
		"port":           numProp("SSH 端口，默认 22，范围 1-65535"),
		"username":       strProp("SSH 用户名；为 root 时登录密码会复用为 root 密码"),
		"authType":       map[string]any{"type": "string", "enum": []string{"password", "privateKey"}, "description": "认证方式，默认 password"},
		"password":       strProp("登录密码（authType=password 时必填）"),
		"privateKey":     strProp("私钥文本（authType=privateKey 时与 privateKeyPath 二选一）"),
		"privateKeyPath": strProp("本地私钥文件路径（支持 ~ 前缀）"),
		"passphrase":     strProp("私钥口令"),
		"rootPassword":   strProp("Java 提权重启时使用的 root 密码"),
	}
}

func taskToolProps() map[string]any {
	return map[string]any{
		"projectId":       strProp("所属项目 ID"),
		"serverId":        strProp("目标服务器 ID"),
		"name":            strProp("任务名称"),
		"sort":            numProp("排序值（越小越靠前）"),
		"type":            map[string]any{"type": "string", "enum": []string{"frontend", "java"}, "description": "任务类型"},
		"buildCommand":    strProp("构建命令，默认前端 npm run build / Java mvn clean package"),
		"artifactPath":    strProp("产物目录或 jar 路径；前端默认 dist"),
		"env":             objectProp("构建环境变量（键值均为字符串）"),
		"backup":          map[string]any{"type": "string", "enum": []string{"none", "local", "remote"}, "description": "备份策略，默认 none"},
		"autoCreateDir":   boolProp("自动创建远端目录，默认 false"),
		"hookProfileId":   strProp("钩子方案 ID"),
		"deployDirs":      strArrayProp("前端任务：远端部署目录列表（至少一个）"),
		"zipName":         strProp("前端任务：压缩包名，默认 dist.tar.gz"),
		"autoExtract":     boolProp("前端任务：上传后自动解压，默认 true"),
		"stripComponents": numProp("前端任务：解压去掉的顶层目录数，默认 1"),
		"remotePath":      strProp("Java 任务：远端 jar 完整路径"),
		"restartCommand":  strProp("Java 任务：重启命令，默认 ./restart.sh"),
		"elevateToRoot":   boolProp("Java 任务：提权到 root（服务器需配置 root 密码）"),
	}
}

func workflowToolProps() map[string]any {
	return map[string]any{
		"projectId":   strProp("所属项目 ID"),
		"name":        strProp("工作流名称"),
		"description": strProp("工作流描述"),
		"sort":        numProp("排序值（越小越靠前）"),
		"concurrency": numProp("阶段内节点并发上限，默认 3，范围 1-20"),
		"failFast":    boolProp("节点失败时是否中断同阶段并跳过后续阶段，默认 true"),
		"stages": objectArrayProp(`阶段数组（至少一个阶段且至少一个启用节点）。阶段：{id?, name, nodes[]}；节点通用：{id?, type: "build"|"deploy"|"command"|"notify", name, enabled?, runOn?}。
build 节点：{command, cwd?, env?}。
deploy 节点：{artifactType: "java"|"frontend", artifactPath, servers: [{serverId, remotePath}], autoCreateDir?, backup?: "none"|"local"|"remote", skipRestart?, restartCommand?, elevateToRoot?, restartStrategy?: "rolling_strict"|"rolling_any"|"batch", healthCheck?: {command, timeoutMs?, attempts?, intervalMs?}, autoRollback?, zipName?, autoExtract?, stripComponents?}；remotePath 必须以 / 开头，同一节点内 serverId+remotePath 不可重复。
command 节点：{command, target: "local"|"remote", servers?: string[], cwd?, timeoutMs?, runOn?: "success"|"failure"|"always"}。
notify 节点：{title?, message?, runOn?}。字符串支持模板变量 {{project.path}} 等，由前端运行时渲染。`),
	}
}

func buildToolSpecs() []toolSpec {
	confirmProps := func() map[string]any {
		return map[string]any{"confirm": boolProp("确认执行删除，必须显式传 true")}
	}
	with := func(base map[string]any, extra map[string]any) map[string]any {
		for k, v := range extra {
			base[k] = v
		}
		return base
	}

	specs := []toolSpec{
		// ---- 本地只读工具 ----
		{
			Name: "list_servers", Title: "列出服务器", Description: "列出全部服务器（已脱敏，不返回密码、私钥与 root 密码）。",
			InputSchema: schemaObject(map[string]any{}), Annotations: annRead, Location: locationLocal,
		},
		{
			Name: "list_projects", Title: "列出项目", Description: "列出全部项目，按 sort 与名称排序。",
			InputSchema: schemaObject(map[string]any{}), Annotations: annRead, Location: locationLocal,
		},
		{
			Name: "list_tasks", Title: "列出部署任务", Description: "列出部署任务摘要，可按 projectId 过滤。",
			InputSchema: schemaObject(map[string]any{"projectId": strProp("按项目 ID 过滤")}), Annotations: annRead, Location: locationLocal,
		},
		{
			Name: "get_task", Title: "获取任务", Description: "获取单个部署任务的完整配置。",
			InputSchema: schemaObject(map[string]any{"id": strProp("任务 ID")}, "id"), Annotations: annRead, Location: locationLocal,
		},
		{
			Name: "list_workflows", Title: "列出工作流", Description: "列出工作流摘要，可按 projectId 过滤。",
			InputSchema: schemaObject(map[string]any{"projectId": strProp("按项目 ID 过滤")}), Annotations: annRead, Location: locationLocal,
		},
		{
			Name: "get_workflow", Title: "获取工作流", Description: "获取单个工作流的完整定义（阶段、节点、部署目标及关联服务器名称）。",
			InputSchema: schemaObject(map[string]any{"id": strProp("工作流 ID")}, "id"), Annotations: annRead, Location: locationLocal,
		},
		{
			Name: "list_hook_profiles", Title: "列出钩子方案", Description: "列出钩子方案摘要（名称、描述与各阶段数量）。",
			InputSchema: schemaObject(map[string]any{}), Annotations: annRead, Location: locationLocal,
		},
		{
			Name: "get_settings", Title: "获取设置", Description: "读取备份目录与批量部署设置（不含凭据）。",
			InputSchema: schemaObject(map[string]any{}), Annotations: annRead, Location: locationLocal,
		},
		{
			Name: "list_runs", Title: "列出部署历史", Description: "列出部署历史摘要（不含完整日志），按开始时间倒序。",
			InputSchema: schemaObject(map[string]any{
				"projectId": strProp("按项目 ID 过滤"),
				"taskId":    strProp("按任务 ID 过滤"),
				"limit":     numProp("返回条数，默认 20，最大 100"),
			}), Annotations: annRead, Location: locationLocal,
		},
		{
			Name: "list_workflow_runs", Title: "列出工作流历史", Description: "列出工作流运行历史摘要（不含完整日志），按开始时间倒序。",
			InputSchema: schemaObject(map[string]any{
				"projectId":  strProp("按项目 ID 过滤"),
				"workflowId": strProp("按工作流 ID 过滤"),
				"limit":      numProp("返回条数，默认 20，最大 100"),
			}), Annotations: annRead, Location: locationLocal,
		},
		{
			Name: "test_server_connection", Title: "测试服务器连接", Description: "按 serverId 测试 SSH 连接（凭据仅在本机后端使用，不返回）。",
			InputSchema: schemaObject(map[string]any{"serverId": strProp("服务器 ID")}, "serverId"), Annotations: annDial, Location: locationLocal,
		},

		// ---- 写工具（前端桥接） ----
		{
			Name: "create_server", Title: "新建服务器", Description: "新建 SSH 服务器配置；响应不含任何凭据，仅返回 hasPassword / hasPrivateKey / hasRootPassword 标记。",
			InputSchema: schemaObject(serverToolProps(), "name", "host", "username"), Annotations: annAdd, Location: locationBridge, Mutating: true,
		},
		{
			Name: "update_server", Title: "更新服务器", Description: "部分更新服务器配置；未传入的凭据字段保持原值，响应不回显凭据。",
			InputSchema: schemaObject(with(serverToolProps(), map[string]any{"id": strProp("服务器 ID")}), "id"), Annotations: annEdit, Location: locationBridge, Mutating: true,
		},
		{
			Name: "delete_server", Title: "删除服务器", Description: "删除服务器；被部署任务引用时返回 CONFLICT。需传 confirm: true。",
			InputSchema: schemaObject(with(map[string]any{"id": strProp("服务器 ID")}, confirmProps()), "id"), Annotations: annDel, Location: locationBridge, Mutating: true,
		},
		{
			Name: "create_project", Title: "新建项目", Description: "新建项目（名称 + 本地代码根目录）。",
			InputSchema: schemaObject(map[string]any{
				"name":        strProp("项目名称"),
				"path":        strProp("本地代码根目录（支持 ~）"),
				"description": strProp("项目描述"),
				"sort":        numProp("排序值（越小越靠前）"),
			}, "name", "path"), Annotations: annAdd, Location: locationBridge, Mutating: true,
		},
		{
			Name: "update_project", Title: "更新项目", Description: "部分更新项目信息。",
			InputSchema: schemaObject(map[string]any{
				"id":          strProp("项目 ID"),
				"name":        strProp("项目名称"),
				"path":        strProp("本地代码根目录（支持 ~）"),
				"description": strProp("项目描述"),
				"sort":        numProp("排序值（越小越靠前）"),
			}, "id"), Annotations: annEdit, Location: locationBridge, Mutating: true,
		},
		{
			Name: "delete_project", Title: "删除项目", Description: "删除项目及其关联的任务与工作流。需传 confirm: true。",
			InputSchema: schemaObject(with(map[string]any{"id": strProp("项目 ID")}, confirmProps()), "id"), Annotations: annDel, Location: locationBridge, Mutating: true,
		},
		{
			Name: "create_task", Title: "新建部署任务", Description: "新建前端或 Java 部署任务，校验与默认值同界面一致。",
			InputSchema: schemaObject(taskToolProps(), "projectId", "serverId", "name", "type"), Annotations: annAdd, Location: locationBridge, Mutating: true,
		},
		{
			Name: "update_task", Title: "更新部署任务", Description: "部分更新部署任务字段；保留 runtime 与 createdAt。",
			InputSchema: schemaObject(with(taskToolProps(), map[string]any{"id": strProp("任务 ID")}), "id"), Annotations: annEdit, Location: locationBridge, Mutating: true,
		},
		{
			Name: "delete_task", Title: "删除部署任务", Description: "删除部署任务；运行中的任务返回 CONFLICT。需传 confirm: true。",
			InputSchema: schemaObject(with(map[string]any{"id": strProp("任务 ID")}, confirmProps()), "id"), Annotations: annDel, Location: locationBridge, Mutating: true,
		},
		{
			Name: "create_workflow", Title: "新建工作流", Description: "新建自定义工作流（阶段 → 节点），校验规则与编辑器 validateWorkflow 一致。",
			InputSchema: schemaObject(with(workflowToolProps(), nil), "projectId", "name", "stages"), Annotations: annAdd, Location: locationBridge, Mutating: true,
		},
		{
			Name: "update_workflow", Title: "更新工作流", Description: "部分更新工作流；传入 stages 时整体替换（缺省 id 自动生成），保留 runtime 与 createdAt。",
			InputSchema: schemaObject(with(workflowToolProps(), map[string]any{"id": strProp("工作流 ID")}), "id"), Annotations: annEdit, Location: locationBridge, Mutating: true,
		},
		{
			Name: "delete_workflow", Title: "删除工作流", Description: "删除工作流；运行中的工作流返回 CONFLICT。需传 confirm: true。",
			InputSchema: schemaObject(with(map[string]any{"id": strProp("工作流 ID")}, confirmProps()), "id"), Annotations: annDel, Location: locationBridge, Mutating: true,
		},

		// ---- 执行与运行态（前端桥接） ----
		{
			Name: "deploy_task", Title: "触发任务部署", Description: "触发单个部署任务；可等待运行结束或达到 timeoutSeconds 后返回 running 与 runId。",
			InputSchema: schemaObject(map[string]any{
				"taskId":         strProp("任务 ID"),
				"skipBuild":      boolProp("快捷部署，跳过构建，默认 false"),
				"connectTest":    boolProp("仅测试连接，默认 false"),
				"wait":           boolProp("是否等待运行结束或超时，默认 true"),
				"timeoutSeconds": numProp("等待上限（秒），默认 60，范围 1-300"),
			}, "taskId"), Annotations: annRun, Location: locationBridge, Mutating: true,
		},
		{
			Name: "get_deploy_status", Title: "查询部署状态", Description: "查询单任务运行状态、步骤、进度与日志尾部；运行中读内存态，结束后读历史记录。",
			InputSchema: schemaObject(map[string]any{
				"runId":     strProp("运行 ID"),
				"tailLines": numProp("返回日志尾部行数，默认 50，范围 0-500"),
				"fromIndex": numProp("若提供，从该下标开始增量返回日志"),
			}, "runId"), Annotations: annRead, Location: locationBridge,
		},
		{
			Name: "get_deploy_logs", Title: "获取部署日志", Description: "获取单任务运行日志（尾部截断，可按级别过滤）。",
			InputSchema: schemaObject(map[string]any{
				"runId":     strProp("运行 ID"),
				"tailLines": numProp("尾部行数，默认 100，最大 500"),
				"level":     map[string]any{"type": "string", "enum": []string{"info", "warn", "error", "success", "step"}, "description": "按日志级别过滤"},
			}, "runId"), Annotations: annRead, Location: locationBridge,
		},
		{
			Name: "cancel_deploy", Title: "取消部署", Description: "取消运行中的任务部署；已结束返回 CONFLICT。",
			InputSchema: schemaObject(map[string]any{"runId": strProp("运行 ID")}, "runId"), Annotations: annStop, Location: locationBridge, Mutating: true,
		},
		{
			Name: "run_workflow", Title: "运行工作流", Description: "触发工作流运行；可等待运行结束或达到 timeoutSeconds 后返回 running 与 runId。",
			InputSchema: schemaObject(map[string]any{
				"workflowId":     strProp("工作流 ID"),
				"wait":           boolProp("是否等待运行结束或超时，默认 true"),
				"timeoutSeconds": numProp("等待上限（秒），默认 60，范围 1-300"),
			}, "workflowId"), Annotations: annRun, Location: locationBridge, Mutating: true,
		},
		{
			Name: "get_workflow_status", Title: "查询工作流状态", Description: "查询工作流运行状态、节点与逐台服务器结果及日志尾部。",
			InputSchema: schemaObject(map[string]any{
				"runId":     strProp("工作流运行 ID"),
				"tailLines": numProp("返回日志尾部行数，默认 50，范围 0-500"),
				"fromIndex": numProp("若提供，从该下标开始增量返回日志"),
			}, "runId"), Annotations: annRead, Location: locationBridge,
		},
		{
			Name: "get_workflow_logs", Title: "获取工作流日志", Description: "获取工作流日志，可按节点与级别过滤并支持增量拉取。",
			InputSchema: schemaObject(map[string]any{
				"runId":     strProp("工作流运行 ID"),
				"tailLines": numProp("尾部行数，默认 100，最大 500"),
				"fromIndex": numProp("增量拉取起始下标"),
				"nodeId":    strProp("仅返回该节点的日志"),
				"level":     map[string]any{"type": "string", "enum": []string{"info", "warn", "error", "success", "step"}, "description": "按日志级别过滤"},
			}, "runId"), Annotations: annRead, Location: locationBridge,
		},
		{
			Name: "cancel_workflow", Title: "取消工作流", Description: "取消运行中的工作流；已结束返回 CONFLICT。",
			InputSchema: schemaObject(map[string]any{"runId": strProp("工作流运行 ID")}, "runId"), Annotations: annStop, Location: locationBridge, Mutating: true,
		},
	}
	return specs
}

func toolDescriptors(specs []toolSpec) []toolDescriptor {
	out := make([]toolDescriptor, 0, len(specs))
	for _, spec := range specs {
		out = append(out, toolDescriptor{
			Name:        spec.Name,
			Title:       spec.Title,
			Description: spec.Description,
			InputSchema: spec.InputSchema,
			Annotations: spec.Annotations,
		})
	}
	return out
}
