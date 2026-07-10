"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.M3_SAMPLING_SCRIPT = exports.M3_SAMPLING_VERSION = void 0;
/*
 * MVP 3 / M3.1 只读 DOM 采样脚本（注入登录态 WhatsApp，经 executeJavaScript 执行）。
 * 红线：只读 querySelectorAll 计数；不修改 DOM、不取 textContent 正文、不点击、不插入、不发送。
 * 输出仅限白名单字段。selector_hit_summary 仅含 selector 字符串与计数，无文本。
 * 消息类选择器一律 scope 到会话面板 #main，避免把左侧聊天列表行误计为消息。
 */
exports.M3_SAMPLING_VERSION = "wa-sample-1.1.0";
exports.M3_SAMPLING_SCRIPT = `(function () {
  var main = document.querySelector("#main");
  var count = function (root, sels) {
    var summary = {}; var total = 0;
    sels.forEach(function (s) {
      var n = 0;
      try { n = root ? root.querySelectorAll(s).length : 0; } catch (e) { n = -1; }
      summary[s] = n; if (n > 0) total += n;
    });
    return { total: total, summary: summary };
  };

  // 左侧整体加载（聊天列表/导航存在）
  var loadedSel = ["#pane-side", "[data-testid=\\"chat-list\\"]", "div[aria-label][role=\\"grid\\"]"];
  // 会话面板（#main）存在即"有打开的会话"
  var convSel = ["#main", "#main [data-testid=\\"conversation-panel-messages\\"]", "#main header"];
  // 以下均 scope 到 #main
  var msgSel = ["[data-testid=\\"msg-container\\"]", "div[role=\\"row\\"]", "div.message-in", "div.message-out"];
  var textSel = [".copyable-text span.selectable-text", "span.selectable-text", ".copyable-text", "[dir=\\"auto\\"].selectable-text"];
  var imgSel = ["[data-testid=\\"image-thumb\\"]", "img[src^=\\"blob:\\"]", "[data-testid=\\"media-content\\"]"];
  var quoteSel = ["[data-testid=\\"quoted-message\\"]", "[data-testid=\\"quoted-mention\\"]", ".quoted-mention", "[aria-label*=\\"Quoted\\"]"];
  var reactionSel = ["[data-testid=\\"reactions\\"]", "[data-testid=\\"msg-reaction\\"]", "[aria-label*=\\"reaction\\"]", "span[data-icon^=\\"reaction\\"]"];
  var emojiSel = ["img.emoji", "[data-testid=\\"emoji\\"]", "img[data-plain-text]"];
  var inputSel = ["footer [contenteditable=\\"true\\"]", "[data-testid=\\"conversation-compose-box-input\\"]", "div[contenteditable=\\"true\\"][data-tab]"];
  var sendSel = ["[data-testid=\\"send\\"]", "span[data-icon=\\"send\\"]", "button[aria-label*=\\"Send\\"]", "button[aria-label*=\\"\\u53d1\\u9001\\"]"];

  var loaded = count(document, loadedSel);
  var conv = count(document, convSel);
  var activeConv = !!main;
  var scope = main || document; // 无 #main 时计数为 0（msgSel scope 在 main）

  var msg = count(main, msgSel);
  var text = count(main, textSel);
  var img = count(main, imgSel);
  var quote = count(main, quoteSel);
  var reaction = count(main, reactionSel);
  var emoji = count(main, emojiSel);
  var input = count(scope, inputSel);
  var send = count(scope, sendSel);

  var hit = {};
  [loaded, conv, msg, text, img, quote, reaction, emoji, input, send].forEach(function (g) {
    Object.keys(g.summary).forEach(function (k) { hit[k] = g.summary[k]; });
  });

  var warnings = []; var errors = [];
  if (loaded.total === 0) warnings.push("whatsapp_main_not_detected");
  if (!activeConv) warnings.push("no_open_conversation(open_a_test_chat)");
  if (activeConv && text.total === 0) warnings.push("no_text_bubble_candidates(selector_review_needed)");
  if (activeConv && quote.total === 0) warnings.push("no_quote_candidates(selector_or_none_in_chat)");
  if (activeConv && reaction.total === 0) warnings.push("no_reaction_candidates(selector_or_none_in_chat)");

  return {
    timestamp: new Date().toISOString(),
    url_host: location.host,
    is_whatsapp_loaded: loaded.total > 0,
    active_conversation_detected: activeConv,
    candidate_message_count: msg.total,
    candidate_text_bubble_count: text.total,
    candidate_image_message_count: img.total,
    candidate_quote_count: quote.total,
    candidate_reaction_count: reaction.total,
    candidate_input_count: input.total,
    candidate_send_button_count: send.total,
    selector_hit_summary: hit,
    warnings: warnings,
    errors: errors,
    no_dom_mutation_confirmed: true,
    no_send_action_confirmed: true,
    no_chat_text_logged: true
  };
})()`;
