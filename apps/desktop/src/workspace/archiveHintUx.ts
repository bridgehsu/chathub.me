import { t } from "../i18n/t";
import type { ArchiveTraceStatus } from "./wa/types";

export const ARCHIVE_SYNC_TOAST_MS = 2200;

/** 归档脚本已注入且处于启用态。 */
export function isArchiveTraceOperational(st: ArchiveTraceStatus | null | undefined): boolean {
  return Boolean(st?.installed && st?.enabled);
}

/** 冷打开时用 toast 提示，避免手风琴 Alert 撑布局。 */
export function showArchiveSyncToast(platform: "whatsapp" | "telegram"): void {
  const message = t("正在同步会话留痕…");
  if (platform === "telegram") {
    void window.hx?.tg?.translation?.showToast?.({ message, tone: "info", ms: ARCHIVE_SYNC_TOAST_MS });
  } else {
    void window.hx?.wa?.translation?.showToast?.({ message, tone: "info", ms: ARCHIVE_SYNC_TOAST_MS });
  }
}

type CachedEnvList = {
  environments?: Array<{ account_env_id?: string }>;
};

/** 主进程是否已有该 account_env 的缓存 WebContentsView（热切换预判）。 */
export async function isAccountEnvCached(
  bridge: { listCachedEnvironments?: () => Promise<CachedEnvList> } | undefined,
  accountEnvId: string
): Promise<boolean> {
  const id = (accountEnvId || "").trim();
  if (!id || !bridge?.listCachedEnvironments) return false;
  try {
    const listed = await bridge.listCachedEnvironments();
    return Boolean(listed?.environments?.some((e) => e.account_env_id === id));
  } catch {
    return false;
  }
}
