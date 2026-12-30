#!/usr/bin/env node
/**
 * 统一版本号管理脚本，同步前端与 Wails 构建配置。
 *
 * 用法：
 *   node tooling/bump-version.mjs                       # 交互模式：显示当前版本，询问是否更新
 *   node tooling/bump-version.mjs current               # 仅显示各文件版本与一致性状态
 *   node tooling/bump-version.mjs set <x.y.z>           # 将所有文件的版本号设为指定值
 *   node tooling/bump-version.mjs bump [major|minor|patch]   # 按 semver 级别递增（默认 patch）
 *
 * 覆盖文件：
 *   - package.json                        （根工作区）
 *   - frontend/package.json               （前端包）
 *   - build/config.yml                    （Wails info.version）
 *   - build/darwin/Info.plist             （macOS 发布版 Bundle 版本）
 *   - build/darwin/Info.dev.plist         （macOS 开发版 Bundle 版本）
 *   - build/windows/info.json             （Windows 文件/产品版本）
 *   - build/windows/wails.exe.manifest    （清单程序集版本）
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline/promises";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function plistVersionEntry(label, rel) {
  return {
    label,
    rel,
    read: (content) =>
      content.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/)?.[1] || null,
    write: (content, version) => {
      const shortRe = /(<key>CFBundleShortVersionString<\/key>\s*<string>)[^<]+(<\/string>)/;
      if (!shortRe.test(content)) {
        throw new Error(`未找到 ${label} 中的 CFBundleShortVersionString 字段`);
      }
      return content
        .replace(shortRe, `$1${version}$2`)
        .replace(/(<key>CFBundleVersion<\/key>\s*<string>)[^<]+(<\/string>)/, `$1${version}$2`);
    },
  };
}

const FILES = [
  {
    label: "package.json",
    rel: "package.json",
    read: (content) => JSON.parse(content).version || null,
    write: (content, version) => {
      const parsed = JSON.parse(content);
      parsed.version = version;
      return JSON.stringify(parsed, null, 2) + "\n";
    },
  },
  {
    label: "frontend/package.json",
    rel: "frontend/package.json",
    read: (content) => JSON.parse(content).version || null,
    write: (content, version) => {
      const parsed = JSON.parse(content);
      parsed.version = version;
      return JSON.stringify(parsed, null, 2) + "\n";
    },
  },
  {
    label: "build/config.yml",
    rel: "build/config.yml",
    read: (content) => content.match(/^ {2}version:\s*"([^"]+)"/m)?.[1] || null,
    write: (content, version) => {
      if (!/^ {2}version:\s*"[^"]+"/m.test(content)) {
        throw new Error("未找到 build/config.yml 中的 info.version 字段");
      }
      return content.replace(/^( {2}version:\s*")[^"]+(")/m, `$1${version}$2`);
    },
  },
  plistVersionEntry("build/darwin/Info.plist", "build/darwin/Info.plist"),
  plistVersionEntry("build/darwin/Info.dev.plist", "build/darwin/Info.dev.plist"),
  {
    label: "build/windows/info.json",
    rel: "build/windows/info.json",
    read: (content) => JSON.parse(content).fixed?.file_version || null,
    write: (content, version) => {
      const parsed = JSON.parse(content);
      parsed.fixed = { ...parsed.fixed, file_version: version };
      for (const locale of Object.keys(parsed.info || {})) {
        parsed.info[locale] = { ...parsed.info[locale], ProductVersion: version };
      }
      return JSON.stringify(parsed, null, "\t") + "\n";
    },
  },
  {
    label: "build/windows/wails.exe.manifest",
    rel: "build/windows/wails.exe.manifest",
    read: (content) => content.match(/<assemblyIdentity[^>]*type="win32"[^>]*version="([^"]+)"/)?.[1] || null,
    write: (content, version) => {
      const re = /(<assemblyIdentity[^>]*type="win32"[^>]*version=")[^"]+(")/;
      if (!re.test(content)) {
        throw new Error("未找到 wails.exe.manifest 中的 assemblyIdentity version");
      }
      return content.replace(re, `$1${version}$2`);
    },
  },
];

const SEMVER_RE = /^\d+\.\d+\.\d+(?:[-+].+)?$/;

function abs(rel) {
  return path.join(repoRoot, rel);
}

// ---------- 读取 ----------
function readCurrentVersions() {
  return FILES.map((f) => {
    const content = fs.readFileSync(abs(f.rel), "utf8");
    return { ...f, version: f.read(content) };
  });
}

// ---------- 写入 ----------
function applyVersion(version) {
  // 先在内存中完成全部转换与校验，再统一落盘，避免部分文件更新成功、部分失败。
  const updates = FILES.map((f) => ({
    file: f,
    content: f.write(fs.readFileSync(abs(f.rel), "utf8"), version),
  }));
  for (const u of updates) fs.writeFileSync(abs(u.file.rel), u.content, "utf8");
}

// ---------- semver 工具 ----------
function parseSemver(v) {
  const m = v.match(/^(\d+)\.(\d+)\.(\d+)([-+].+)?$/);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] || "",
  };
}

function bumpSemver(version, level = "patch") {
  const p = parseSemver(version);
  if (!p) throw new Error(`无法解析 semver：${version}`);
  if (level === "major") {
    p.major += 1;
    p.minor = 0;
    p.patch = 0;
  } else if (level === "minor") {
    p.minor += 1;
    p.patch = 0;
  } else if (level === "patch") {
    p.patch += 1;
  } else {
    throw new Error(`未知的递增级别：${level}（应为 major|minor|patch）`);
  }
  return `${p.major}.${p.minor}.${p.patch}`;
}

// ---------- 展示 ----------
function showVersions(rows) {
  const versions = rows.map((r) => r.version);
  const unique = [...new Set(versions)];
  const consistent = unique.length === 1 && versions[0] !== null;

  console.log("");
  console.log("当前各文件版本号：");
  for (const r of rows) {
    const mark = consistent ? "  " : "! ";
    console.log(`  ${mark}${r.label.padEnd(36)} ${r.version ?? "(缺失)"}`);
  }
  if (!consistent) {
    console.log("");
    console.log("  ⚠ 检测到版本号不一致（! 标记）。建议先统一后再构建。");
  }
  console.log("");
  return consistent;
}

// ---------- 交互 ----------
async function createRL() {
  return readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
}

async function ask(rl, question, defaultValue = "") {
  const answer = await rl.question(question);
  return answer.trim() || defaultValue;
}

async function interactivePrompt() {
  const rows = readCurrentVersions();
  const consistent = showVersions(rows);

  // 非 TTY 环境（如 CI / 管道）不交互，直接放行构建
  if (!process.stdin.isTTY) {
    if (!consistent) {
      console.log("  （非交互模式下跳过版本更新，请手动执行 bump-version 统一版本）");
    }
    return;
  }

  const rl = await createRL();
  try {
    const ans = await ask(rl, "是否更新版本号？(y/N) ", "n");
    if (!/^y$/i.test(ans)) {
      console.log("  跳过版本更新。");
      return;
    }

    const baseVersion = consistent ? rows[0].version : "0.0.0";
    const suggested =
      baseVersion && parseSemver(baseVersion) ? bumpSemver(baseVersion, "patch") : "0.1.0";
    const input = await ask(rl, `请输入新版本号（回车使用建议值 ${suggested}）：`, suggested);
    const newVersion = input.trim() || suggested;

    if (!SEMVER_RE.test(newVersion)) {
      console.error(`版本号格式不合法：${newVersion}（要求 x.y.z）`);
      process.exit(1);
    }

    applyVersion(newVersion);
    console.log("");
    console.log(`  ✓ 版本号已更新为 ${newVersion}`);
    for (const f of FILES) console.log(`      ${f.label}`);
    console.log("");
  } finally {
    rl.close();
  }
}

// ---------- 主入口 ----------
function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] || "prompt";

  if (cmd === "current") {
    showVersions(readCurrentVersions());
    return;
  }

  if (cmd === "set") {
    const version = args[1];
    if (!version || !SEMVER_RE.test(version)) {
      console.error("用法：node tooling/bump-version.mjs set <x.y.z>");
      process.exit(1);
    }
    applyVersion(version);
    console.log(`✓ 版本号已设置为 ${version}`);
    return;
  }

  if (cmd === "bump") {
    const level = args[1] || "patch";
    const rows = readCurrentVersions();
    const versions = rows.map((r) => r.version);
    if (new Set(versions).size !== 1 || versions[0] === null) {
      console.error("版本号不一致，无法递增。请先使用 set 统一版本。");
      showVersions(rows);
      process.exit(1);
    }
    const current = rows[0].version;
    const next = bumpSemver(current, level);
    applyVersion(next);
    console.log(`✓ ${current} → ${next} (${level})`);
    return;
  }

  if (cmd === "prompt") {
    interactivePrompt().catch((error) => {
      console.error("版本检查失败：", error.message);
      process.exit(1);
    });
    return;
  }

  console.error(`未知命令：${cmd}`);
  console.error("用法：bump-version.mjs [current|set <ver>|bump <level>|prompt]");
  process.exit(1);
}

main();
