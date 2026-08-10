import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getUiTheme, setUiTheme, subscribeUiTheme, type HxUiTheme } from "../theme/themePreference";

async function syncNativeHosts(theme: HxUiTheme): Promise<void> {
  try {
    await window.hx?.ui?.setTheme?.(theme);
  } catch {
    /* ignore */
  }
}

const THEME_SETTINGS_OPEN_EVENT = "hx-theme-settings-open";
const POP_W = 168;
const POP_GAP = 8;

/** 左侧平台栏 + 会话环境栏的右边界，用于把主题菜单落在原生聊天层左侧。 */
function measureLeftChromeSafeRight(): number {
  const envCol = document.querySelector<HTMLElement>('[aria-label="会话环境栏"]');
  if (envCol) {
    const right = envCol.getBoundingClientRect().right;
    if (right > 32) return Math.round(right);
  }
  const rail = document.querySelector<HTMLElement>('[aria-label="平台栏"]');
  if (rail) return Math.round(rail.getBoundingClientRect().right);
  return 64 + 248;
}

/** 左侧 chrome 放不下菜单时，必须藏 WA/TG，否则原生层会盖住设置弹层。 */
function menuNeedsNativeHide(safeRight = measureLeftChromeSafeRight()): boolean {
  return safeRight < POP_W + POP_GAP + 8;
}

function parkNativeChatViews(): void {
  const park = { x: -10000, y: -10000, width: 0, height: 0 };
  try {
    window.hx?.wa?.setVisible?.(false);
    window.hx?.wa?.setBounds?.(park);
  } catch {
    /* ignore */
  }
  try {
    window.hx?.tg?.setVisible?.(false);
    window.hx?.tg?.setBounds?.(park);
  } catch {
    /* ignore */
  }
}

function notifyThemeSettingsOverlay(hideNative: boolean): void {
  window.dispatchEvent(
    new CustomEvent(THEME_SETTINGS_OPEN_EVENT, { detail: { open: hideNative } })
  );
}

/** 左下角主题设置：浅色 / 深色，并同步 WA / TG。 */
export function ThemeSettings() {
  const [theme, setTheme] = useState<HxUiTheme>(() => getUiTheme());
  const [open, setOpen] = useState(false);
  const [popPos, setPopPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => subscribeUiTheme(setTheme), []);

  // 仅在左侧空间不足时通知壳层藏原生层；空间够则聊天容器保持正常显示。
  // 用 useLayoutEffect，避免菜单先画出、原生层后藏导致一帧盖住。
  useLayoutEffect(() => {
    if (!open) {
      notifyThemeSettingsOverlay(false);
      return () => notifyThemeSettingsOverlay(false);
    }
    const needsHide = menuNeedsNativeHide();
    if (needsHide) parkNativeChatViews();
    notifyThemeSettingsOverlay(needsHide);
    return () => notifyThemeSettingsOverlay(false);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) {
      setPopPos(null);
      return;
    }
    const place = () => {
      const btn = btnRef.current;
      if (!btn) return;
      const r = btn.getBoundingClientRect();
      const safeRight = measureLeftChromeSafeRight();
      const needsHide = menuNeedsNativeHide(safeRight);
      // 空间变化时同步壳层（例如展开/收缩会话栏）
      if (needsHide) parkNativeChatViews();
      notifyThemeSettingsOverlay(needsHide);

      let left = Math.round(r.right + POP_GAP);
      const maxLeft = Math.max(8, window.innerWidth - POP_W - 8);
      const preferMax = Math.min(maxLeft, Math.max(8, safeRight - POP_W - POP_GAP));
      if (left > preferMax) left = Math.max(8, preferMax);
      const popH = popRef.current?.offsetHeight || 132;
      let top = Math.round(r.bottom - popH);
      if (top < 8) top = 8;
      if (top + popH > window.innerHeight - 8) {
        top = Math.max(8, window.innerHeight - popH - 8);
      }
      setPopPos({ top, left });
    };
    place();
    const raf = requestAnimationFrame(place);
    window.addEventListener("resize", place);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t) || popRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const timer = window.setTimeout(() => {
      document.addEventListener("mousedown", onDoc);
    }, 0);
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const choose = (next: HxUiTheme) => {
    setUiTheme(next);
    setTheme(next);
    void (async () => {
      await syncNativeHosts(next);
      // 通知 WA/TG Host 重新校准原生层 bounds（避免主题切换后聊天区白屏）
      window.dispatchEvent(new CustomEvent("hx-ui-theme-changed", { detail: { theme: next } }));
    })();
    setOpen(false);
  };

  const openMenu = () => {
    const btn = btnRef.current;
    const safeRight = measureLeftChromeSafeRight();
    // 先藏再开：避免首帧菜单被 WebContentsView 盖住
    if (menuNeedsNativeHide(safeRight)) {
      parkNativeChatViews();
      notifyThemeSettingsOverlay(true);
    } else {
      notifyThemeSettingsOverlay(false);
    }
    if (btn) {
      const r = btn.getBoundingClientRect();
      const preferMax = Math.min(
        window.innerWidth - POP_W - 8,
        Math.max(8, safeRight - POP_W - POP_GAP)
      );
      setPopPos({
        top: Math.max(8, Math.round(r.bottom - 132)),
        left: Math.min(Math.round(r.right + POP_GAP), Math.max(8, preferMax))
      });
    }
    setOpen(true);
  };

  const popover = open
    ? createPortal(
        <div
          ref={popRef}
          className="hx-theme-pop"
          role="menu"
          aria-label="主题设置"
          style={
            popPos
              ? { top: popPos.top, left: popPos.left }
              : { top: 0, left: 0, visibility: "hidden" as const }
          }
        >
          <div className="hx-theme-pop__title">外观主题</div>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={theme === "light"}
            className={theme === "light" ? "hx-theme-pop__item is-active" : "hx-theme-pop__item"}
            onClick={() => choose("light")}
          >
            <span className="hx-theme-pop__swatch hx-theme-pop__swatch--light" aria-hidden />
            白色主题
          </button>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={theme === "dark"}
            className={theme === "dark" ? "hx-theme-pop__item is-active" : "hx-theme-pop__item"}
            onClick={() => choose("dark")}
          >
            <span className="hx-theme-pop__swatch hx-theme-pop__swatch--dark" aria-hidden />
            黑色主题
          </button>
        </div>,
        document.body
      )
    : null;

  return (
    <div className="hx-rail__footer">
      <button
        ref={btnRef}
        type="button"
        className={open ? "hx-rail__settings is-open" : "hx-rail__settings"}
        aria-label="设置"
        aria-expanded={open}
        title="设置"
        onClick={() => (open ? setOpen(false) : openMenu())}
      >
        <span className="hx-rail__settings-icon" aria-hidden>
          ⚙
        </span>
        <span className="hx-rail__settings-label">设置</span>
      </button>
      {popover}
    </div>
  );
}
