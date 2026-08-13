import type { FastifyRequest } from "fastify";
import { hashForLookup } from "../common/utils/encryption.js";

/** 从请求头提取 agent 设备 token 并返回其哈希值；头部缺失或空则返回 null。 */
export function agentTokenHash(req: FastifyRequest): string | null {
  const value = req.headers["x-monitor-device-token"];
  const token = typeof value === "string" && value.length > 0 ? value : null;
  return token !== null ? hashForLookup(token) : null;
}
