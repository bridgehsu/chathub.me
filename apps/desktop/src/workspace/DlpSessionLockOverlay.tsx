import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../auth/AuthContext";

type Props = {
  onLockedChange?: (locked: boolean) => void;
};

type LockStatus = {
  locked?: boolean;
  wa_recent_dlp_locked?: boolean;
  wa_policy_locked?: boolean;
  tg_recent_dlp_locked?: boolean;
  backend_locked?: boolean;
};

function lockDetailFromStatus(st: LockStatus): string {
  const parts: string[] = [];
  if (st.wa_recent_dlp_locked) parts.push("最近消息 DLP");
  if (st.wa_policy_locked) parts.push("发送策略 DLP");
  if (st.tg_recent_dlp_locked) parts.push("Telegram DLP");
  if (st.backend_locked && parts.length === 0) parts.push("后台会话锁定");
  return parts.join(" · ") || "安全策略";
}

/** 一级 DLP 锁定：全屏遮挡（保留顶部「退出 HX」）。 */
export function DlpSessionLockOverlay({ onLockedChange }: Props) {
  const auth = useAuth();
  const [locked, setLocked] = useState(false);
  const [detail, setDetail] = useState<string>("");
  const [exiting, setExiting] = useState(false);

  const applyStatus = useCallback((st: LockStatus | null | undefined) => {
    const isLocked = !!st?.locked;
    setLocked(isLocked);
    if (isLocked) {
      setDetail(lockDetailFromStatus(st ?? {}));
      void window.hx?.dlp?.applyRemoteUnlock?.();
    } else {
      setDetail("");
    }
  }, []);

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
        const st = await window.hx?.dlp?.sessionLockStatus?.();
        if (!alive) return;
        applyStatus(st);
      } catch {
        if (alive) setLocked(false);
      }
    }
    void tick();
    const off = window.hx?.dlp?.onSessionLockChanged?.((st) => {
      if (!alive) return;
      applyStatus(st);
    });
    const id = window.setInterval(() => void tick(), 800);
    return () => {
      alive = false;
      off?.();
      window.clearInterval(id);
    };
  }, [applyStatus]);

  if (!locked) return null;

  return (
    <div className="hx-dlp-lock-overlay" role="alertdialog" aria-modal="true" aria-label="会话已锁定">
      <div className="hx-dlp-lock-overlay__panel">
        <button
          type="button"
          className="hx-dlp-lock-overlay__close"
          aria-label="返回登录界面"
          onClick={() => void leaveToLogin()}
          disabled={exiting}
        >
          ×
        </button>
        <div className="hx-dlp-lock-overlay__content">
          <div className="hx-dlp-lock-overlay__icon" aria-hidden="true">
            <svg viewBox="0 0 64 64" className="hx-dlp-lock-overlay__icon-svg">
              <path
                d="M32 12 49.3 46a2.2 2.2 0 0 1-1.96 3.2H16.66A2.2 2.2 0 0 1 14.7 46L32 12Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinejoin="round"
              />
              <path d="M32 24v12" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
              <circle cx="32" cy="42" r="2.6" fill="currentColor" />
            </svg>
          </div>
          <div className="hx-dlp-lock-overlay__body">
            <div className="hx-dlp-lock-overlay__title">会话已锁定</div>
            <p className="hx-dlp-lock-overlay__desc">
              触发原因：检测到 {detail || "发送策略 DLP"}。请联系管理员在后台解锁锁定。
            </p>
            <div className="hx-dlp-lock-overlay__actions">
              <button
                type="button"
                className="hx-dlp-lock-overlay__ack"
                onClick={() => void leaveToLogin()}
                disabled={exiting}
              >
                {exiting ? "返回中…" : "知道了"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
