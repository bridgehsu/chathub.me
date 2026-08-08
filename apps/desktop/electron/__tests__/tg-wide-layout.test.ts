import { describe, expect, it } from "vitest";
import {
  TG_VIEWPORT_SETTLE_JS,
  TG_WIDE_LAYOUT_CSS,
  TG_WIDE_LAYOUT_JS,
  buildTgViewportSettleJs
} from "../tg-wide-layout";

describe("tg-wide-layout", () => {
  it("constrains only outer chat-input width; inners stay 100% so send stays on row", () => {
    expect(TG_WIDE_LAYOUT_CSS).toContain("#column-center .chat-input {");
    expect(TG_WIDE_LAYOUT_CSS).toContain(".chat-input .rows-wrapper");
    expect(TG_WIDE_LAYOUT_CSS).toContain("width: 100% !important");
    expect(TG_WIDE_LAYOUT_CSS).toContain("flex-wrap: nowrap");
    expect(TG_WIDE_LAYOUT_CSS).toContain("button.btn-send");
    expect(TG_WIDE_LAYOUT_CSS).toContain("height: 100%");
  });

  it("settles viewport --vh as 1% unit and uses pixel height chain", () => {
    expect(TG_VIEWPORT_SETTLE_JS).toContain('setProperty("--vh"');
    expect(TG_VIEWPORT_SETTLE_JS).toContain("px / 100");
    expect(TG_VIEWPORT_SETTLE_JS).toContain('height = px + "px"');
    expect(TG_VIEWPORT_SETTLE_JS).toContain("send_visible");
    expect(TG_VIEWPORT_SETTLE_JS).toContain("chat-input");
    expect(TG_VIEWPORT_SETTLE_JS).toContain("overflow_px");
    expect(TG_VIEWPORT_SETTLE_JS).toContain("requestAnimationFrame");
    expect(TG_VIEWPORT_SETTLE_JS).toContain("runAfterPaint");
    expect(TG_VIEWPORT_SETTLE_JS).not.toContain("pushToState");
  });

  it("can force Host bounds height into settle (808 vs guest 762)", () => {
    const js = buildTgViewportSettleJs({ forceW: 1025, forceH: 808 });
    expect(js).toContain("var forceW = 1025");
    expect(js).toContain("var forceH = 808");
    expect(js).toContain("forceW > 0 ? forceW : innerW");
    expect(js).toContain("forceH > 0 ? forceH : innerH");
    expect(js).toContain("force_h");
    expect(js).toContain("inner_h");
  });

  it("wide layout js fills nested widths for send row", () => {
    expect(TG_WIDE_LAYOUT_JS).toContain("chrome_top200_bottom_send_visible");
    expect(TG_WIDE_LAYOUT_JS).toContain('width = "100%"');
  });
});
