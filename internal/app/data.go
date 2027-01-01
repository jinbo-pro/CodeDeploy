package app

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

// DataService 提供基于 SQLite 的本机业务数据存储。
type DataService struct {
	db *sql.DB
}

type storeSpec struct {
	table  string
	keyCol string
}

// dataStores 将前端仓储层的逻辑表名映射到 SQLite 表名与主键列。
var dataStores = map[string]storeSpec{
	"projects":           {table: "projects", keyCol: "id"},
	"tasks":              {table: "tasks", keyCol: "id"},
	"servers":            {table: "servers", keyCol: "id"},
	"hookProfiles":       {table: "hook_profiles", keyCol: "id"},
	"settings":           {table: "settings", keyCol: "key"},
	"backupRecords":      {table: "backup_records", keyCol: "id"},
	"runHistory":         {table: "run_history", keyCol: "run_id"},
	"workflows":          {table: "workflows", keyCol: "id"},
	"workflowRunHistory": {table: "workflow_run_history", keyCol: "run_id"},
}

const dataSchema = `
CREATE TABLE IF NOT EXISTS projects (
	id TEXT PRIMARY KEY,
	data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
	id TEXT PRIMARY KEY,
	data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS servers (
	id TEXT PRIMARY KEY,
	data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS hook_profiles (
	id TEXT PRIMARY KEY,
	data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
	key TEXT PRIMARY KEY,
	data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS backup_records (
	id TEXT PRIMARY KEY,
	data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS run_history (
	run_id TEXT PRIMARY KEY,
	data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workflows (
	id TEXT PRIMARY KEY,
	data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workflow_run_history (
	run_id TEXT PRIMARY KEY,
	data TEXT NOT NULL
);
`

// NewDataService 打开（必要时创建）数据目录下的 SQLite 数据库文件并初始化表结构。
func NewDataService(dataDir string) (*DataService, error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, fmt.Errorf("创建数据目录失败：%w", err)
	}
	dbPath := filepath.Join(dataDir, "codedeploy.db")
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return nil, fmt.Errorf("打开数据库失败：%w", err)
	}
	db.SetMaxOpenConns(1)
	for _, pragma := range []string{
		"PRAGMA journal_mode=WAL",
		"PRAGMA busy_timeout=5000",
		"PRAGMA synchronous=NORMAL",
	} {
		if _, err := db.Exec(pragma); err != nil {
			_ = db.Close()
			return nil, fmt.Errorf("初始化数据库参数失败：%w", err)
		}
	}
	service := &DataService{db: db}
	if err := service.initSchema(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return service, nil
}

func (s *DataService) initSchema() error {
	if _, err := s.db.Exec(dataSchema); err != nil {
		return fmt.Errorf("初始化数据库表结构失败：%w", err)
	}
	return nil
}

// Close 关闭数据库连接。
func (s *DataService) Close() error {
	if s.db == nil {
		return nil
	}
	return s.db.Close()
}

func resolveStore(store string) (storeSpec, error) {
	spec, ok := dataStores[store]
	if !ok {
		return storeSpec{}, fmt.Errorf("未知的数据表：%s", store)
	}
	return spec, nil
}

func (s *DataService) listRaw(spec storeSpec) (json.RawMessage, error) {
	query := fmt.Sprintf("SELECT data FROM %s ORDER BY rowid ASC", spec.table)
	rows, err := s.db.Query(query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]json.RawMessage, 0)
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err != nil {
			return nil, err
		}
		if json.Valid([]byte(raw)) {
			items = append(items, json.RawMessage(raw))
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	data, err := json.Marshal(items)
	if err != nil {
		return nil, err
	}
	return json.RawMessage(data), nil
}

// List 读取指定表的全部记录，返回 JSON 数组字符串。
func (s *DataService) List(store string) (string, error) {
	spec, err := resolveStore(store)
	if err != nil {
		return "", err
	}
	raw, err := s.listRaw(spec)
	if err != nil {
		return "", fmt.Errorf("读取数据失败：%w", err)
	}
	return string(raw), nil
}

type allDataPayload struct {
	Projects           json.RawMessage `json:"projects"`
	Tasks              json.RawMessage `json:"tasks"`
	Servers            json.RawMessage `json:"servers"`
	HookProfiles       json.RawMessage `json:"hookProfiles"`
	Workflows          json.RawMessage `json:"workflows"`
	Settings           json.RawMessage `json:"settings"`
	BackupRecords      json.RawMessage `json:"backupRecords"`
	RunHistory         json.RawMessage `json:"runHistory"`
	WorkflowRunHistory json.RawMessage `json:"workflowRunHistory"`
}

// LoadAll 一次读取全部业务数据，返回包含各表数据的 JSON 对象字符串。
func (s *DataService) LoadAll() (string, error) {
	payload := allDataPayload{
		Settings: json.RawMessage("null"),
	}
	load := func(store string, target *json.RawMessage) error {
		spec, err := resolveStore(store)
		if err != nil {
			return err
		}
		raw, err := s.listRaw(spec)
		if err != nil {
			return fmt.Errorf("读取 %s 失败：%w", store, err)
		}
		*target = raw
		return nil
	}
	if err := load("projects", &payload.Projects); err != nil {
		return "", err
	}
	if err := load("tasks", &payload.Tasks); err != nil {
		return "", err
	}
	if err := load("servers", &payload.Servers); err != nil {
		return "", err
	}
	if err := load("hookProfiles", &payload.HookProfiles); err != nil {
		return "", err
	}
	if err := load("workflows", &payload.Workflows); err != nil {
		return "", err
	}
	if err := load("backupRecords", &payload.BackupRecords); err != nil {
		return "", err
	}
	if err := load("runHistory", &payload.RunHistory); err != nil {
		return "", err
	}
	if err := load("workflowRunHistory", &payload.WorkflowRunHistory); err != nil {
		return "", err
	}
	var settingsRaw string
	err := s.db.QueryRow("SELECT data FROM settings WHERE key = ?", "app").Scan(&settingsRaw)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", fmt.Errorf("读取设置失败：%w", err)
	}
	if err == nil && json.Valid([]byte(settingsRaw)) {
		payload.Settings = json.RawMessage(settingsRaw)
	}
	data, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	return string(data), nil
}

// Put 按主键新增或覆盖指定表中的一条记录，data 为记录 JSON 字符串。
func (s *DataService) Put(store, id, data string) error {
	spec, err := resolveStore(store)
	if err != nil {
		return err
	}
	id = strings.TrimSpace(id)
	if id == "" {
		return errors.New("记录 ID 不能为空")
	}
	if !json.Valid([]byte(data)) {
		return errors.New("记录数据不是合法的 JSON")
	}
	query := fmt.Sprintf(
		"INSERT INTO %s (%s, data) VALUES (?, ?) ON CONFLICT(%s) DO UPDATE SET data = excluded.data",
		spec.table, spec.keyCol, spec.keyCol,
	)
	if _, err := s.db.Exec(query, id, data); err != nil {
		return fmt.Errorf("保存数据失败：%w", err)
	}
	return nil
}

// Delete 删除指定表中的一条记录。
func (s *DataService) Delete(store, id string) error {
	spec, err := resolveStore(store)
	if err != nil {
		return err
	}
	query := fmt.Sprintf("DELETE FROM %s WHERE %s = ?", spec.table, spec.keyCol)
	if _, err := s.db.Exec(query, id); err != nil {
		return fmt.Errorf("删除数据失败：%w", err)
	}
	return nil
}

// Clear 清空指定表。
func (s *DataService) Clear(store string) error {
	spec, err := resolveStore(store)
	if err != nil {
		return err
	}
	if _, err := s.db.Exec(fmt.Sprintf("DELETE FROM %s", spec.table)); err != nil {
		return fmt.Errorf("清空数据失败：%w", err)
	}
	return nil
}

// DeleteProject 删除项目及其关联的任务与工作流。
func (s *DataService) DeleteProject(id string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec("DELETE FROM projects WHERE id = ?", id); err != nil {
		return fmt.Errorf("删除项目失败：%w", err)
	}
	if _, err := tx.Exec("DELETE FROM tasks WHERE json_extract(data, '$.projectId') = ?", id); err != nil {
		return fmt.Errorf("删除项目任务失败：%w", err)
	}
	if _, err := tx.Exec("DELETE FROM workflows WHERE json_extract(data, '$.projectId') = ?", id); err != nil {
		return fmt.Errorf("删除项目工作流失败：%w", err)
	}
	return tx.Commit()
}

// DeleteHookProfile 删除钩子方案，并清除任务中对它的引用。
func (s *DataService) DeleteHookProfile(id string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec("DELETE FROM hook_profiles WHERE id = ?", id); err != nil {
		return fmt.Errorf("删除钩子方案失败：%w", err)
	}

	rows, err := tx.Query("SELECT id, data FROM tasks")
	if err != nil {
		return fmt.Errorf("读取任务失败：%w", err)
	}
	type taskRecord struct {
		id   string
		data string
	}
	var tasks []taskRecord
	for rows.Next() {
		var record taskRecord
		if err := rows.Scan(&record.id, &record.data); err != nil {
			rows.Close()
			return err
		}
		tasks = append(tasks, record)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()

	now := time.Now().UnixMilli()
	for _, record := range tasks {
		var fields map[string]any
		if err := json.Unmarshal([]byte(record.data), &fields); err != nil {
			continue
		}
		ref, _ := fields["hookProfileId"].(string)
		if ref != id {
			continue
		}
		delete(fields, "hookProfileId")
		fields["updatedAt"] = now
		updated, err := json.Marshal(fields)
		if err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE tasks SET data = ? WHERE id = ?", string(updated), record.id); err != nil {
			return fmt.Errorf("更新任务引用失败：%w", err)
		}
	}
	return tx.Commit()
}

// ClearAll 清空全部业务数据表。
func (s *DataService) ClearAll() error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	for _, spec := range dataStores {
		if _, err := tx.Exec(fmt.Sprintf("DELETE FROM %s", spec.table)); err != nil {
			return fmt.Errorf("清空数据失败：%w", err)
		}
	}
	return tx.Commit()
}

type legacyImportSummary struct {
	Projects int `json:"projects"`
	Tasks    int `json:"tasks"`
	Servers  int `json:"servers"`
}

func parseLegacyArray(raw string) ([]json.RawMessage, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, nil
	}
	var items []json.RawMessage
	if err := json.Unmarshal([]byte(raw), &items); err != nil {
		return nil, err
	}
	return items, nil
}

// ImportLegacyData 将旧版 IndexedDB 中的项目、任务、服务器写入 SQLite，其他旧数据不处理。
func (s *DataService) ImportLegacyData(projectsJSON, tasksJSON, serversJSON string) (string, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return "", err
	}
	defer func() { _ = tx.Rollback() }()

	upsert := func(table string, items []json.RawMessage) (int, error) {
		query := fmt.Sprintf(
			"INSERT INTO %s (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
			table,
		)
		count := 0
		for _, item := range items {
			var meta struct {
				ID string `json:"id"`
			}
			if err := json.Unmarshal(item, &meta); err != nil {
				return count, fmt.Errorf("旧数据格式不正确：%w", err)
			}
			if strings.TrimSpace(meta.ID) == "" {
				continue
			}
			if _, err := tx.Exec(query, meta.ID, string(item)); err != nil {
				return count, err
			}
			count++
		}
		return count, nil
	}

	projects, err := parseLegacyArray(projectsJSON)
	if err != nil {
		return "", fmt.Errorf("解析旧项目数据失败：%w", err)
	}
	tasks, err := parseLegacyArray(tasksJSON)
	if err != nil {
		return "", fmt.Errorf("解析旧任务数据失败：%w", err)
	}
	servers, err := parseLegacyArray(serversJSON)
	if err != nil {
		return "", fmt.Errorf("解析旧服务器数据失败：%w", err)
	}

	var summary legacyImportSummary
	if summary.Projects, err = upsert("projects", projects); err != nil {
		return "", fmt.Errorf("写入项目数据失败：%w", err)
	}
	if summary.Tasks, err = upsert("tasks", tasks); err != nil {
		return "", fmt.Errorf("写入任务数据失败：%w", err)
	}
	if summary.Servers, err = upsert("servers", servers); err != nil {
		return "", fmt.Errorf("写入服务器数据失败：%w", err)
	}
	if err := tx.Commit(); err != nil {
		return "", fmt.Errorf("提交迁移数据失败：%w", err)
	}
	data, err := json.Marshal(summary)
	if err != nil {
		return "", err
	}
	return string(data), nil
}
