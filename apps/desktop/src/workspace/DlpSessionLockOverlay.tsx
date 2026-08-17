import { useEffect, useState } from "react";

type Props = {
  onLockedChange?: (locked: boolean) => void;
};

/** 一级 DLP 锁定：全屏遮挡（保留顶部「退出 HX」）。 */
export function DlpSessionLockOverlay({ onLockedChange }: Props) {
  const [locked, setLocked] = useState(false);
  const [detail, setDetail] = useState<string>("");

  useEffect(() => {
    onLockedChange?.(locked);
  }, [locked, onLockedChange]);

  useEffect(() => {
    let alive = true;
    async function tick() {
      try {
        const st = await window.hx?.dlp?.sessionLockStatus?.();
        if (!alive) return;
        const isLocked = !!st?.locked;
        setLocked(isLocked);
        if (isLocked) {
          const parts: string[] = [];
          if (st?.wa_recent_dlp_locked) parts.push("最近消息 DLP");
          if (st?.wa_policy_locked) parts.push("发送策略 DLP");
          if (st?.tg_recent_dlp_locked) parts.push("Telegram DLP");
          if (st?.backend_locked && parts.length === 0) parts.push("后台会话锁定");
          setDetail(parts.join(" · ") || "安全策略");
          void window.hx?.dlp?.applyRemoteUnlock?.();
        } else {
          setDetail("");
        }
      } catch {
        if (alive) setLocked(false);
      }
    }
    void tick();
    const id = window.setInterval(() => void tick(), 2000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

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
