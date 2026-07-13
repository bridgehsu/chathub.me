/** 按换行拆分文字素材，空行忽略。 */
export function parseTextSegments(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** 文字素材展示名称（默认等于内容，超长截断）。 */
export function textMaterialName(content: string): string {
  const normalized = content.trim().replace(/\s+/g, " ");
  if (normalized.length <= 255) return normalized;
  return `${normalized.slice(0, 252)}...`;
}

export function buildTextBatchRemark(baseRemark: string | null | undefined, sourceLabel: string, index: number, total: number): string | null {
  const parts: string[] = [];
  if (baseRemark?.trim()) parts.push(baseRemark.trim());
  parts.push(`${sourceLabel} #${index + 1}/${total}`);
  return parts.join(" | ");
}
