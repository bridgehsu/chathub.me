/**
 * 气泡加宽：保持现状。
 * 顶栏左右各收约 200px；底栏左右各收约 100px。只作用 #column-center。
 */

const TG_CHAT_SIDE_GAP = 30;
/** 底栏相对中间列左右各收约 100px */
const TG_BOTTOM_SIDE_GAP = 200;
/** 顶栏相对中间列左右各收约 200px */
const TG_TOP_SIDE_GAP = 400;

export const TG_WIDE_LAYOUT_CSS = `
/* ========== 气泡：保持当前加宽，勿改 ========== */
html.hx-tg-wide #column-center .bubbles {
  max-width: none !important;
}
html.hx-tg-wide #column-center .bubbles-inner {
  /* 只抬 max-width；不要写 width/margin（会干扰 tweb 虚拟列表，导致新气泡/媒体对不上） */
  max-width: calc(100% - ${TG_CHAT_SIDE_GAP}px) !important;
  box-sizing: border-box !important;
}

/* ========== 顶栏：左右各 ~200px ========== */
html.hx-tg-wide #column-center .topbar,
html.hx-tg-wide #column-center .sidebar-header.topbar {
  max-width: calc(100% - ${TG_TOP_SIDE_GAP}px) !important;
  width: calc(100% - ${TG_TOP_SIDE_GAP}px) !important;
  margin-inline: auto !important;
  margin-left: auto !important;
  margin-right: auto !important;
  left: auto !important;
  right: auto !important;
  inset-inline: unset !important;
  border-radius: 12px !important;
  box-sizing: border-box !important;
}

/* ========== 底栏：左右各 ~100px ========== */
html.hx-tg-wide #column-center .chat-input,
html.hx-tg-wide #column-center .chat-input-container,
html.hx-tg-wide #column-center .rows-wrapper,
html.hx-tg-wide #column-center .new-message-wrapper {
  max-width: calc(100% - ${TG_BOTTOM_SIDE_GAP}px) !important;
  width: calc(100% - ${TG_BOTTOM_SIDE_GAP}px) !important;
  margin-inline: auto !important;
  margin-left: auto !important;
  margin-right: auto !important;
  border-radius: 12px !important;
  box-sizing: border-box !important;
}
`;

export const TG_WIDE_LAYOUT_JS = `(() => {
  try {
    var root = document.documentElement;
    root.classList.add("hx-tg-wide");
    root.classList.remove("hx-tg-desktop-like");
    if (window.__hxTgWideLayoutTimer) {
      try { clearInterval(window.__hxTgWideLayoutTimer); } catch (e) {}
      window.__hxTgWideLayoutTimer = null;
    }
    try {
      var center = document.getElementById("column-center");
      if (center) {
        var pad = center.style.getPropertyValue("--page-chats-padding");
        if (pad === "0px") center.style.removeProperty("--page-chats-padding");
      }
      var rootPad = root.style.getPropertyValue("--page-chats-padding");
      if (rootPad === "0px") root.style.removeProperty("--page-chats-padding");
    } catch (e) {}
    try { window.dispatchEvent(new Event("resize")); } catch (e) {}
    return {
      ok: true,
      mode: "chrome_top200_bottom100",
      top_gap: ${TG_TOP_SIDE_GAP},
      bottom_gap: ${TG_BOTTOM_SIDE_GAP},
      bubble_gap: ${TG_CHAT_SIDE_GAP}
    };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
})()`;
