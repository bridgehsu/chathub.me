import { describe, expect, it, vi, afterEach } from "vitest";
import { clampBoundsToVisualViewport } from "./nativeViewBounds";

describe("clampBoundsToVisualViewport", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("clips height that extends past the visual viewport (shell min-height scroll case)", () => {
    vi.stubGlobal("innerWidth", 1440);
    vi.stubGlobal("innerHeight", 870);
    // y=133 + h=808 = 941 > 870 → 底部被裁
    const next = clampBoundsToVisualViewport({ x: 336, y: 133, width: 1025, height: 808 });
    expect(next.y).toBe(133);
    expect(next.height).toBe(870 - 133);
    expect(next.y + next.height).toBe(870);
  });

  it("leaves in-viewport bounds unchanged", () => {
    vi.stubGlobal("innerWidth", 1440);
    vi.stubGlobal("innerHeight", 900);
    const raw = { x: 100, y: 100, width: 800, height: 600 };
    expect(clampBoundsToVisualViewport(raw)).toEqual(raw);
  });
});
