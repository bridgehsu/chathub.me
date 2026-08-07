/**
 * Partition 快照共享基础设施（路径 / 复制 / tar 辅助）。
 * 平台规则在 partition-snapshot-wa.ts / partition-snapshot-tg.ts，勿在此写 WA/TG 分叉校验。
 */
import fs from "fs";
import os from "os";
import path from "path";
import * as tar from "tar";
import { app, session } from "electron";

const CACHE_DIR_RE =
  /^(Cache|Code Cache|GPUCache|DawnCache|DawnGraphiteCache|GrShaderCache|GraphiteDawnCache)(\/|$)/i;
const LOCK_FILE_RE = /(^|\/)(LOCK|SingletonCookie|SingletonLock|SingletonSocket)$/i;

/** 复制失败时是否必须中断（由 WA/TG 各自传入）。 */
export type PartitionCopyFailPredicate = (relativePath: string) => boolean;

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

export type PackEnvBundleOpts = {
  fingerprint?: Record<string, unknown> | null;
  proxy?: Record<string, unknown> | null;
  sessionName?: string;
  accountEnvId?: string;
};

export type ImportPartitionResult = {
  format: "partition-only" | "env-bundle";
  fingerprint: Record<string, unknown> | null;
  proxy: Record<string, unknown> | null;
  path: string;
  partition: string;
  idb_bytes: number;
};

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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

export function measureIndexedDbBytes(indexedDb: string): number {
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
  return idbBytes;
}

export function partitionIndexedDbBytes(partition: string): number {
  const storage = partitionStoragePath(partition);
  if (!storage) return 0;
  const indexedDb = path.join(storage, "IndexedDB");
  if (!fs.existsSync(indexedDb)) return 0;
  return measureIndexedDbBytes(indexedDb);
}

export function copyPartitionTree(
  src: string,
  dest: string,
  mustFailOnCopyError: PartitionCopyFailPredicate,
  relBase = ""
): void {
  fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const relNorm = rel.replace(/\\/g, "/");
    if (entry.isDirectory()) {
      if (isPartitionEntrySkippable(`${relNorm}/`)) continue;
      copyPartitionTree(from, to, mustFailOnCopyError, relNorm);
      continue;
    }
    if (!entry.isFile()) continue;
    if (isPartitionEntrySkippable(relNorm)) continue;
    try {
      fs.copyFileSync(from, to);
    } catch (error) {
      if (mustFailOnCopyError(relNorm)) {
        const detail = error instanceof Error ? error.message : "copy_failed";
        throw new Error(`partition_copy_failed:${relNorm}:${detail}`);
      }
    }
  }
}

export function assertPackedIndexedDb(tmpCopy: string): void {
  const copiedIdb = path.join(tmpCopy, "IndexedDB");
  if (!fs.existsSync(copiedIdb) || fs.readdirSync(copiedIdb).length === 0) {
    throw new Error("indexeddb_copy_incomplete");
  }
}

/** 打包/导入后返回 IndexedDB 字节数，便于和整包体积区分（整包常含 Local Storage 等）。 */
export function measurePartitionIndexedDbBytesFromStorage(storage: string): number {
  const indexedDb = path.join(storage, "IndexedDB");
  if (!fs.existsSync(indexedDb)) return 0;
  return measureIndexedDbBytes(indexedDb);
}

/** WA：目录名需含 whatsapp，避免空壳 IndexedDB 被当成已登录。 */
export function assertWhatsAppIndexedDbPresent(storageOrTmpCopy: string): void {
  const indexedDb = path.join(storageOrTmpCopy, "IndexedDB");
  if (!fs.existsSync(indexedDb)) throw new Error("indexeddb_missing_login_required");
  let found = false;
  for (const name of fs.readdirSync(indexedDb)) {
    if (/whatsapp/i.test(name)) {
      found = true;
      break;
    }
  }
  if (!found) throw new Error("whatsapp_indexeddb_missing");
  const bytes = measureIndexedDbBytes(indexedDb);
  // 本机实测：已扫码会话 IDB 常在数百 KB～数 MB；纯空壳往往更小。
  if (bytes < 64 * 1024) throw new Error(`whatsapp_indexeddb_too_small_${bytes}`);
}

export async function packPartitionSnapshotCore(
  partition: string,
  opts: {
    flush?: boolean;
    mustFailOnCopyError: PartitionCopyFailPredicate;
    afterCopyAssert?: (tmpCopy: string) => void;
  }
): Promise<PackPartitionResult> {
  const storage = partitionStoragePath(partition);
  if (!storage) throw new Error("partition_path_unavailable");
  if (!fs.existsSync(storage)) throw new Error("partition_not_created");

  if (opts.flush !== false) {
    try {
      await session.fromPartition(partition).flushStorageData();
    } catch {
      /* ignore */
    }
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
    copyPartitionTree(storage, tmpCopy, opts.mustFailOnCopyError);
    assertPackedIndexedDb(tmpCopy);
    opts.afterCopyAssert?.(tmpCopy);

    await tar.c({ gzip: true, file, cwd: tmpCopy, portable: true }, ["."]);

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

export async function packEnvBundleCore(
  partition: string,
  destFile: string,
  opts: PackEnvBundleOpts,
  packPartition: (partition: string) => Promise<PackPartitionResult>
): Promise<{ bytes: number; partitionBytes: number; idbBytes: number }> {
  const packed = await packPartition(partition);
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hx-env-bundle-"));
  const staging = path.join(tmpRoot, "bundle");
  const partitionDir = path.join(staging, "partition");
  fs.mkdirSync(partitionDir, { recursive: true });

  try {
    await tar.x({ file: packed.file, cwd: partitionDir, strict: true });
    const idbBytes = measurePartitionIndexedDbBytesFromStorage(partitionDir);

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
    await tar.c({ gzip: true, file: destFile, cwd: staging, portable: true }, ["."]);

    const bytes = fs.statSync(destFile).size;
    if (bytes < 1024) throw new Error("archive_too_small");
    return { bytes, partitionBytes: packed.bytes, idbBytes };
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

export async function importPartitionFromArchiveCore(
  partition: string,
  sourceFile: string,
  afterImportAssert?: (storage: string) => void,
  opts?: { skipIdbCheck?: boolean }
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
    const idbBytes = fs.existsSync(indexedDb) ? measureIndexedDbBytes(indexedDb) : 0;
    // TG 登录态存在 Local Storage（auth_key），IDB 可能很小；skipIdbCheck=true 时跳过，
    // 由 afterImportAssert 负责验证登录态（assertTelegramImportedAuth）。
    if (!opts?.skipIdbCheck) {
      if (!fs.existsSync(indexedDb)) throw new Error("snapshot_missing_indexeddb");
      if (idbBytes < 1024) throw new Error(`indexeddb_too_small_after_import_${idbBytes}`);
    }
    afterImportAssert?.(storage);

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

/** 将 .tgz 解压到 partition 目录（不得先调用 session.fromPartition）。 */
export async function extractPartitionSnapshot(partition: string, sourceFile: string): Promise<void> {
  const storage = partitionStoragePath(partition);
  if (!storage) throw new Error("partition_path_unavailable");
  if (!sourceFile || !fs.existsSync(sourceFile)) throw new Error("snapshot_file_missing");

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hx-partition-extract-"));
  const staging = path.join(tmpRoot, "data");
  fs.mkdirSync(staging, { recursive: true });
  try {
    await tar.x({ file: sourceFile, cwd: staging, strict: true });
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

/** 仅解析环境包内容（不写入 partition）。 */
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

/** 删除本机 partition。 */
export async function purgePartitionStorage(
  partition: string
): Promise<{ cleared: boolean; removed: boolean; path: string | null }> {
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
