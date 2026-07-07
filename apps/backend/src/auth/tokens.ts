import jwt from "jsonwebtoken";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Access(JWT, 15m) + Refresh(随机, 只存 hash)。payload 不含敏感字段。 */
const ACCESS_TTL_SEC = 15 * 60;

export interface AccessPayload {
  sub: string;
  tenant_id: string;
  role: string;
  permission_version: number;
  token_type: "access";
}

function jwtSecret(): string {
  const s = process.env.HX_JWT_SECRET;
  if (!s || s.length < 16) throw new Error("HX_JWT_SECRET missing/too short");
  return s;
}
function refreshKey(): Buffer {
  const k = Buffer.from(process.env.HX_LOOKUP_KEY ?? "", "base64");
  if (k.length < 16) throw new Error("HX_LOOKUP_KEY missing");
  return k;
}

export function signAccess(p: Omit<AccessPayload, "token_type">): string {
  return jwt.sign({ ...p, token_type: "access" }, jwtSecret(), { expiresIn: ACCESS_TTL_SEC });
}

export function verifyAccess(token: string): AccessPayload {
  const decoded = jwt.verify(token, jwtSecret()) as AccessPayload;
  if (decoded.token_type !== "access") throw new Error("wrong_token_type");
  return decoded;
}

export function generateRefresh(): string {
  return randomBytes(32).toString("base64url");
}
export function hashRefresh(token: string): string {
  return createHmac("sha256", refreshKey()).update(token).digest("base64");
}
export function refreshExpiry(): Date {
  return new Date(Date.now() + 7 * 24 * 3600 * 1000);
}
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a), bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
