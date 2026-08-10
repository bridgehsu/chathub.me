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
const POP_H = 148;
const POP_GAP = 8;

/**
 * 左下角主题设置：浅色 / 深色。
 * 弹层走主进程 WebContentsView（仅菜单尺寸），叠在 WA/TG 之上；不隐藏、不右移聊天。
 */
export function ThemeSettings() {
  const [theme, setTheme] = useState<HxUiTheme>(() => getUiTheme());
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const openRef = useRef(false);
  openRef.current = open;

  useEffect(() => subscribeUiTheme(setTheme), []);

  useEffect(() => {
    const offPick = window.hx?.ui?.onThemePicked?.((next) => {
      setUiTheme(next);
      setTheme(next);
      setOpen(false);
      void (async () => {
        await syncNativeHosts(next);
        window.dispatchEvent(new CustomEvent("hx-ui-theme-changed", { detail: { theme: next } }));
      })();
    });
    const offClosed = window.hx?.ui?.onThemePopupClosed?.(() => {
      setOpen(false);
    });
    return () => {
      offPick?.();
      offClosed?.();
    };
  }, []);

  // 点击菜单外关闭（延迟绑定，避免打开瞬间同一次 click 立刻关掉）
  useEffect(() => {
    if (!open) return;
    let onDoc: ((e: MouseEvent) => void) | null = null;
    const timer = window.setTimeout(() => {
      onDoc = (e: MouseEvent) => {
        const t = e.target as Node;
        if (btnRef.current?.contains(t)) return;
        void window.hx?.ui?.closeThemePopup?.();
        setOpen(false);
      };
      document.addEventListener("mousedown", onDoc, true);
    }, 350);
    return () => {
      window.clearTimeout(timer);
      if (onDoc) document.removeEventListener("mousedown", onDoc, true);
    };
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
    // 先标 open，避免异步返回前二次点击又走 open
    setOpen(true);
    void window.hx?.ui
      ?.openThemePopup?.({
        x: left,
        y: top,
        theme: current,
        width: window.innerWidth,
        height: window.innerHeight
      })
      .then((res) => {
        if (res && res.ok === false) setOpen(false);
        else void window.hx?.ui?.raiseThemePopup?.();
      })
      .catch(() => setOpen(false));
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
        onClick={() => (openRef.current ? closeMenu() : openMenu())}
      >
        <span className="hx-rail__settings-icon" aria-hidden>
          ⚙
        </span>
        <span className="hx-rail__settings-label">设置</span>
      </button>
    </div>
  );
}
