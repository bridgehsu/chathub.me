/** WebContentsView 坐标相对主窗口内容区；必须落在可视 viewport 内。 */

export type NativeViewBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/**
 * 将 region.getBoundingClientRect() 结果钳到 window 可视区。
 * 外壳 min-height:900 + overflow:auto 时，布局矩形可能延伸到滚动区外，
 * 若不钳制，TG/WA 底栏（发送钮）会被裁在窗体下方；点全屏后 min-height 放开才「偶然」正常。
 */
export function clampBoundsToVisualViewport(raw: NativeViewBounds): NativeViewBounds {
  const vw = typeof window !== "undefined" ? window.innerWidth : 0;
  const vh = typeof window !== "undefined" ? window.innerHeight : 0;
  let x = Math.round(raw.x);
  let y = Math.round(raw.y);
  let width = Math.max(0, Math.round(raw.width));
  let height = Math.max(0, Math.round(raw.height));
  if (vw > 0) {
    if (x < 0) {
      width += x;
      x = 0;
    }
    if (x + width > vw) width = Math.max(0, vw - x);
  }
  if (vh > 0) {
    if (y < 0) {
      height += y;
      y = 0;
    }
    if (y + height > vh) height = Math.max(0, vh - y);
  }
  return {
    x,
    y,
    width: Math.max(0, width),
    height: Math.max(0, height)
  };
}
