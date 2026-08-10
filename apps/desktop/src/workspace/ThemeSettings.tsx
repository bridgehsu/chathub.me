import { useEffect, useRef, useState } from "react";
import { getUiTheme, setUiTheme, subscribeUiTheme, type HxUiTheme } from "../theme/themePreference";

async function syncNativeHosts(theme: HxUiTheme): Promise<void> {
  try {
    await window.hx?.ui?.setTheme?.(theme);
  } catch {
    /* ignore */
  }
}

const POP_W = 168;
const POP_H = 132;
const POP_GAP = 8;

/**
 * 左下角主题设置：浅色 / 深色。
 * 弹层走主进程 WebContentsView，叠在 WA/TG 之上；聊天容器不隐藏、不右移。
 */
export function ThemeSettings() {
  const [theme, setTheme] = useState<HxUiTheme>(() => getUiTheme());
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => subscribeUiTheme(setTheme), []);

  useEffect(() => {
    const off = window.hx?.ui?.onThemePicked?.((next) => {
      setUiTheme(next);
      setTheme(next);
      setOpen(false);
      void (async () => {
        await syncNativeHosts(next);
        window.dispatchEvent(new CustomEvent("hx-ui-theme-changed", { detail: { theme: next } }));
      })();
    });
    return () => {
      off?.();
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const tick = window.setInterval(() => {
      void window.hx?.ui?.raiseThemePopup?.();
    }, 500);
    return () => window.clearInterval(tick);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        void window.hx?.ui?.closeThemePopup?.();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const closeMenu = () => {
    void window.hx?.ui?.closeThemePopup?.();
    setOpen(false);
  };

  const openMenu = () => {
    const btn = btnRef.current;
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    let left = Math.round(r.right + POP_GAP);
    const maxLeft = Math.max(8, window.innerWidth - POP_W - 8);
    if (left > maxLeft) left = maxLeft;
    if (left < 8) left = 8;
    let top = Math.round(r.bottom - POP_H);
    if (top < 8) top = 8;
    if (top + POP_H > window.innerHeight - 8) {
      top = Math.max(8, window.innerHeight - POP_H - 8);
    }
    const current = getUiTheme();
    void window.hx?.ui
      ?.openThemePopup?.({
        x: left,
        y: top,
        theme: current,
        width: window.innerWidth,
        height: window.innerHeight
      })
      .then((res) => {
        if (res && res.ok === false) return;
        setOpen(true);
      });
  };

  return (
    <div className="hx-rail__footer">
      <button
        ref={btnRef}
        type="button"
        className={open ? "hx-rail__settings is-open" : "hx-rail__settings"}
        aria-label="设置"
        aria-expanded={open}
        title="设置"
        onClick={() => (open ? closeMenu() : openMenu())}
      >
        <span className="hx-rail__settings-icon" aria-hidden>
          ⚙
        </span>
        <span className="hx-rail__settings-label">设置</span>
      </button>
    </div>
  );
}
