package mcp

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

// DefaultPort 是 MCP 服务默认监听端口。
const DefaultPort = 39217

// Config 是 mcp.json 的配置内容。
type Config struct {
	Enabled  bool   `json:"enabled"`
	Port     int    `json:"port"`
	Token    string `json:"token"`
	ReadOnly bool   `json:"readOnly"`
}

// DefaultConfig 返回默认配置（关闭、默认端口、空令牌、非只读）。
func DefaultConfig() Config {
	return Config{Enabled: false, Port: DefaultPort, Token: "", ReadOnly: false}
}

// Normalized 修正常见非法值。
func (c Config) Normalized() Config {
	if c.Port < 1 || c.Port > 65535 {
		c.Port = DefaultPort
	}
	return c
}

// ValidatePort 校验端口范围。
func ValidatePort(port int) error {
	if port < 1 || port > 65535 {
		return errors.New("端口范围为 1-65535")
	}
	return nil
}

// LoadConfig 读取 mcp.json；文件不存在时写入默认配置并返回。
func LoadConfig(path string) (Config, error) {
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		cfg := DefaultConfig()
		if saveErr := SaveConfig(path, cfg); saveErr != nil {
			return cfg, saveErr
		}
		return cfg, nil
	}
	if err != nil {
		return DefaultConfig(), fmt.Errorf("读取 MCP 配置失败：%w", err)
	}
	var cfg Config
	if err := json.Unmarshal(data, &cfg); err != nil {
		return DefaultConfig(), fmt.Errorf("解析 MCP 配置失败：%w", err)
	}
	return cfg.Normalized(), nil
}

// SaveConfig 以临时文件 + 重命名方式保存配置，Unix 下权限为 0600。
func SaveConfig(path string, cfg Config) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("创建配置目录失败：%w", err)
	}
	data, err := json.MarshalIndent(cfg.Normalized(), "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	tmpPath := path + ".tmp"
	if err := os.WriteFile(tmpPath, data, 0o600); err != nil {
		return fmt.Errorf("写入 MCP 配置失败：%w", err)
	}
	if err := os.Rename(tmpPath, path); err != nil {
		_ = os.Remove(tmpPath)
		return fmt.Errorf("保存 MCP 配置失败：%w", err)
	}
	return nil
}

// GenerateToken 生成 32 字节随机 Token（Base64URL 编码）。
func GenerateToken() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("生成访问令牌失败：%w", err)
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}
