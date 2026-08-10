import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { scheduleBoundsRetries } from "../helpers";
import { clampBoundsToVisualViewport } from "../../nativeViewBounds";

type TgBridge = NonNullable<Window["hx"]>["tg"];

/** Telegram WebContentsView bounds / visible 同步（对齐 useWaNativeView）。 */
export function useTgNativeView(opts: {
  tg: TgBridge | undefined;
  regionRef: RefObject<HTMLDivElement | null>;
  nativeViewVisible: boolean;
  accountEnvId: string;
  toolsOpen: boolean;
  expanded: boolean;
}) {
  const { tg, regionRef, nativeViewVisible, accountEnvId, toolsOpen, expanded } = opts;
  const visibleRef = useRef(nativeViewVisible);
  visibleRef.current = nativeViewVisible;
  const lastBoundsRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const [nativeBoundsReady, setNativeBoundsReady] = useState(false);

  const syncNativeBounds = useCallback(
    (force = false) => {
      if (!tg) return;
      if (!visibleRef.current) return;
      const el = regionRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const next = clampBoundsToVisualViewport({
        x: r.left,
        y: r.top,
        width: r.width,
        height: r.height
      });
      if (next.width < 32 || next.height < 32) return;
      const prev = lastBoundsRef.current;
      if (
        !force &&
        prev &&
        prev.x === next.x &&
        prev.y === next.y &&
        prev.width === next.width &&
        prev.height === next.height
      ) {
        return;
      }
      lastBoundsRef.current = next;
      tg.setBounds(next);
      setNativeBoundsReady(true);
    },
    [tg, regionRef]
  );

  const resetBoundsCache = useCallback(() => {
    lastBoundsRef.current = null;
    setNativeBoundsReady(false);
  }, []);

  const hideOffscreen = useCallback(() => {
    if (!tg) return;
    lastBoundsRef.current = null;
    setNativeBoundsReady(false);
    tg.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
  }, [tg]);

  useLayoutEffect(() => {
    setNativeBoundsReady(false);
  }, [accountEnvId]);

  useLayoutEffect(() => {
    if (!tg || !nativeViewVisible) return;
    lastBoundsRef.current = null;
    syncNativeBounds(true);
    return scheduleBoundsRetries(() => syncNativeBounds(true), [80]);
  }, [accountEnvId, tg, nativeViewVisible, syncNativeBounds]);

  useLayoutEffect(() => {
    if (!tg) return;
    tg.setVisible(nativeViewVisible);
    if (!nativeViewVisible) {
      lastBoundsRef.current = null;
      setNativeBoundsReady(false);
      tg.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
      return;
    }
    lastBoundsRef.current = null;
    // setVisible 后再校 bounds，并多段重试，避免抽屉关闭瞬间 region 尺寸未稳定 / IPC 乱序
    const sync = () => {
      if (!visibleRef.current) return;
      syncNativeBounds(true);
    };
    sync();
    const clearRetries = scheduleBoundsRetries(sync, [50, 200, 500, 800, 1600], () => visibleRef.current);
    const onWinResize = () => syncNativeBounds();
    const ro = new ResizeObserver(() => syncNativeBounds());
    if (regionRef.current) ro.observe(regionRef.current);
    window.addEventListener("resize", onWinResize);
    return () => {
      clearRetries();
      ro.disconnect();
      window.removeEventListener("resize", onWinResize);
    };
  }, [tg, nativeViewVisible, accountEnvId, syncNativeBounds, regionRef]);

  useLayoutEffect(() => {
    if (!tg || !nativeViewVisible) return;
    lastBoundsRef.current = null;
    syncNativeBounds(true);
    const raf = requestAnimationFrame(() => {
      if (visibleRef.current) syncNativeBounds(true);
    });
    const clearRetries = scheduleBoundsRetries(
      () => syncNativeBounds(true),
      expanded ? [80, 200, 450, 900, 1600] : [100],
      () => visibleRef.current
    );
    return () => {
      cancelAnimationFrame(raf);
      clearRetries();
    };
  }, [toolsOpen, expanded, tg, nativeViewVisible, syncNativeBounds]);

  // 外壳主题切换后：强制重新露出并校准 bounds（主进程也会 restore，这里双保险）
  useLayoutEffect(() => {
    if (!tg || !nativeViewVisible) return;
    const onTheme = () => {
      tg.setVisible(true);
      lastBoundsRef.current = null;
      syncNativeBounds(true);
      window.setTimeout(() => {
        if (visibleRef.current) syncNativeBounds(true);
      }, 250);
      window.setTimeout(() => {
        if (visibleRef.current) syncNativeBounds(true);
      }, 1000);
    };
    window.addEventListener("hx-ui-theme-changed", onTheme);
    return () => window.removeEventListener("hx-ui-theme-changed", onTheme);
  }, [tg, nativeViewVisible, syncNativeBounds]);

  // 与 WA 共用 chrome 全屏 IPC：尺寸稳定后重校 TG bounds
  useEffect(() => {
    const wa = typeof window !== "undefined" ? window.hx?.wa : undefined;
    if (!tg || !wa?.onChromeExpanded || !nativeViewVisible) return;
    return wa.onChromeExpanded(() => {
      if (!visibleRef.current) return;
      lastBoundsRef.current = null;
      syncNativeBounds(true);
      window.setTimeout(() => {
        if (visibleRef.current) syncNativeBounds(true);
      }, 320);
    });
  }, [tg, nativeViewVisible, syncNativeBounds]);

  return { visibleRef, syncNativeBounds, resetBoundsCache, hideOffscreen, nativeBoundsReady };
}
