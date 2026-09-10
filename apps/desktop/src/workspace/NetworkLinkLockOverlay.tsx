import { t } from "../i18n/t";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../auth/AuthContext";

type Props = {
  onLockedChange?: (locked: boolean) => void;
};

/**
 * 断网全局锁定：与 DlpSessionLockOverlay 独立。
 * 链路恢复后由主进程事件自动解锁，不走 DLP 远程解锁。
 */
export function NetworkLinkLockOverlay({ onLockedChange }: Props) {
  const auth = useAuth();
  const [locked, setLocked] = useState(false);
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    onLockedChange?.(locked);
  }, [locked, onLockedChange]);

  const leaveToLogin = useCallback(async () => {
    if (exiting) return;
    setExiting(true);
    try {
      await auth.logout();
    } finally {
      setExiting(false);
    }
  }, [auth, exiting]);

  useEffect(() => {
    let alive = true;
    async function tick() {
      try {
        const st = await window.hx?.network?.getLinkStatus?.();
        if (!alive) return;
        setLocked(!!st?.locked);
      } catch {
        if (alive) setLocked(false);
      }
    }
    void tick();
    const off = window.hx?.network?.onLinkChanged?.((st) => {
      if (!alive) return;
      setLocked(!!st?.locked);
    });
    const id = window.setInterval(() => void tick(), 2000);
    return () => {
      alive = false;
      off?.();
      window.clearInterval(id);
    };
  }, []);

  if (!locked) return null;

  return (
    <div className="hx-network-lock-overlay" role="alertdialog" aria-modal="true" aria-label={t("网络已断开")}>
      <div className="hx-network-lock-overlay__panel">
        <button
          type="button"
          className="hx-network-lock-overlay__close"
          aria-label={t("返回登录界面")}
          onClick={() => void leaveToLogin()}
          disabled={exiting}
        >
          ×
        </button>
        <div className="hx-network-lock-overlay__content">
          <div className="hx-network-lock-overlay__icon" aria-hidden="true">
            <svg viewBox="0 0 64 64" className="hx-network-lock-overlay__icon-svg">
              <path
                d="M12 40c8-10 32-10 40 0"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <path
                d="M18 46c6-7 22-7 28 0"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <path
                d="M24 52c4-4 12-4 16 0"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <path d="M14 18 50 54" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
            </svg>
          </div>
          <div className="hx-network-lock-overlay__body">
            <div className="hx-network-lock-overlay__title">{t("网络已断开")}</div>
            <p className="hx-network-lock-overlay__desc">
              {t("检测到网线或 Wi-Fi 未连接。连接恢复后将自动解锁，无需管理员操作。")}
            </p>
            <div className="hx-network-lock-overlay__actions">
              <button
                type="button"
                className="hx-network-lock-overlay__ack"
                onClick={() => void leaveToLogin()}
                disabled={exiting}
              >
                {exiting ? t("返回中…") : t("退出登录")}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
