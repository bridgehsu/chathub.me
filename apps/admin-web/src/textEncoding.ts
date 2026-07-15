/** 浏览器侧 txt 解码：UTF-8 / BOM / GB18030（中文 Windows 记事本 ANSI）。 */

export function isValidUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

function tryGb18030(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("gb18030").decode(bytes);
  } catch {
    return null;
  }
}

export function decodeTextBytes(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";

  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  }

  // 非 fatal UTF-8：非法字节会变成 U+FFFD；历史 GBK 文件常带 charset=utf-8 被误标
  const asUtf8 = new TextDecoder("utf-8").decode(bytes);
  if (isValidUtf8(bytes) && !asUtf8.includes("\uFFFD")) {
    return asUtf8;
  }

  const asGbk = tryGb18030(bytes);
  if (asGbk != null && !asGbk.includes("\uFFFD")) return asGbk;
  if (asGbk != null && asUtf8.includes("\uFFFD")) return asGbk;
  return asUtf8;
}

export async function readFileAsDecodedText(file: Blob): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  return decodeTextBytes(buf);
}
