import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import { scheduleBoundsRetries } from "../helpers";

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

  const syncNativeBounds = useCallback(
    (force = false) => {
      if (!tg) return;
      if (!visibleRef.current) return;
      const el = regionRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const next = {
        x: Math.round(r.left),
        y: Math.round(r.top),
        width: Math.max(0, Math.round(r.width)),
        height: Math.max(0, Math.round(r.height))
      };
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
    },
    [tg, regionRef]
  );

  const resetBoundsCache = useCallback(() => {
    lastBoundsRef.current = null;
  }, []);

  const hideOffscreen = useCallback(() => {
    if (!tg) return;
    lastBoundsRef.current = null;
    tg.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
  }, [tg]);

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
      tg.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
      return;
    }
    lastBoundsRef.current = null;
    syncNativeBounds(true);
    const clearRetries = scheduleBoundsRetries(
      () => syncNativeBounds(true),
      [50, 200, 800],
      () => visibleRef.current
    );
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
      [100],
      () => visibleRef.current
    );
    return () => {
      cancelAnimationFrame(raf);
      clearRetries();
    };
  }, [toolsOpen, expanded, tg, nativeViewVisible, syncNativeBounds]);

  return { visibleRef, syncNativeBounds, resetBoundsCache, hideOffscreen };
}
