/**
 * Telegram partition 打包 / 恢复。
 * 规则：IndexedDB + Local Storage（account1 / dc*_auth_key）；Cookies / Network 复制失败也硬中断。
 * 与 WA 文件完全隔离，改这里不得影响 WhatsApp。
 */
import fs from "fs";
import path from "path";
import {
  importPartitionFromArchiveCore,
  packEnvBundleCore,
  packPartitionSnapshotCore,
  partitionStoragePath,
  type ImportPartitionResult,
  type PackEnvBundleOpts,
  type PackPartitionResult
} from "./partition-snapshot-core.js";

/** TG Web 登录关键：Local Storage 中需能扫到 auth_key。 */
function telegramLocalStorageHasAuthKey(localStorageDir: string): boolean {
  const needle = Buffer.from("auth_key");
  const walk = (dir: string): boolean => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return false;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (walk(full)) return true;
        continue;
      }
      if (!entry.isFile()) continue;
      if (/\.(log|ldb|sst)$/i.test(entry.name) || entry.name === "CURRENT" || /^MANIFEST/i.test(entry.name)) {
        try {
          if (fs.readFileSync(full).includes(needle)) return true;
        } catch {
          /* ignore locked/unreadable */
        }
      }
    }
    return false;
  };
  return walk(localStorageDir);
}

/** 本机 TG partition 是否已有可用登录态（以 Local Storage auth_key 为准，不只看 IndexedDB）。 */
export function partitionTelegramLocalAuthReady(partition: string): boolean {
  const storage = partitionStoragePath(partition);
  if (!storage) return false;
  const localStorageDir = path.join(storage, "Local Storage");
  if (!fs.existsSync(localStorageDir)) return false;
  try {
    if (fs.readdirSync(localStorageDir).length === 0) return false;
  } catch {
    return false;
  }
  return telegramLocalStorageHasAuthKey(localStorageDir);
}

function assertTelegramPackedAuth(tmpCopy: string): void {
  const localStorageDir = path.join(tmpCopy, "Local Storage");
  if (!fs.existsSync(localStorageDir) || fs.readdirSync(localStorageDir).length === 0) {
    throw new Error("telegram_local_storage_missing");
  }
  if (!telegramLocalStorageHasAuthKey(localStorageDir)) {
    throw new Error("telegram_auth_key_missing_in_pack");
  }
}

function assertTelegramImportedAuth(storage: string): void {
  const localStorageDir = path.join(storage, "Local Storage");
  if (!fs.existsSync(localStorageDir) || fs.readdirSync(localStorageDir).length === 0) {
    throw new Error("telegram_local_storage_missing_after_import");
  }
  if (!telegramLocalStorageHasAuthKey(localStorageDir)) {
    throw new Error("telegram_auth_key_missing_after_import");
  }
}

/**
 * 导入后清掉易坏的瞬时目录，保留 Local Storage / IndexedDB / Cookies / Network。
 * 跨机或跨 Electron 版本带过来的 Service Worker 常导致 Telegram Web 白壳：
 * 文档 URL 正常，但既无 chatlist 也无扫码页（sessionReady=false && hasQr=false）。
 */
function purgeTelegramTransientDirsAfterImport(storage: string): void {
  const names = [
    "Service Worker",
    "Cache",
    "Code Cache",
    "GPUCache",
    "DawnCache",
    "DawnGraphiteCache",
    "GrShaderCache",
    "GraphiteDawnCache"
  ];
  for (const name of names) {
    const full = path.join(storage, name);
    if (!fs.existsSync(full)) continue;
    try {
      fs.rmSync(full, { recursive: true, force: true });
    } catch {
      /* ignore locked */
    }
  }
}

/** TG：IndexedDB + Local Storage / Session Storage / Cookies / Network 失败均中断。 */
function tgMustFailOnCopyError(relNorm: string): boolean {
  return (
    /^IndexedDB(\/|$)/i.test(relNorm) ||
    /^Local Storage(\/|$)/i.test(relNorm) ||
    /^Session Storage(\/|$)/i.test(relNorm) ||
    /^Cookies$/i.test(relNorm) ||
    /^Network(\/|$)/i.test(relNorm)
  );
}

export async function packTgPartitionSnapshot(
  partition: string,
  opts?: { flush?: boolean }
): Promise<PackPartitionResult> {
  return packPartitionSnapshotCore(partition, {
    flush: opts?.flush,
    mustFailOnCopyError: tgMustFailOnCopyError,
    afterCopyAssert: assertTelegramPackedAuth
  });
}

export async function packTgEnvBundle(
  partition: string,
  destFile: string,
  opts: PackEnvBundleOpts
): Promise<{ bytes: number; partitionBytes: number; idbBytes: number }> {
  return packEnvBundleCore(partition, destFile, opts, (p) => packTgPartitionSnapshot(p, { flush: false }));
}

export async function importTgPartitionFromArchive(
  partition: string,
  sourceFile: string
): Promise<ImportPartitionResult> {
  // TG 登录态在 Local Storage（auth_key），IDB 可能很小；跳过 IDB 强制检查，
  // 由 assertTelegramImportedAuth 验证 auth_key 是否存在。
  const imported = await importPartitionFromArchiveCore(
    partition,
    sourceFile,
    assertTelegramImportedAuth,
    { skipIdbCheck: true }
  );
  purgeTelegramTransientDirsAfterImport(imported.path);
  // 清瞬时目录后再确认 auth_key 仍在（避免误删 Local Storage）。
  assertTelegramImportedAuth(imported.path);
  return imported;
}

export type { ImportPartitionResult, PackEnvBundleOpts, PackPartitionResult };
