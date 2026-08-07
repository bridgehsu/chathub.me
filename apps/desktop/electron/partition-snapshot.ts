/**
 * Partition 快照入口（兼容旧 import 路径）。
 * 平台实现请直接用：
 * - partition-snapshot-wa.ts
 * - partition-snapshot-tg.ts
 * 共享能力：partition-snapshot-core.ts
 */
export {
  extractPartitionSnapshot,
  isPartitionEntrySkippable,
  partitionIndexedDbBytes,
  partitionStoragePath,
  peekEnvBundleArchive,
  purgePartitionStorage,
  type EnvBundleMeta,
  type ImportPartitionResult,
  type PackEnvBundleOpts,
  type PackPartitionResult
} from "./partition-snapshot-core.js";

export {
  importWaPartitionFromArchive,
  packWaEnvBundle,
  packWaPartitionSnapshot
} from "./partition-snapshot-wa.js";

export {
  importTgPartitionFromArchive,
  packTgEnvBundle,
  packTgPartitionSnapshot
} from "./partition-snapshot-tg.js";
