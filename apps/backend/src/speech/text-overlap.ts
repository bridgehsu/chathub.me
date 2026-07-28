import { TEXT_OVERLAP_CONFIG } from "./constants.js";
import type { TextMergeResult } from "./types.js";

function normalizeForCompare(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

/** 相邻片段重叠去重：宁可保留，不可误删。 */
export function removeTextOverlap(previousText: string, currentText: string): TextMergeResult {
  const prev = (previousText || "").trim();
  const curr = (currentText || "").trim();
  if (!curr) return { appendText: "", duplicateText: "", confidence: 1 };
  if (!prev) return { appendText: curr, duplicateText: "", confidence: 1 };

  const prevTail = Array.from(prev).slice(-TEXT_OVERLAP_CONFIG.maxCompareCharacters).join("");
  const currHead = Array.from(curr).slice(0, TEXT_OVERLAP_CONFIG.maxCompareCharacters).join("");
  const prevNorm = normalizeForCompare(prevTail);
  const currNorm = normalizeForCompare(currHead);

  let bestLen = 0;
  const max = Math.min(prevNorm.length, currNorm.length);
  for (let len = max; len >= TEXT_OVERLAP_CONFIG.minimumOverlapCharacters; len -= 1) {
    const suffix = prevNorm.slice(-len);
    const prefix = currNorm.slice(0, len);
    if (suffix === prefix) {
      bestLen = len;
      break;
    }
  }

  if (bestLen < TEXT_OVERLAP_CONFIG.minimumOverlapCharacters) {
    return { appendText: curr, duplicateText: "", confidence: 0 };
  }

  // 精确后缀/前缀匹配：直接采纳（相似度阈值留给未来模糊匹配）
  const currChars = Array.from(curr);
  const ratio = currChars.length / Math.max(1, currNorm.length);
  const cut = Math.min(currChars.length, Math.round(bestLen * ratio));
  const duplicateText = currChars.slice(0, cut).join("");
  const appendText = currChars.slice(cut).join("").trimStart();
  const confidence = bestLen / Math.max(1, Math.min(prevNorm.length, currNorm.length));
  if (!appendText && confidence < TEXT_OVERLAP_CONFIG.similarityThreshold) {
    // 切光了但把握不足：保留原文，避免误删整段
    return { appendText: curr, duplicateText: "", confidence };
  }
  return { appendText: appendText || "", duplicateText, confidence: Math.max(confidence, 0.9) };
}
