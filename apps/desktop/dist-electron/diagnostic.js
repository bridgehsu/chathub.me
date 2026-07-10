"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.READONLY_DIAGNOSTIC_SCRIPT = exports.DIAGNOSTIC_VERSION = void 0;
/*
 * 只读 DOM 诊断脚本（注入 WhatsApp 容器，经 executeJavaScript 执行）。
 * 红线：只读 querySelectorAll 计数；不修改 DOM、不取 textContent 正文、不点击、不插入、不发送。
 * 输出仅限白名单字段（见 MVP2_SECURITY_BOUNDARY.md §6）。
 */
exports.DIAGNOSTIC_VERSION = "wa-diag-1.0.0";
exports.READONLY_DIAGNOSTIC_SCRIPT = `(function () {
  var count = function (sels) {
    var summary = {};
    var total = 0;
    sels.forEach(function (s) {
      var n = 0;
      try { n = document.querySelectorAll(s).length; } catch (e) { n = -1; }
      summary[s] = n;
      if (n > 0) total += n;
    });
    return { total: total, summary: summary };
  };

  var loadedSel = ["#pane-side", "[data-testid=\\"chat-list\\"]", "div[aria-label][role=\\"grid\\"]"];
  var msgSel = ["div.message-in", "div.message-out", "[data-testid=\\"msg-container\\"]", ".copyable-text"];
  var textSel = ["span.selectable-text", ".copyable-text span"];
  var imgSel = ["[data-testid=\\"image-thumb\\"]", "img[src^=\\"blob:\\"]"];
  var inputSel = ["footer [contenteditable=\\"true\\"]", "[data-testid=\\"conversation-compose-box-input\\"]", "div[contenteditable=\\"true\\"][data-tab]"];
  var sendSel = ["[data-testid=\\"send\\"]", "span[data-icon=\\"send\\"]", "button[aria-label*=\\"Send\\"]", "button[aria-label*=\\"\\u53d1\\u9001\\"]"];

  var loaded = count(loadedSel);
  var msg = count(msgSel);
  var text = count(textSel);
  var img = count(imgSel);
  var input = count(inputSel);
  var send = count(sendSel);

  var hit = {};
  [loaded, msg, text, img, input, send].forEach(function (g) {
    Object.keys(g.summary).forEach(function (k) { hit[k] = g.summary[k]; });
  });

  var warnings = [];
  if (loaded.total === 0) warnings.push("whatsapp_main_not_detected");
  if (msg.total === 0 && loaded.total > 0) warnings.push("no_message_candidates");

  return {
    timestamp: new Date().toISOString(),
    url_host: location.host,
    is_whatsapp_loaded: loaded.total > 0,
    candidate_message_count: msg.total,
    candidate_text_node_count: text.total,
    candidate_image_message_count: img.total,
    candidate_input_count: input.total,
    candidate_send_button_count: send.total,
    selector_hit_summary: hit,
    warnings: warnings,
    errors: [],
    redaction_applied_to_logs: true,
    no_dom_mutation_confirmed: true,
    no_send_action_confirmed: true
  };
})()`;
