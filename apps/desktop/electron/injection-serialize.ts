/** Rewrite CommonJS-serialized functions for browser IIFE injection (local vars only). */
export function serializeForInjection(fn: { toString(): string }): string {
  let s = fn.toString();
  const reps: Array<[RegExp, string]> = [
    [/exports\.TG_CONV_ROOT_SELS/g, "TG_CONV_ROOT_SELS"],
    [/exports\.TG_MSG_SELS/g, "TG_MSG_SELS"],
    [/exports\.TG_TEXT_SELS/g, "TG_TEXT_SELS"],
    [/exports\.TG_COMPOSE_SELS/g, "TG_COMPOSE_SELS"],
    [/exports\.TG_SEND_SELS/g, "TG_SEND_SELS"],
    [/exports\.TG_RECENT_DLP_VERSION/g, "TG_RECENT_DLP_VERSION"],
    [/exports\.TG_AUTO_REDACTION_VERSION/g, "TG_AUTO_REDACTION_VERSION"],
    [/exports\.RECENT_DLP_THRESHOLD/g, "RECENT_DLP_THRESHOLD"],
    [/exports\.RECENT_WINDOW_SIZE/g, "RECENT_WINDOW_SIZE"],
    [/exports\.ENGLISH_NUMBER_WORDS/g, "ENGLISH_NUMBER_WORDS"],
    [/exports\.stripRecentDlpTimeNoise/g, "stripRecentDlpTimeNoise"],
    [/tg_adapter_js_1\.TG_CONV_ROOT_SELS/g, "TG_CONV_ROOT_SELS"],
    [/tg_adapter_js_1\.TG_MSG_SELS/g, "TG_MSG_SELS"],
    [/tg_adapter_js_1\.TG_TEXT_SELS/g, "TG_TEXT_SELS"],
    [/tg_adapter_js_1\.TG_COMPOSE_SELS/g, "TG_COMPOSE_SELS"],
    [/tg_adapter_js_1\.TG_SEND_SELS/g, "TG_SEND_SELS"],
    [/tg_adapter_js_1\.firstHit/g, "firstHit"],
    [/tg_adapter_js_1\.getTgConversationRoot/g, "getTgConversationRoot"],
    [/tg_adapter_js_1\.findTgMessageBubbles/g, "findTgMessageBubbles"],
    [/tg_adapter_js_1\.getTgBubbleTextContainer/g, "getTgBubbleTextContainer"],
    [/tg_adapter_js_1\.sanitizeTgMessagePlainText/g, "sanitizeTgMessagePlainText"],
    [/tg_adapter_js_1\.readTgBubbleText/g, "readTgBubbleText"],
    [/tg_adapter_js_1\.isTgOutgoingBubble/g, "isTgOutgoingBubble"],
    [/exports\.isTgOutgoingBubble/g, "isTgOutgoingBubble"],
    [/numeric_sequence_detector_js_1\.detectNumericRisk/g, "detectNumericRisk"],
    [/numeric_sequence_detector_js_1\.aggregateRecentRisk/g, "aggregateRecentRisk"],
    [/numeric_sequence_detector_js_1\.stripRecentDlpTimeNoise/g, "stripRecentDlpTimeNoise"],
    [/numeric_sequence_detector_js_1\.RECENT_DLP_THRESHOLD/g, "RECENT_DLP_THRESHOLD"],
    [/numeric_sequence_detector_js_1\.RECENT_WINDOW_SIZE/g, "RECENT_WINDOW_SIZE"],
    [/numeric_sequence_detector_js_1\.ENGLISH_NUMBER_WORDS/g, "ENGLISH_NUMBER_WORDS"],
    [/wa_visible_redaction_js_1\.hashStr/g, "hashStr"],
    [/redaction_js_1\.redactText/g, "redactText"],
    [/bip39_english_js_1\.BIP39_ENGLISH_WORDS/g, "BIP39_ENGLISH_WORDS"],
    [/\(\s*0\s*,\s*([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\s*\)/g, "$2"]
  ];
  for (const [re, rep] of reps) s = s.replace(re, rep);
  return s;
}
