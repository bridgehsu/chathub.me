import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { scheduleBoundsRetries } from "../helpers";
import { clampBoundsToVisualViewport } from "../../nativeViewBounds";

type WaBridge = NonNullable<Window["hx"]>["wa"];

/** WebContentsView bounds / visible 同步（Mac 空白相关逻辑保持原行为）。 */
export function useWaNativeView(opts: {
  wa: WaBridge | undefined;
  regionRef: RefObject<HTMLDivElement | null>;
  nativeViewVisible: boolean;
  accountEnvId: string;
  toolsOpen: boolean;
  expanded: boolean;
  expandEdgeHot: boolean;
  showExpandTip: boolean;
}) {
  const { wa, regionRef, nativeViewVisible, accountEnvId, toolsOpen, expanded, expandEdgeHot, showExpandTip } =
    opts;
  const visibleRef = useRef(nativeViewVisible);
  visibleRef.current = nativeViewVisible;
  const lastBoundsRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null);

  const syncNativeBounds = useCallback(
    (force = false) => {
      if (!wa) return;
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
      wa.setBounds(next);
    },
    [wa, regionRef]
  );

  const resetBoundsCache = useCallback(() => {
    lastBoundsRef.current = null;
  }, []);

  const hideOffscreen = useCallback(() => {
    if (!wa) return;
    lastBoundsRef.current = null;
    wa.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
  }, [wa]);

  // 切会话环境：强制重同步 bounds
  useLayoutEffect(() => {
    if (!wa || !nativeViewVisible) return;
    lastBoundsRef.current = null;
    syncNativeBounds(true);
    return scheduleBoundsRetries(() => syncNativeBounds(true), [80]);
  }, [accountEnvId, wa, nativeViewVisible, syncNativeBounds]);

  // 覆盖层显隐 + ResizeObserver
  useLayoutEffect(() => {
    if (!wa) return;
    wa.setVisible(nativeViewVisible);
    if (!nativeViewVisible) {
      lastBoundsRef.current = null;
      wa.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
      return;
    }
    lastBoundsRef.current = null;
    syncNativeBounds(true);
    const clearRetries = scheduleBoundsRetries(
      () => syncNativeBounds(true),
      [50, 200],
      () => visibleRef.current
    );
    const onWinResize = () => syncNativeBounds();
    const ro = new ResizeObserver(() => {
      syncNativeBounds();
    });
    if (regionRef.current) ro.observe(regionRef.current);
    window.addEventListener("resize", onWinResize);
    return () => {
      clearRetries();
      ro.disconnect();
      window.removeEventListener("resize", onWinResize);
    };
  }, [wa, nativeViewVisible, accountEnvId, syncNativeBounds, regionRef]);

  // 手风琴 / 全屏边缘热区 / OS 全屏动画：高度变化后对齐（Mac 全屏过渡较慢，多段重试）
  useLayoutEffect(() => {
    if (!wa || !nativeViewVisible) return;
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
  }, [toolsOpen, expanded, expandEdgeHot, showExpandTip, wa, nativeViewVisible, syncNativeBounds]);

  useEffect(() => {
    if (!wa?.onChromeExpanded || !nativeViewVisible) return;
    return wa.onChromeExpanded(() => {
      if (!visibleRef.current) return;
      lastBoundsRef.current = null;
      syncNativeBounds(true);
      window.setTimeout(() => {
        if (visibleRef.current) syncNativeBounds(true);
      }, 320);
    });
  }, [wa, nativeViewVisible, syncNativeBounds]);

  return { visibleRef, syncNativeBounds, resetBoundsCache, hideOffscreen };
}
