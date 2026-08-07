/**
 * WhatsApp partition 打包 / 恢复。
 * 规则：主要依赖 IndexedDB；活目录上传时 Cookies / Local Storage 复制失败可跳过。
 * 禁止在此引入 TG auth_key / Local Storage 硬校验。
 */
import {
  importPartitionFromArchiveCore,
  packEnvBundleCore,
  packPartitionSnapshotCore,
  assertWhatsAppIndexedDbPresent,
  type ImportPartitionResult,
  type PackEnvBundleOpts,
  type PackPartitionResult
} from "./partition-snapshot-core.js";

/** WA：仅 IndexedDB 复制失败硬中断。 */
function waMustFailOnCopyError(relNorm: string): boolean {
  return /^IndexedDB(\/|$)/i.test(relNorm);
}

export async function packWaPartitionSnapshot(
  partition: string,
  opts?: { flush?: boolean }
): Promise<PackPartitionResult> {
  return packPartitionSnapshotCore(partition, {
    flush: opts?.flush,
    mustFailOnCopyError: waMustFailOnCopyError,
    afterCopyAssert: assertWhatsAppIndexedDbPresent
  });
}

export async function packWaEnvBundle(
  partition: string,
  destFile: string,
  opts: PackEnvBundleOpts
): Promise<{ bytes: number; partitionBytes: number; idbBytes: number }> {
  return packEnvBundleCore(partition, destFile, opts, (p) => packWaPartitionSnapshot(p, { flush: false }));
}

export async function importWaPartitionFromArchive(
  partition: string,
  sourceFile: string
): Promise<ImportPartitionResult> {
  return importPartitionFromArchiveCore(partition, sourceFile, assertWhatsAppIndexedDbPresent);
}

export type { ImportPartitionResult, PackEnvBundleOpts, PackPartitionResult };
