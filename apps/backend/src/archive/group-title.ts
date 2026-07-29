/**
 * 群标题质量：拒收电话号/脱敏号等噪声，避免多端同步把「查看/重读」打成标题变更。
 */

export function isWeakGroupTitle(title: string | null | undefined): boolean {
  const s = String(title ?? "").trim();
  if (!s) return true;
  // +86 ***0943、带星号脱敏号
  if (/\*{2,}/.test(s) && /\d/.test(s)) return true;
  // 成员昵称拼接（如「A、B」）不是正式群名
  if (/[、,]/.test(s) && s.split(/[、,]/).filter((p) => p.trim()).length >= 2) return true;
  const compact = s.replace(/\s/g, "");
  const digits = compact.replace(/\D/g, "");
  // 几乎全是数字的「标题」视作电话
  if (digits.length >= 8 && digits.length >= Math.ceil(compact.length * 0.6)) return true;
  return false;
}

/** 相对已存标题，决定是否采纳入站标题并记「标题变更」 */
export function resolveIncomingGroupTitle(
  incoming: string | undefined | null,
  existingDecrypted: string | null | undefined
): { accept: string | null; changed: boolean } {
  const inc = String(incoming ?? "").trim();
  const prev = String(existingDecrypted ?? "").trim();
  if (!inc) return { accept: null, changed: false };
  if (inc === prev) return { accept: null, changed: false };
  // 已有正式标题时，不接受弱标题覆盖（多客服同步抖动）
  if (isWeakGroupTitle(inc) && prev && !isWeakGroupTitle(prev)) {
    return { accept: null, changed: false };
  }
  return { accept: inc, changed: true };
}
