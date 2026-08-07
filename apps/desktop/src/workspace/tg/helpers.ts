import type { ArchiveTraceHint, ArchiveTraceStartResult, ArchiveTraceStatus } from "./types";

/** 与 WA 共用 digest / bounds / 样式工具，避免双份实现分叉。 */
export {
  archiveApiBaseUrl,
  cls,
  confirmAction,
  fingerprintDigestKey,
  proxyDigestKey,
  scheduleBoundsRetries,
  snapshotBadgeTone,
  SNAPSHOT_STATE_LABEL,
  STATE_LABEL,
  STATE_TONE,
  waPartitionFields as tgPartitionFields
} from "../wa/helpers";

export const applyTgArchiveStartResult = (
  result: ArchiveTraceStartResult | null | undefined,
  setArchiveTrace: (s: ArchiveTraceStatus) => void,
  setArchiveHint: (h: ArchiveTraceHint | null) => void
): void => {
  const next = result?.status;
  if (next) setArchiveTrace(next);
  if (result?.ok) {
    setArchiveHint(null);
    return;
  }
  const err = String(result?.error || "").trim();
  setArchiveHint({ message: err || "归档启动失败" });
};
