export function formatDuration(ms?: number): string {
  if (ms === undefined || ms === null || Number.isNaN(ms)) return "-";
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  const totalSeconds = ms / 1000;
  if (totalSeconds < 60) return `${totalSeconds.toFixed(1)}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.round(totalSeconds % 60);
  if (minutes < 60) return `${minutes}分${seconds}秒`;
  const hours = Math.floor(minutes / 60);
  return `${hours}小时${minutes % 60}分`;
}

export function formatTime(ts?: number): string {
  if (!ts) return "-";
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatClock(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number, len = 2) => String(n).padStart(len, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

export function formatBytes(size?: number): string {
  if (!size || size <= 0) return "0 B";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(2)} MB`;
}

export function basename(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

export function statusLabel(status?: string): string {
  switch (status) {
    case "pending":
      return "排队中";
    case "running":
      return "运行中";
    case "success":
      return "成功";
    case "failed":
      return "失败";
    case "canceled":
      return "已取消";
    default:
      return "未运行";
  }
}

export function statusColor(status?: string): string {
  switch (status) {
    case "success":
      return "green";
    case "failed":
      return "red";
    case "canceled":
      return "orange";
    case "running":
      return "blue";
    case "pending":
      return "default";
    default:
      return "default";
  }
}

export function modeLabel(mode?: string): string {
  if (mode === "serial") return "串行";
  if (mode === "parallel") return "并行";
  return "单任务";
}

export function stepLabel(step?: string): string {
  switch (step) {
    case "prepare":
      return "准备";
    case "build":
      return "构建";
    case "archive":
      return "打包";
    case "validate":
      return "校验产物";
    case "local-backup":
      return "本地备份";
    case "connect":
      return "连接服务器";
    case "remote-backup":
      return "远程备份";
    case "upload":
      return "上传";
    case "extract":
      return "解压";
    case "restart":
      return "重启服务";
    default:
      if (step?.startsWith("hook:")) return `钩子 ${step.slice(5)}`;
      return step || "-";
  }
}
