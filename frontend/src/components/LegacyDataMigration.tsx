/**
 * [LEGACY-MIGRATION] 旧版 IndexedDB → SQLite 数据迁移（临时功能）
 *
 * 标记：后续版本代码优化时，整体删除本文件并移除 SettingsPage 中的引用及 idb 依赖。
 */
import { useState } from "react";
import { Database } from "lucide-react";
import { toast } from "sonner";
import { Button } from "./ui/button";
import { confirm } from "./ui/confirm";
import * as bridge from "../services/bridge";
import { useDataStore } from "../stores/dataStore";

const LEGACY_DB_NAME = "codedeploy";
const LEGACY_STORES = ["projects", "tasks", "servers"] as const;

interface LegacyData {
  projects: unknown[];
  tasks: unknown[];
  servers: unknown[];
}

interface LegacyImportSummary {
  projects: number;
  tasks: number;
  servers: number;
}

function openLegacyDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(LEGACY_DB_NAME);
    } catch {
      resolve(null);
      return;
    }
    let aborted = false;
    request.onupgradeneeded = () => {
      // 旧库不存在时 open 会创建一个空库，直接中止升级并视为没有旧数据。
      aborted = true;
      request.transaction?.abort();
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      if (aborted) {
        resolve(null);
      } else {
        reject(request.error ?? new Error("打开旧版 IndexedDB 失败"));
      }
    };
  });
}

function readLegacyStore<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  if (!db.objectStoreNames.contains(storeName)) return Promise.resolve([]);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const request = tx.objectStore(storeName).getAll();
    request.onsuccess = () => resolve((request.result as T[]) ?? []);
    request.onerror = () => reject(request.error ?? new Error(`读取旧数据表 ${storeName} 失败`));
  });
}

async function readLegacyData(): Promise<LegacyData | null> {
  const db = await openLegacyDatabase();
  if (!db) return null;
  try {
    if (db.objectStoreNames.length === 0) return null;
    const [projects, tasks, servers] = await Promise.all(
      LEGACY_STORES.map((name) => readLegacyStore<unknown>(db, name)),
    );
    return { projects, tasks, servers };
  } finally {
    db.close();
  }
}

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error(`删除 IndexedDB ${name} 失败`));
    request.onblocked = () => resolve();
  });
}

async function deleteAllLegacyDatabases(): Promise<void> {
  const names = new Set<string>([LEGACY_DB_NAME]);
  if (typeof indexedDB.databases === "function") {
    try {
      const databases = await indexedDB.databases();
      for (const item of databases) {
        if (item.name) names.add(item.name);
      }
    } catch {
      // 无法枚举时至少删除旧版数据库。
    }
  }
  for (const name of names) {
    await deleteDatabase(name);
  }
}

export default function LegacyDataMigration() {
  const [migrating, setMigrating] = useState(false);

  const handleMigrate = async () => {
    if (migrating) return;
    setMigrating(true);
    let legacy: LegacyData | null;
    try {
      legacy = await readLegacyData();
    } catch (error) {
      setMigrating(false);
      toast.error(`读取旧版数据失败：${bridge.errorMessage(error)}`);
      return;
    }
    setMigrating(false);

    const total = legacy ? legacy.projects.length + legacy.tasks.length + legacy.servers.length : 0;
    if (!legacy || total === 0) {
      try {
        await deleteAllLegacyDatabases();
      } catch {
        // 清理空库失败不影响提示。
      }
      toast.info("没有旧数据了");
      return;
    }

    const { projects, tasks, servers } = legacy;
    confirm({
      title: "数据迁移",
      content: `将把旧版 IndexedDB 中的 ${projects.length} 个项目、${tasks.length} 个任务、${servers.length} 台服务器写入 SQLite，其他旧数据不处理。迁移完成后会删除 IndexedDB 所有数据库且不可恢复，是否继续？`,
      okText: "开始迁移",
      onOk: async () => {
        try {
          const summary = JSON.parse(
            await bridge.dataImportLegacy(
              JSON.stringify(projects),
              JSON.stringify(tasks),
              JSON.stringify(servers),
            ),
          ) as LegacyImportSummary;
          await deleteAllLegacyDatabases();
          await useDataStore.getState().loadAll();
          toast.success(
            `迁移完成：项目 ${summary.projects} 个、任务 ${summary.tasks} 个、服务器 ${summary.servers} 台，已清空 IndexedDB`,
          );
        } catch (error) {
          toast.error(`数据迁移失败：${bridge.errorMessage(error)}`);
        }
      },
    });
  };

  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
      <div>
        <div className="text-[13.5px] font-medium text-foreground">数据迁移</div>
        <div className="mt-0.5 text-[12.5px] text-muted-foreground">
          将旧版 IndexedDB 中的项目、任务、服务器迁移到 SQLite，其他旧数据不处理；迁移完成后清空 IndexedDB 所有数据库。
        </div>
      </div>
      <Button variant="outline" loading={migrating} onClick={handleMigrate}>
        <Database className="size-4" />
        数据迁移
      </Button>
    </div>
  );
}
