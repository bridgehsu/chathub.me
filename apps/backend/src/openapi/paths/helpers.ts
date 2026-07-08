/** OpenAPI 路径/参数构建辅助函数。 */
import { bearerSecurity, errorResponses } from "../schemas.js";

export type Op = Record<string, unknown>;

export function authed(summary: string, tags: string[], extra: Op = {}): Op {
  return { summary, tags, security: bearerSecurity, ...extra };
}

export function jsonBody(schemaRef: string, description?: string, required = true): Op {
  return {
    requestBody: {
      required,
      description,
      content: { "application/json": { schema: { $ref: schemaRef } } }
    }
  };
}

export function ok200(desc = "请求成功"): Op {
  return {
    responses: {
      200: { description: desc, content: { "application/json": { schema: { $ref: "#/components/schemas/OkResponse" } } } },
      ...errorResponses
    }
  };
}

export function created201(desc = "资源创建成功"): Op {
  return {
    responses: {
      201: { description: desc, content: { "application/json": { schema: { $ref: "#/components/schemas/OkResponse" } } } },
      ...errorResponses
    }
  };
}

/** 查询参数（带中文说明）。 */
export function q(name: string, desc: string, schema: Record<string, unknown>, required = false): Op {
  return { name, in: "query", description: desc, required, schema };
}

/** 路径参数（带中文说明）。 */
export function p(name: string, desc: string): Op {
  return { name, in: "path", description: desc, required: true, schema: { type: "string" } };
}

/** RBAC 权限说明段落。 */
export function rbac(cap: string, roles: string): string {
  return `**所需权限**：\`${cap}\`（${roles}）`;
}

/** 安全红线说明。 */
export const SECURITY_NOTE = "**安全红线**：本接口不接收、不存储、不返回聊天原文；仅处理脱敏文本、hash 或 fingerprint。";

/** 统一响应格式说明。 */
export const RESPONSE_FORMAT = "统一响应格式：`{ ok: true, data: ... }`；失败时 `{ ok: false, error, reqId }`。";
