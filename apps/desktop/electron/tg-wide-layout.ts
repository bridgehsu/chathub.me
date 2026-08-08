/**
 * 气泡加宽：保持现状。
 * 顶栏左右各收约 200px；底栏左右各收约 100px。只作用 #column-center。
 *
 * 注入开关：telegram-view.ts → TG_CUSTOM_LAYOUT_ENABLED
 *（当前 false：不注入本文件样式，使用 Telegram Web 原生 UI）
 */

const TG_CHAT_SIDE_GAP = 30;
/** 底栏相对中间列左右各收约 100px */
const TG_BOTTOM_SIDE_GAP = 200;
/** 顶栏相对中间列左右各收约 200px */
const TG_TOP_SIDE_GAP = 400;

export const TG_WIDE_LAYOUT_CSS = `
/* ========== 视口链：恢复会话后防止中间列高于 WebContents 视口，把发送钮裁掉 ========== */
html.hx-tg-wide,
html.hx-tg-wide body {
  height: 100% !important;
  max-height: 100% !important;
  overflow: hidden !important;
  box-sizing: border-box !important;
}
html.hx-tg-wide #page-chats,
html.hx-tg-wide .page-chats,
html.hx-tg-wide #main-columns {
  height: 100% !important;
  max-height: 100% !important;
  min-height: 0 !important;
  box-sizing: border-box !important;
}
html.hx-tg-wide #column-center {
  height: 100% !important;
  max-height: 100% !important;
  min-height: 0 !important;
  box-sizing: border-box !important;
  overflow: hidden !important;
}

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

/* ========== 底栏：只缩最外层；内层 100% 同行，避免发送钮掉到下一行被裁切 ========== */
html.hx-tg-wide #column-center .chat-input {
  max-width: calc(100% - ${TG_BOTTOM_SIDE_GAP}px) !important;
  width: calc(100% - ${TG_BOTTOM_SIDE_GAP}px) !important;
  margin-inline: auto !important;
  margin-left: auto !important;
  margin-right: auto !important;
  margin-bottom: 0 !important;
  border-radius: 12px !important;
  box-sizing: border-box !important;
  flex-shrink: 0 !important;
  z-index: 6 !important;
}
html.hx-tg-wide #column-center .chat-input .chat-input-container,
html.hx-tg-wide #column-center .chat-input .rows-wrapper,
html.hx-tg-wide #column-center .chat-input .new-message-wrapper {
  max-width: 100% !important;
  width: 100% !important;
  margin-left: 0 !important;
  margin-right: 0 !important;
  box-sizing: border-box !important;
}
html.hx-tg-wide #column-center .chat-input .rows-wrapper,
html.hx-tg-wide #column-center .chat-input .new-message-wrapper {
  display: flex !important;
  flex-wrap: nowrap !important;
  align-items: flex-end !important;
}
html.hx-tg-wide #column-center .chat-input .btn-send-container,
html.hx-tg-wide #column-center .chat-input button.btn-send {
  flex: 0 0 auto !important;
  align-self: center !important;
  visibility: visible !important;
  opacity: 1 !important;
}
`;

/**
 * sessionReady / setBounds / 打开会话后：按视口（可强制用 Host bounds）重算 --vh，
 * 并强制 html→page→columns 高度链，清掉白壳像素 min-height 导致的底栏裁切。
 *
 * 日志已证：setBounds height=808 时 guest 常仍报 win_h=762（差 ~46px），
 * 必须允许传入 forceH 与 Host 对齐。
 *
 * 同步 measure 会在 tweb 重排前读到旧几何（overflow≈16 且 transform 无效）；
 * 因此整段 settle 在双 rAF 后再量、再修。
 */
export function buildTgViewportSettleJs(opts?: { forceW?: number; forceH?: number }): string {
  const forceW = typeof opts?.forceW === "number" && opts.forceW > 0 ? Math.round(opts.forceW) : 0;
  const forceH = typeof opts?.forceH === "number" && opts.forceH > 0 ? Math.round(opts.forceH) : 0;
  return `(() => {
  var forceW = ${forceW};
  var forceH = ${forceH};
  var innerW = window.innerWidth || 0;
  var innerH = window.innerHeight || 0;
  // 优先 Host bounds：guest innerHeight 常比 setBounds 矮一截（日志差 ~46px）
  var w = forceW > 0 ? forceW : innerW;
  var h = forceH > 0 ? forceH : innerH;
  var root = document.documentElement;
  var body = document.body;
  function fitPx(el, px) {
    if (!el || !el.style || !(px > 0)) return;
    el.style.height = px + "px";
    el.style.maxHeight = px + "px";
    el.style.minHeight = "0px";
    el.style.boxSizing = "border-box";
  }
  function applyH(px) {
    if (!(px > 0)) return;
    var vhUnit = Math.max(1, px / 100);
    if (root) {
      root.style.setProperty("--vh", vhUnit + "px");
      root.style.setProperty("--window-height", px + "px");
      root.style.setProperty("--window-width", w + "px");
      root.style.setProperty("--height", px + "px");
      root.style.height = px + "px";
      root.style.maxHeight = px + "px";
      root.style.minHeight = "0px";
      root.style.overflow = "hidden";
    }
    if (body) {
      fitPx(body, px);
      body.style.overflow = "hidden";
      body.style.removeProperty("min-height");
    }
    var page = document.getElementById("page-chats") || document.querySelector(".page-chats");
    fitPx(page, px);
    if (page && page.style) {
      page.style.width = "100%";
      page.style.removeProperty("min-height");
    }
    fitPx(document.getElementById("main-columns"), px);
    fitPx(document.getElementById("column-center"), px);
    var left = document.getElementById("column-left");
    if (left && left.style) {
      left.style.removeProperty("width");
      left.style.removeProperty("flex");
      fitPx(left, px);
    }
  }
  function measure() {
    var inp = document.querySelector("#column-center .chat-input, .chat-input");
    var snd = document.querySelector(
      "#column-center .chat-input .btn-send-container, #column-center .chat-input button.btn-send, .chat-input button.btn-send"
    );
    return {
      input: inp,
      send: snd,
      rect: inp ? inp.getBoundingClientRect() : null,
      sendRect: snd ? snd.getBoundingClientRect() : null
    };
  }
  function runAfterPaint(fn) {
    return new Promise(function (resolve) {
      var raf = window.requestAnimationFrame || function (cb) { return setTimeout(cb, 16); };
      raf.call(window, function () {
        raf.call(window, function () { resolve(fn()); });
      });
    });
  }
  try {
    applyH(h);
    var input0 = document.querySelector("#column-center .chat-input, .chat-input");
    if (input0 && input0.style) {
      input0.style.marginBottom = "0px";
      input0.style.flexShrink = "0";
    }
    try { window.dispatchEvent(new Event("resize")); } catch (eR) {}
    return runAfterPaint(function () {
      var m = measure();
      var rect = m.rect;
      var sendRect = m.sendRect;
      var input = m.input;
      var overflow = 0;
      if (h > 0) {
        if (rect && rect.bottom > h + 1) overflow = Math.max(overflow, rect.bottom - h);
        if (sendRect && sendRect.bottom > h + 1) overflow = Math.max(overflow, sendRect.bottom - h);
      }
      if (overflow > 0) {
        h = Math.max(320, Math.floor(h - overflow - 8));
        applyH(h);
        try { window.dispatchEvent(new Event("resize")); } catch (eR2) {}
      }
      return runAfterPaint(function () {
        m = measure();
        rect = m.rect;
        sendRect = m.sendRect;
        input = m.input;
        var clipped = !!(rect && h > 0 && rect.bottom > h + 2);
        if (clipped && input && input.style) {
          var dy = Math.min(96, Math.ceil(rect.bottom - h + 6));
          input.style.transform = "translateY(-" + dy + "px)";
          m = measure();
          rect = m.rect;
          sendRect = m.sendRect;
          clipped = !!(rect && h > 0 && rect.bottom > h + 2);
        } else if (input && input.style && !clipped) {
          input.style.removeProperty("transform");
        }
        var sendVisible = !!(
          sendRect &&
          h > 0 &&
          sendRect.height > 8 &&
          sendRect.bottom <= h + 2 &&
          sendRect.top >= -2
        );
        return {
          ok: true,
          win_w: w,
          win_h: h,
          inner_w: innerW,
          inner_h: innerH,
          force_h: forceH,
          has_input: !!input,
          input_bottom: rect ? Math.round(rect.bottom) : -1,
          input_height: rect ? Math.round(rect.height) : -1,
          send_bottom: sendRect ? Math.round(sendRect.bottom) : -1,
          send_visible: sendVisible,
          clipped: clipped,
          overflow_px: Math.round(overflow)
        };
      });
    });
  } catch (e) {
    return Promise.resolve({ ok: false, error: String(e).slice(0, 120) });
  }
})()`;
}

/** 无强制尺寸时的默认 settle（兼容旧调用） */
export const TG_VIEWPORT_SETTLE_JS = buildTgViewportSettleJs();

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
      if (center && center.style) {
        var pad = center.style.getPropertyValue("--page-chats-padding");
        if (pad === "0px") center.style.removeProperty("--page-chats-padding");
      }
      var rootPad = root.style.getPropertyValue("--page-chats-padding");
      if (rootPad === "0px") root.style.removeProperty("--page-chats-padding");
    } catch (ePad) {}
    try {
      var nested = document.querySelectorAll(
        "#column-center .chat-input .chat-input-container, #column-center .chat-input .rows-wrapper, #column-center .chat-input .new-message-wrapper"
      );
      for (var i = 0; i < nested.length; i++) {
        var el = nested[i];
        if (el && el.style) {
          el.style.width = "100%";
          el.style.maxWidth = "100%";
          el.style.marginLeft = "0px";
          el.style.marginRight = "0px";
        }
      }
    } catch (eW) {}
    try { window.dispatchEvent(new Event("resize")); } catch (eR) {}
    return { ok: true, layout: "chrome_top200_bottom_send_visible" };
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 120) };
  }
})()`;
