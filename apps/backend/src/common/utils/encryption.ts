import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

/*
 * 字段级 AES-256-GCM 加密 + HMAC lookup hash（MVP 4）。
 * master key 缺失/非法 → 抛错（启动失败）。封装含 version 支持 key rotation。
 */
const VERSION = 1;

function masterKey(): Buffer {
  const raw = process.env.HX_MASTER_KEY ?? "";
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("HX_MASTER_KEY must be base64 of exactly 32 bytes");
  return key;
}
function lookupKey(): Buffer {
  const raw = process.env.HX_LOOKUP_KEY ?? "";
  const key = Buffer.from(raw, "base64");
  if (key.length < 16) throw new Error("HX_LOOKUP_KEY missing or too short");
  return key;
}

export function assertKeys(): void {
  masterKey();
  lookupKey();
}

export interface EncPayload {
  v: number;
  iv: string;
  tag: string;
  ct: string;
}

export function encryptJson(obj: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey(), iv);
  const pt = Buffer.from(JSON.stringify(obj), "utf8");
  const ct = Buffer.concat([cipher.update(pt), cipher.final()]);
  const tag = cipher.getAuthTag();
  const payload: EncPayload = { v: VERSION, iv: iv.toString("base64"), tag: tag.toString("base64"), ct: ct.toString("base64") };
  return JSON.stringify(payload);
}

export function decryptJson<T = unknown>(payloadStr: string): T {
  const payload = JSON.parse(payloadStr) as EncPayload;
  const iv = Buffer.from(payload.iv, "base64");
  const tag = Buffer.from(payload.tag, "base64");
  const ct = Buffer.from(payload.ct, "base64");
  const decipher = createDecipheriv("aes-256-gcm", masterKey(), iv);
  decipher.setAuthTag(tag);
  const pt = Buffer.concat([decipher.update(ct), decipher.final()]); // 篡改 → 抛错(GCM 认证)
  return JSON.parse(pt.toString("utf8")) as T;
}

/** 可检索脱敏匹配：HMAC-SHA256（不可逆，不含明文）。 */
export function hashForLookup(value: string): string {
  return createHmac("sha256", lookupKey()).update(value).digest("base64");
}
