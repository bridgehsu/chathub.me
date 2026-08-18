import { useCallback, useEffect, useState } from "react";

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
  const [locked, setLocked] = useState(false);
  const [detail, setDetail] = useState<string>("");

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
        <div className="hx-dlp-lock-overlay__title">会话已锁定</div>
        {detail ? (
          <p className="hx-dlp-lock-overlay__desc">触发原因：{detail}。请联系管理员在后台解除锁定。</p>
        ) : null}
      </div>
    </div>
  );
}
