package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

const (
	githubOwner               = "jinbo-pro"
	githubRepo                = "CodeDeploy"
	latestReleaseAPI          = "https://api.github.com/repos/" + githubOwner + "/" + githubRepo + "/releases/latest"
	releaseDownloadPathPrefix = "/" + githubOwner + "/" + githubRepo + "/releases/download/"
)

// UpdateService 负责检查并安装来自 GitHub Releases 的更新。
type UpdateService struct {
	getApp func() *application.App
}

func NewUpdateService(getApp func() *application.App) *UpdateService {
	return &UpdateService{getApp: getApp}
}

// UpdateInfo 描述一次更新检查的结果。
type UpdateInfo struct {
	CurrentVersion string `json:"currentVersion"`
	LatestVersion  string `json:"latestVersion"`
	HasUpdate      bool   `json:"hasUpdate"`
	ReleaseName    string `json:"releaseName"`
	ReleaseNotes   string `json:"releaseNotes"`
	PublishedAt    string `json:"publishedAt"`
	ReleaseURL     string `json:"releaseUrl"`
	AssetName      string `json:"assetName"`
	AssetSize      int64  `json:"assetSize"`
	DownloadURL    string `json:"downloadUrl"`
	InstallType    string `json:"installType"`
}

type githubRelease struct {
	TagName     string        `json:"tag_name"`
	Name        string        `json:"name"`
	Body        string        `json:"body"`
	PublishedAt string        `json:"published_at"`
	HTMLURL     string        `json:"html_url"`
	Assets      []githubAsset `json:"assets"`
}

type githubAsset struct {
	Name               string `json:"name"`
	Size               int64  `json:"size"`
	BrowserDownloadURL string `json:"browser_download_url"`
}

// CheckUpdate 请求 GitHub 最新 Release 并与当前版本比较。
func (s *UpdateService) CheckUpdate(currentVersion string) (UpdateInfo, error) {
	current := normalizeVersion(currentVersion)
	info := UpdateInfo{CurrentVersion: current}

	release, err := fetchLatestRelease()
	if err != nil {
		return info, err
	}
	latest := normalizeVersion(release.TagName)
	if latest == "" {
		return info, errors.New("最新 Release 缺少版本号")
	}
	info.LatestVersion = latest
	info.ReleaseName = release.Name
	if info.ReleaseName == "" {
		info.ReleaseName = release.TagName
	}
	info.ReleaseNotes = release.Body
	info.PublishedAt = release.PublishedAt
	info.ReleaseURL = release.HTMLURL
	info.HasUpdate = compareVersions(latest, current) > 0

	if info.HasUpdate {
		if asset, installType, ok := selectUpdateAsset(release.Assets); ok {
			info.AssetName = asset.Name
			info.AssetSize = asset.Size
			info.DownloadURL = asset.BrowserDownloadURL
			info.InstallType = installType
		}
	}
	return info, nil
}

// DownloadAndInstall 下载适配当前平台的安装包并启动安装，随后应用会自动退出。
func (s *UpdateService) DownloadAndInstall(downloadURL, assetName string) (string, error) {
	if err := validateDownloadURL(downloadURL); err != nil {
		return "", err
	}
	safeName := filepath.Base(strings.TrimSpace(assetName))
	if safeName == "" || safeName == "." || safeName == string(filepath.Separator) {
		return "", errors.New("更新安装包名称无效")
	}
	if err := validateAssetForPlatform(safeName); err != nil {
		return "", err
	}

	tempDir, err := os.MkdirTemp("", "codedeploy-update-*")
	if err != nil {
		return "", fmt.Errorf("创建临时目录失败：%w", err)
	}
	if runtime.GOOS == "darwin" {
		defer os.RemoveAll(tempDir)
	}
	dest := filepath.Join(tempDir, safeName)
	if err := downloadFile(downloadURL, dest); err != nil {
		return "", err
	}

	message, err := installUpdate(dest, safeName)
	if err != nil {
		return "", err
	}

	// 给安装器/新实例留出启动时间，然后退出当前应用。
	go func() {
		time.Sleep(1500 * time.Millisecond)
		if s.getApp == nil {
			return
		}
		if app := s.getApp(); app != nil {
			app.Quit()
		}
	}()

	return message, nil
}

func fetchLatestRelease() (githubRelease, error) {
	var release githubRelease
	client := &http.Client{Timeout: 20 * time.Second}
	req, err := http.NewRequest(http.MethodGet, latestReleaseAPI, nil)
	if err != nil {
		return release, fmt.Errorf("创建更新检查请求失败：%w", err)
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "CodeDeploy-Updater")

	resp, err := client.Do(req)
	if err != nil {
		return release, fmt.Errorf("连接 GitHub 失败：%w", err)
	}
	defer resp.Body.Close()

	switch resp.StatusCode {
	case http.StatusOK:
	case http.StatusNotFound:
		return release, errors.New("GitHub 仓库暂未发布任何版本")
	case http.StatusForbidden, http.StatusTooManyRequests:
		return release, errors.New("GitHub API 请求过于频繁，请稍后再试")
	default:
		return release, fmt.Errorf("获取最新版本失败（HTTP %d）", resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return release, fmt.Errorf("读取 GitHub 响应失败：%w", err)
	}
	if err := json.Unmarshal(body, &release); err != nil {
		return release, fmt.Errorf("解析 GitHub Release 数据失败：%w", err)
	}
	return release, nil
}

func selectUpdateAsset(assets []githubAsset) (githubAsset, string, bool) {
	switch runtime.GOOS {
	case "windows":
		for _, asset := range assets {
			lower := strings.ToLower(asset.Name)
			if strings.HasSuffix(lower, ".exe") && strings.Contains(lower, "installer") {
				return asset, "windows-installer", true
			}
		}
	case "darwin":
		for _, asset := range assets {
			lower := strings.ToLower(asset.Name)
			if strings.HasSuffix(lower, ".zip") {
				return asset, "macos-zip", true
			}
		}
	}
	return githubAsset{}, "", false
}

func validateAssetForPlatform(assetName string) error {
	lower := strings.ToLower(assetName)
	switch runtime.GOOS {
	case "windows":
		if !strings.HasSuffix(lower, ".exe") || !strings.Contains(lower, "installer") {
			return errors.New("当前平台仅支持安装包格式的更新")
		}
	case "darwin":
		if !strings.HasSuffix(lower, ".zip") {
			return errors.New("当前平台仅支持 zip 格式的更新包")
		}
	default:
		return errors.New("当前平台暂不支持自动更新")
	}
	return nil
}

func validateDownloadURL(raw string) error {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return errors.New("更新下载地址无效")
	}
	if !strings.EqualFold(parsed.Scheme, "https") || !strings.EqualFold(parsed.Host, "github.com") {
		return errors.New("不支持的更新下载地址")
	}
	if !strings.HasPrefix(parsed.Path, releaseDownloadPathPrefix) {
		return errors.New("不支持的更新下载地址")
	}
	return nil
}

func downloadFile(downloadURL, dest string) error {
	client := &http.Client{Timeout: 30 * time.Minute}
	req, err := http.NewRequest(http.MethodGet, downloadURL, nil)
	if err != nil {
		return fmt.Errorf("创建下载请求失败：%w", err)
	}
	req.Header.Set("User-Agent", "CodeDeploy-Updater")

	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("下载更新失败：%w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("下载更新失败（HTTP %d）", resp.StatusCode)
	}

	out, err := os.Create(dest)
	if err != nil {
		return fmt.Errorf("创建更新文件失败：%w", err)
	}
	_, copyErr := io.Copy(out, resp.Body)
	closeErr := out.Close()
	if copyErr != nil {
		return fmt.Errorf("写入更新文件失败：%w", copyErr)
	}
	if closeErr != nil {
		return fmt.Errorf("保存更新文件失败：%w", closeErr)
	}
	return nil
}

func normalizeVersion(v string) string {
	v = strings.TrimSpace(v)
	v = strings.TrimPrefix(v, "v")
	v = strings.TrimPrefix(v, "V")
	return v
}

func parseVersionCore(v string) []int {
	v = normalizeVersion(v)
	if idx := strings.IndexAny(v, "-+"); idx >= 0 {
		v = v[:idx]
	}
	parts := strings.Split(v, ".")
	nums := make([]int, len(parts))
	for i, part := range parts {
		n, err := strconv.Atoi(strings.TrimSpace(part))
		if err != nil {
			nums[i] = 0
		} else {
			nums[i] = n
		}
	}
	return nums
}

func isPrereleaseVersion(v string) bool {
	v = normalizeVersion(v)
	if idx := strings.Index(v, "+"); idx >= 0 {
		v = v[:idx]
	}
	return strings.Contains(v, "-")
}

// compareVersions 比较两个版本号：a > b 返回 1，a < b 返回 -1，相等返回 0。
func compareVersions(a, b string) int {
	av := parseVersionCore(a)
	bv := parseVersionCore(b)
	length := len(av)
	if len(bv) > length {
		length = len(bv)
	}
	for i := 0; i < length; i++ {
		var x, y int
		if i < len(av) {
			x = av[i]
		}
		if i < len(bv) {
			y = bv[i]
		}
		if x > y {
			return 1
		}
		if x < y {
			return -1
		}
	}
	aPre := isPrereleaseVersion(a)
	bPre := isPrereleaseVersion(b)
	if aPre && !bPre {
		return -1
	}
	if !aPre && bPre {
		return 1
	}
	return 0
}
