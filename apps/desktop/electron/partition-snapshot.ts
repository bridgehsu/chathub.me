/**
 * Chromium persist partition 打包 / 恢复。
 * 对齐 demo-workspace/example/electron/partition.cjs：
 * - 只排除缓存与进程锁，保留 IndexedDB 的 MANIFEST/CURRENT/.ldb/.log
 * - 先复制到临时目录再 tar，避免活目录被占用导致缺文件
 * - 恢复必须在 session.fromPartition 之前完成
 */
import fs from "fs";
import os from "os";
import path from "path";
import * as tar from "tar";
import { app, session } from "electron";

const CACHE_DIR_RE =
  /^(Cache|Code Cache|GPUCache|DawnCache|DawnGraphiteCache|GrShaderCache|GraphiteDawnCache)(\/|$)/i;
const LOCK_FILE_RE = /(^|\/)(LOCK|SingletonCookie|SingletonLock|SingletonSocket)$/i;

/** 只跳过缓存与进程锁 / .tmp；IndexedDB 的 MANIFEST/CURRENT/.ldb 必须保留。 */
export function isPartitionEntrySkippable(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, "/").replace(/^\.\//, "");
  if (CACHE_DIR_RE.test(normalized)) return true;
  if (LOCK_FILE_RE.test(normalized)) return true;
  if (/\.tmp$/i.test(normalized)) return true;
  return false;
}

export function partitionStoragePath(partition: string): string | null {
  // persist:<name> 的磁盘目录固定在 userData/Partitions/<name>。
  // 不要在恢复前调用 session.fromPartition：Electron 会缓存空 Session。
  const name = partition.startsWith("persist:") ? partition.slice("persist:".length) : "";
  return name ? path.join(app.getPath("userData"), "Partitions", name) : null;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function copyPartitionTree(src: string, dest: string, relBase = ""): void {
  fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const relNorm = rel.replace(/\\/g, "/");
    if (entry.isDirectory()) {
      if (isPartitionEntrySkippable(`${relNorm}/`)) continue;
      copyPartitionTree(from, to, relNorm);
      continue;
    }
    if (!entry.isFile()) continue;
    if (isPartitionEntrySkippable(relNorm)) continue;
    try {
      fs.copyFileSync(from, to);
    } catch (error) {
      // IndexedDB 是登录态核心：复制失败必须中断（对齐 example，禁止静默跳过）。
      if (/^IndexedDB(\/|$)/i.test(relNorm)) {
        const detail = error instanceof Error ? error.message : "copy_failed";
        throw new Error(`indexeddb_copy_failed:${detail}`);
      }
      // 其它被占用文件可跳过
    }
  }
}

export type PackPartitionResult = { file: string; bytes: number; tmpRoot: string };

export type EnvBundleMeta = {
  version: number;
  kind: "wa-session-env";
  exportedAt: string;
  session: {
    name?: string;
    accountEnvId?: string;
    originalPartition?: string;
  };
  proxy?: Record<string, unknown> | null;
};

/**
 * 将 partition 目录打包为 .tgz（调用方负责删除 tmpRoot）。
 * 建议在关闭/隐藏对应 WebContentsView 后调用，便于 LevelDB 释放。
 * @param opts.flush 默认 true；导出流程已 flush+destroy 后应传 false，避免再次 fromPartition 抢锁。
 */
export async function packPartitionSnapshot(
  partition: string,
  opts?: { flush?: boolean }
): Promise<PackPartitionResult> {
  const storage = partitionStoragePath(partition);
  if (!storage) throw new Error("partition_path_unavailable");
  if (!fs.existsSync(storage)) throw new Error("partition_not_created");

  if (opts?.flush !== false) {
    try {
      await session.fromPartition(partition).flushStorageData();
    } catch {
      /* ignore */
    }
    // 给 Chromium 一点时间把 IndexedDB 落盘
    await sleep(400);
  }

  const indexedDb = path.join(storage, "IndexedDB");
  if (!fs.existsSync(indexedDb)) {
    throw new Error("indexeddb_missing_login_required");
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hx-partition-export-"));
  const tmpCopy = path.join(tmpRoot, "data");
  const file = path.join(tmpRoot, "snapshot.tgz");

  try {
    copyPartitionTree(storage, tmpCopy);

    const copiedIdb = path.join(tmpCopy, "IndexedDB");
    if (!fs.existsSync(copiedIdb) || fs.readdirSync(copiedIdb).length === 0) {
      throw new Error("indexeddb_copy_incomplete");
    }

    await tar.c(
      {
        gzip: true,
        file,
        cwd: tmpCopy,
        portable: true
      },
      ["."]
    );

    const bytes = fs.statSync(file).size;
    if (bytes < 1024) throw new Error("archive_too_small");
    return { file, bytes, tmpRoot };
  } catch (error) {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    throw error;
  }
}

/**
 * 对齐 example/env-bundle.cjs exportEnvBundle：
 * meta.json + fingerprint.json + partition/**
 * 调用方负责删除返回的 tmpRoot（若 destFile 已写出则可在 finally 清理）。
 */
export async function packEnvBundle(
  partition: string,
  destFile: string,
  opts: {
    fingerprint?: Record<string, unknown> | null;
    proxy?: Record<string, unknown> | null;
    sessionName?: string;
    accountEnvId?: string;
  }
): Promise<{ bytes: number; partitionBytes: number }> {
  const packed = await packPartitionSnapshot(partition, { flush: false });
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hx-env-bundle-"));
  const staging = path.join(tmpRoot, "bundle");
  const partitionDir = path.join(staging, "partition");
  fs.mkdirSync(partitionDir, { recursive: true });

  try {
    await tar.x({ file: packed.file, cwd: partitionDir, strict: true });

    const meta: EnvBundleMeta = {
      version: 1,
      kind: "wa-session-env",
      exportedAt: new Date().toISOString(),
      session: {
        name: opts.sessionName || undefined,
        accountEnvId: opts.accountEnvId || undefined,
        originalPartition: partition
      },
      ...(opts.proxy ? { proxy: opts.proxy } : {})
    };
    fs.writeFileSync(path.join(staging, "meta.json"), JSON.stringify(meta, null, 2), "utf8");
    fs.writeFileSync(
      path.join(staging, "fingerprint.json"),
      JSON.stringify(opts.fingerprint ?? {}, null, 2),
      "utf8"
    );

    fs.mkdirSync(path.dirname(destFile), { recursive: true });
    await tar.c(
      {
        gzip: true,
        file: destFile,
        cwd: staging,
        portable: true
      },
      ["."]
    );

    const bytes = fs.statSync(destFile).size;
    if (bytes < 1024) throw new Error("archive_too_small");
    return { bytes, partitionBytes: packed.bytes };
  } finally {
    try {
      fs.rmSync(packed.tmpRoot, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

/** 将 .tgz 解压到 partition 目录（不得先调用 session.fromPartition）。 */
export async function extractPartitionSnapshot(partition: string, sourceFile: string): Promise<void> {
  const storage = partitionStoragePath(partition);
  if (!storage) throw new Error("partition_path_unavailable");
  if (!sourceFile || !fs.existsSync(sourceFile)) throw new Error("snapshot_file_missing");

  // 先解压到临时目录并校验 IndexedDB，再替换目标，避免校验失败时已 rmSync 毁掉本机登录态。
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hx-partition-extract-"));
  const staging = path.join(tmpRoot, "data");
  fs.mkdirSync(staging, { recursive: true });
  try {
    await tar.x({
      file: sourceFile,
      cwd: staging,
      strict: true
    });
    const indexedDb = path.join(staging, "IndexedDB");
    if (!fs.existsSync(indexedDb) || fs.readdirSync(indexedDb).length === 0) {
      throw new Error("snapshot_missing_indexeddb");
    }
    fs.rmSync(storage, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(storage), { recursive: true });
    try {
      fs.renameSync(staging, storage);
    } catch {
      fs.cpSync(staging, storage, { recursive: true });
    }
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

export function partitionIndexedDbBytes(partition: string): number {
  const storage = partitionStoragePath(partition);
  if (!storage) return 0;
  const indexedDb = path.join(storage, "IndexedDB");
  if (!fs.existsSync(indexedDb)) return 0;
  let total = 0;
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {
          /* ignore */
        }
      }
    }
  };
  walk(indexedDb);
  return total;
}

export type ImportPartitionResult = {
  format: "partition-only" | "env-bundle";
  fingerprint: Record<string, unknown> | null;
  proxy: Record<string, unknown> | null;
  path: string;
  partition: string;
  idb_bytes: number;
};

/**
 * 仅解析环境包内容（不写入 partition）：供「新增会话 → 从环境包恢复」先读指纹/代理。
 */
export async function peekEnvBundleArchive(sourceFile: string): Promise<{
  format: "partition-only" | "env-bundle";
  fingerprint: Record<string, unknown> | null;
  proxy: Record<string, unknown> | null;
}> {
  if (!sourceFile || !fs.existsSync(sourceFile)) throw new Error("snapshot_file_missing");

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hx-env-peek-"));
  const extractDir = path.join(tmpRoot, "extract");
  fs.mkdirSync(extractDir, { recursive: true });

  try {
    await tar.x({ file: sourceFile, cwd: extractDir, strict: true });

    const bundlePartition = path.join(extractDir, "partition");
    const fingerprintFile = path.join(extractDir, "fingerprint.json");
    const metaFile = path.join(extractDir, "meta.json");
    const isEnvBundle = fs.existsSync(bundlePartition) && fs.existsSync(fingerprintFile);

    let fingerprint: Record<string, unknown> | null = null;
    let proxy: Record<string, unknown> | null = null;
    if (isEnvBundle) {
      try {
        fingerprint = JSON.parse(fs.readFileSync(fingerprintFile, "utf8")) as Record<string, unknown>;
      } catch {
        fingerprint = null;
      }
      try {
        const meta = JSON.parse(fs.readFileSync(metaFile, "utf8")) as { proxy?: Record<string, unknown> };
        if (meta?.proxy && typeof meta.proxy === "object") proxy = meta.proxy;
      } catch {
        proxy = null;
      }
    }

    return {
      format: isEnvBundle ? "env-bundle" : "partition-only",
      fingerprint,
      proxy
    };
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

/**
 * 对齐 example/env-bundle.cjs importEnvBundle：
 * - 新版环境包：fingerprint.json + partition/**
 * - 旧版/HX 导出：纯 partition tgz
 * 解压前勿 session.fromPartition。
 */
export async function importPartitionFromArchive(
  partition: string,
  sourceFile: string
): Promise<ImportPartitionResult> {
  const storage = partitionStoragePath(partition);
  if (!storage) throw new Error("partition_path_unavailable");
  if (!sourceFile || !fs.existsSync(sourceFile)) throw new Error("snapshot_file_missing");

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hx-partition-import-"));
  const extractDir = path.join(tmpRoot, "extract");
  fs.mkdirSync(extractDir, { recursive: true });

  try {
    await tar.x({ file: sourceFile, cwd: extractDir, strict: true });

    const bundlePartition = path.join(extractDir, "partition");
    const fingerprintFile = path.join(extractDir, "fingerprint.json");
    const metaFile = path.join(extractDir, "meta.json");
    const isEnvBundle = fs.existsSync(bundlePartition) && fs.existsSync(fingerprintFile);

    fs.rmSync(storage, { recursive: true, force: true });
    if (isEnvBundle) {
      fs.cpSync(bundlePartition, storage, { recursive: true });
    } else {
      fs.cpSync(extractDir, storage, { recursive: true });
    }

    const indexedDb = path.join(storage, "IndexedDB");
    if (!fs.existsSync(indexedDb)) {
      throw new Error("snapshot_missing_indexeddb");
    }
    // 直接按落盘目录计量，避免 partition 字符串解析差异导致误报 0。
    let idbBytes = 0;
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile()) {
          try {
            idbBytes += fs.statSync(full).size;
          } catch {
            /* ignore */
          }
        }
      }
    };
    walk(indexedDb);
    if (idbBytes < 1024) {
      throw new Error(`indexeddb_too_small_after_import_${idbBytes}`);
    }

    let fingerprint: Record<string, unknown> | null = null;
    let proxy: Record<string, unknown> | null = null;
    if (isEnvBundle) {
      try {
        fingerprint = JSON.parse(fs.readFileSync(fingerprintFile, "utf8")) as Record<string, unknown>;
      } catch {
        fingerprint = null;
      }
      try {
        const meta = JSON.parse(fs.readFileSync(metaFile, "utf8")) as { proxy?: Record<string, unknown> };
        if (meta?.proxy && typeof meta.proxy === "object") proxy = meta.proxy;
      } catch {
        proxy = null;
      }
    }

    return {
      format: isEnvBundle ? "env-bundle" : "partition-only",
      fingerprint,
      proxy,
      path: storage,
      partition,
      idb_bytes: idbBytes
    };
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

/**
 * 删除本机 partition（对齐 example/main.cjs sessions:delete）：
 * clearStorageData 失败不阻断；最终强制 rmSync 磁盘目录。
 */
export async function purgePartitionStorage(partition: string): Promise<{ cleared: boolean; removed: boolean; path: string | null }> {
  const storage = partitionStoragePath(partition);
  let cleared = false;
  try {
    const ses = session.fromPartition(partition);
    await ses.clearStorageData();
    try {
      await ses.clearCache();
    } catch {
      /* ignore */
    }
    cleared = true;
  } catch {
    /* 对齐 example：忽略 Session 清理失败，继续删盘 */
  }

  let removed = false;
  if (storage) {
    try {
      fs.rmSync(storage, { recursive: true, force: true });
      removed = !fs.existsSync(storage);
    } catch {
      removed = false;
    }
  }
  return { cleared, removed, path: storage };
}
