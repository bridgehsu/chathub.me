/** 文字素材统一按 UTF-8 落库/下发，避免 Windows 记事本 ANSI(GBK) 乱码。 */
export const TEXT_PLAIN_UTF8 = "text/plain; charset=utf-8";

/** 判断是否为合法 UTF-8（fatal）。 */
export function isValidUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/**
 * 解码 txt 字节：识别 BOM；优先 UTF-8；否则按 GB18030（覆盖常见中文 Windows ANSI/GBK）。
 * 结果始终是 JS 字符串，随后应再以 UTF-8 写入存储。
 */
export function decodeTextBytes(input: Buffer | Uint8Array): string {
  const bytes = input instanceof Buffer ? new Uint8Array(input) : input;
  if (bytes.length === 0) return "";

  // UTF-8 BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  // UTF-16 LE BOM
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return Buffer.from(bytes.subarray(2)).toString("utf16le");
  }
  // UTF-16 BE BOM
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = Buffer.alloc(bytes.length - 2);
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      swapped[i - 2] = bytes[i + 1]!;
      swapped[i - 1] = bytes[i]!;
    }
    return swapped.toString("utf16le");
  }

  // 非 fatal：非法 UTF-8 会插入 U+FFFD；历史 GBK 文件常被标成 charset=utf-8
  const asUtf8 = new TextDecoder("utf-8").decode(bytes);
  if (isValidUtf8(bytes) && !asUtf8.includes("\uFFFD")) {
    return asUtf8;
  }

  try {
    const asGbk = new TextDecoder("gb18030").decode(bytes);
    if (!asGbk.includes("\uFFFD")) return asGbk;
    if (asUtf8.includes("\uFFFD")) return asGbk;
    return asUtf8;
  } catch {
    // 极端环境无 gb18030 解码器时回退，避免抛错
    return asUtf8;
  }
}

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
