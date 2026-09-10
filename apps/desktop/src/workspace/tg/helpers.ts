import { t } from "../../i18n/t";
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
  setArchiveHint: (h: ArchiveTraceHint | null) => void,
  opts?: { quiet?: boolean }
): void => {
  const next = result?.status;
  if (next) setArchiveTrace(next);
  if (result?.ok) {
    setArchiveHint(null);
    return;
  }
  const err = String(result?.error || "").trim();
  if (err.includes("tg_view_not_ready")) {
    setArchiveHint({
      message: t("Telegram 视图已失效（可能被主题切换打断）。请点「重新加载」重建会话窗口。")
    });
    return;
  }
  if (opts?.quiet && !err) {
    return;
  }
  setArchiveHint({ message: err || t("归档启动失败") });
};
