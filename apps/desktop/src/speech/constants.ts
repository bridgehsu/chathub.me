/** 与后端对齐：超过该时长走异步分段流式任务。 */
export const LONG_SPEECH_THRESHOLD_MS = 55_000;

/** 粗估 LINEAR16 16kHz mono WAV 时长（桌面端转码后常见）。 */
export function estimateWavDurationMsFromBase64(contentBase64: string): number {
  const raw = contentBase64.includes("base64,")
    ? contentBase64.slice(contentBase64.indexOf("base64,") + 7)
    : contentBase64;
  const bytes = Math.floor((raw.length * 3) / 4);
  // 44 字节头 + 32000 B/s
  return Math.max(0, Math.round(((bytes - 44) / 32_000) * 1000));
}
