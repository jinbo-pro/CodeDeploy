package deploy

// SSHTarget 描述一次部署使用的服务器连接信息。
type SSHTarget struct {
	Host         string `json:"host"`
	Port         int    `json:"port"`
	Username     string `json:"username"`
	AuthType     string `json:"authType"` // password | privateKey
	Password     string `json:"password,omitempty"`
	PrivateKey   string `json:"privateKey,omitempty"`
	Passphrase   string `json:"passphrase,omitempty"`
	RootPassword string `json:"rootPassword,omitempty"`
}

// DeployRequest 是前端组装后传给部署引擎的完整请求。
type DeployRequest struct {
	RunID       string `json:"runId"`
	TaskID      string `json:"taskId"`
	TaskName    string `json:"taskName"`
	ProjectPath string `json:"projectPath"`
	Type        string `json:"type"` // frontend | java
	Server      SSHTarget `json:"server"`

	BuildCommand  string            `json:"buildCommand"`
	BuildEnv      map[string]string `json:"buildEnv,omitempty"`
	ArtifactPath  string            `json:"artifactPath"`
	BackupMode    string            `json:"backupMode"` // none | local | remote
	BackupDir     string            `json:"backupDir"`
	BackupVersion string            `json:"backupVersion"`
	AutoCreateDir bool              `json:"autoCreateDir"`

	SkipBuild   bool `json:"skipBuild"`
	ConnectTest bool `json:"connectTest"`

	// frontend
	ZipName         string   `json:"zipName"`
	DeployDirs      []string `json:"deployDirs,omitempty"`
	AutoExtract     bool     `json:"autoExtract"`
	StripComponents int      `json:"stripComponents"`

	// java
	RemotePath     string `json:"remotePath"`
	RestartCommand string `json:"restartCommand"`
	ElevateToRoot  bool   `json:"elevateToRoot"`

	// Hooks 为 nil 时使用任务类型内置流水线
	Hooks *HookPlan `json:"hooks,omitempty"`
}

type HookPlan struct {
	Stages map[string][]HookSpec `json:"stages"`
}

type HookSpec struct {
	Kind            string `json:"kind"` // builtin | command
	Builtin         string `json:"builtin,omitempty"`
	Name            string `json:"name"`
	Description     string `json:"description,omitempty"`
	Command         string `json:"command,omitempty"`
	Cwd             string `json:"cwd,omitempty"`
	Target          string `json:"target,omitempty"` // local | remote | auto
	Timeout         int    `json:"timeout,omitempty"`
	ContinueOnError bool   `json:"continueOnError,omitempty"`
	AllowFailure    bool   `json:"allowFailure,omitempty"`
}

// DeployResult 是 RunDeploy 的最终返回值。
type DeployResult struct {
	RunID         string `json:"runId"`
	TaskID        string `json:"taskId"`
	Status        string `json:"status"` // success | failed | canceled
	StartedAt     int64  `json:"startedAt"`
	EndedAt       int64  `json:"endedAt"`
	DurationMs    int64  `json:"durationMs"`
	Error         string `json:"error,omitempty"`
	BackupVersion string `json:"backupVersion,omitempty"`
	BackupPath    string `json:"backupPath,omitempty"`
	BackupSize    int64  `json:"backupSize,omitempty"`
	ArtifactName  string `json:"artifactName,omitempty"`
}

// LogEvent 通过 deploy:log 事件推送。
type LogEvent struct {
	RunID  string `json:"runId"`
	TaskID string `json:"taskId"`
	TS     int64  `json:"ts"`
	Level  string `json:"level"`  // info | warn | error | success | step
	Step   string `json:"step"`
	Stream string `json:"stream"` // stdout | stderr | system
	Text   string `json:"text"`
}

// StatusEvent 通过 deploy:status 事件推送。
type StatusEvent struct {
	RunID      string `json:"runId"`
	TaskID     string `json:"taskId"`
	Status     string `json:"status"` // running | success | failed | canceled
	Step       string `json:"step"`
	StartedAt  int64  `json:"startedAt"`
	EndedAt    int64  `json:"endedAt,omitempty"`
	DurationMs int64  `json:"durationMs,omitempty"`
	Error      string `json:"error,omitempty"`
}

// ProgressEvent 通过 deploy:progress 事件推送。
type ProgressEvent struct {
	RunID       string `json:"runId"`
	Step        string `json:"step"`
	Transferred int64  `json:"transferred"`
	Total       int64  `json:"total"`
	Percent     int    `json:"percent"`
}
