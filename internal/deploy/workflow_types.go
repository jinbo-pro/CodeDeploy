package deploy

// WorkflowRequest 是前端组装后传给工作流引擎的完整请求。
type WorkflowRequest struct {
	RunID         string              `json:"runId"`
	WorkflowID    string              `json:"workflowId"`
	WorkflowName  string              `json:"workflowName"`
	ProjectPath   string              `json:"projectPath"`
	FailFast      bool                `json:"failFast"`
	Concurrency   int                 `json:"concurrency"`
	Servers       []WorkflowServer    `json:"servers"`
	BackupDir     string              `json:"backupDir"`
	BackupVersion string              `json:"backupVersion,omitempty"`
	Stages        []WorkflowStageSpec `json:"stages"`
}

// WorkflowServer 是工作流运行所需的服务器凭据（按 ID 引用）。
type WorkflowServer struct {
	ID     string    `json:"id"`
	Target SSHTarget `json:"target"`
}

// WorkflowStageSpec 是一个阶段及其节点（阶段内节点并行执行）。
type WorkflowStageSpec struct {
	ID    string             `json:"id"`
	Name  string             `json:"name"`
	Nodes []WorkflowNodeSpec `json:"nodes"`
}

// WorkflowDeployTarget 描述一台目标服务器及其独立的远端路径（顺序即滚动重启顺序）。
type WorkflowDeployTarget struct {
	ServerID   string `json:"serverId"`
	RemotePath string `json:"remotePath"` // 该服务器上的远端路径（Java 为 jar 完整路径；前端为部署目录）
}

// WorkflowNodeSpec 描述一个工作流节点。
type WorkflowNodeSpec struct {
	ID      string `json:"id"`
	Type    string `json:"type"` // build | deploy | command | notify
	Name    string `json:"name"`
	Enabled *bool  `json:"enabled,omitempty"`
	RunOn   string `json:"runOn,omitempty"` // success（默认）| failure | always

	// build / command
	Command string            `json:"command,omitempty"`
	Cwd     string            `json:"cwd,omitempty"`
	Env     map[string]string `json:"env,omitempty"`

	// deploy
	ArtifactType    string                 `json:"artifactType,omitempty"` // java | frontend
	ArtifactPath    string                 `json:"artifactPath,omitempty"`
	Servers         []WorkflowDeployTarget `json:"servers,omitempty"`
	AutoCreateDir   bool                   `json:"autoCreateDir,omitempty"`
	BackupMode      string                 `json:"backupMode,omitempty"` // none | local | remote
	SkipRestart     bool                   `json:"skipRestart,omitempty"`
	RestartCommand  string                 `json:"restartCommand,omitempty"`
	ElevateToRoot   bool                   `json:"elevateToRoot,omitempty"`
	RestartStrategy string                 `json:"restartStrategy,omitempty"` // rolling_strict | rolling_any | batch
	HealthCheck     *HealthCheckSpec       `json:"healthCheck,omitempty"`
	AutoRollback    bool                   `json:"autoRollback,omitempty"`
	ZipName         string                 `json:"zipName,omitempty"`
	AutoExtract     bool                   `json:"autoExtract,omitempty"`
	StripComponents int                    `json:"stripComponents,omitempty"`

	// command / notify
	Target    string `json:"target,omitempty"` // local | remote
	TimeoutMs int    `json:"timeoutMs,omitempty"`
	Title     string `json:"title,omitempty"`
	Message   string `json:"message,omitempty"`
}

// HealthCheckSpec 描述健康检查命令与重试策略。
type HealthCheckSpec struct {
	Command  string `json:"command"`
	Timeout  int    `json:"timeout,omitempty"`  // 单次命令超时（ms），默认 60000
	Attempts int    `json:"attempts,omitempty"` // 最大尝试次数，默认 1
	Interval int    `json:"interval,omitempty"` // 重试间隔（ms），默认 2000
}

// WorkflowResult 是 RunWorkflow 的最终返回值。
type WorkflowResult struct {
	RunID         string               `json:"runId"`
	WorkflowID    string               `json:"workflowId"`
	Status        string               `json:"status"` // success | failed | canceled
	StartedAt     int64                `json:"startedAt"`
	EndedAt       int64                `json:"endedAt"`
	DurationMs    int64                `json:"durationMs"`
	Error         string               `json:"error,omitempty"`
	BackupVersion string               `json:"backupVersion,omitempty"`
	Nodes         []WorkflowNodeResult `json:"nodes"`
}

// WorkflowNodeResult 是单个节点的执行结果。
type WorkflowNodeResult struct {
	StageID      string                 `json:"stageId"`
	StageName    string                 `json:"stageName,omitempty"`
	NodeID       string                 `json:"nodeId"`
	NodeName     string                 `json:"nodeName"`
	NodeType     string                 `json:"nodeType"`
	Status       string                 `json:"status"` // success | warning | failed | skipped | canceled
	Summary      string                 `json:"summary,omitempty"`
	Error        string                 `json:"error,omitempty"`
	StartedAt    int64                  `json:"startedAt,omitempty"`
	EndedAt      int64                  `json:"endedAt,omitempty"`
	DurationMs   int64                  `json:"durationMs,omitempty"`
	Targets      []WorkflowTargetResult `json:"targets,omitempty"`
	BackupPath   string                 `json:"backupPath,omitempty"`
	BackupSize   int64                  `json:"backupSize,omitempty"`
	BackupVersion string                `json:"backupVersion,omitempty"`
}

// WorkflowTargetResult 记录部署节点中单台服务器的执行结果。
type WorkflowTargetResult struct {
	ServerID      string `json:"serverId"`
	ServerHost    string `json:"serverHost,omitempty"`
	RemotePath    string `json:"remotePath,omitempty"`
	Uploaded      bool   `json:"uploaded"`
	Restarted     bool   `json:"restarted"`
	RestartError  string `json:"restartError,omitempty"`
	HealthChecked bool   `json:"healthChecked"`
	Healthy       bool   `json:"healthy"`
	HealthOutput  string `json:"healthOutput,omitempty"`
	RolledBack    bool   `json:"rolledBack,omitempty"`
}

// WorkflowStatusEvent 通过 workflow:status 事件推送。
type WorkflowStatusEvent struct {
	RunID      string `json:"runId"`
	WorkflowID string `json:"workflowId"`
	Status     string `json:"status"` // running | success | failed | canceled
	Step       string `json:"step,omitempty"`
	StartedAt  int64  `json:"startedAt"`
	EndedAt    int64  `json:"endedAt,omitempty"`
	DurationMs int64  `json:"durationMs,omitempty"`
	Error      string `json:"error,omitempty"`
}

// WorkflowNodeEvent 通过 workflow:node 事件推送节点状态变化。
type WorkflowNodeEvent struct {
	RunID      string `json:"runId"`
	WorkflowID string `json:"workflowId"`
	StageID    string `json:"stageId"`
	StageName  string `json:"stageName,omitempty"`
	NodeID     string `json:"nodeId"`
	NodeName   string `json:"nodeName"`
	NodeType   string `json:"nodeType"`
	Status     string `json:"status"` // pending | running | success | warning | failed | skipped | canceled
	Summary    string `json:"summary,omitempty"`
	Error      string `json:"error,omitempty"`
	StartedAt  int64  `json:"startedAt,omitempty"`
	EndedAt    int64  `json:"endedAt,omitempty"`
	DurationMs int64  `json:"durationMs,omitempty"`
}

// WorkflowLogEvent 通过 workflow:log 事件推送，日志按节点归属。
type WorkflowLogEvent struct {
	RunID      string `json:"runId"`
	WorkflowID string `json:"workflowId"`
	StageID    string `json:"stageId,omitempty"`
	NodeID     string `json:"nodeId,omitempty"`
	NodeName   string `json:"nodeName,omitempty"`
	TS         int64  `json:"ts"`
	Level      string `json:"level"`  // info | warn | error | success | step
	Stream     string `json:"stream"` // stdout | stderr | system
	Text       string `json:"text"`
}

// WorkflowProgressEvent 通过 workflow:progress 事件推送上传进度。
type WorkflowProgressEvent struct {
	RunID       string `json:"runId"`
	NodeID      string `json:"nodeId"`
	ServerID    string `json:"serverId"`
	Transferred int64  `json:"transferred"`
	Total       int64  `json:"total"`
	Percent     int    `json:"percent"`
}
