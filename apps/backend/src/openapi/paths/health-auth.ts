import { errorResponses } from "../schemas.js";
import { RESPONSE_FORMAT, type Op } from "./helpers.js";

export const healthPaths: Record<string, Op> = {
  "/health": {
    get: {
      operationId: "healthCheck",
      summary: "健康检查",
      description: [
        "探测后端服务是否存活，供负载均衡 / 监控探针使用。",
        "无需认证。",
        RESPONSE_FORMAT
      ].join("\n\n"),
      tags: ["Health · 健康检查"],
      responses: {
        200: {
          description: "服务正常运行",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  ok: { type: "boolean", example: true, description: "是否成功" },
                  status: { type: "string", example: "healthy", description: "健康状态" },
                  ts: { type: "string", format: "date-time", description: "服务器当前时间（ISO 8601）" }
                }
              },
              example: { ok: true, status: "healthy", ts: "2026-07-07T04:00:00.000Z" }
            }
          }
        }
      }
    }
  },
  "/version": {
    get: {
      operationId: "versionInfo",
      summary: "版本信息",
      description: "返回后端名称、语义化版本号与当前 MVP 阶段标识。无需认证。",
      tags: ["Health · 健康检查"],
      responses: {
        200: {
          description: "版本元数据",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  ok: { type: "boolean" },
                  name: { type: "string", example: "hx-backend", description: "服务名称" },
                  version: { type: "string", example: "0.1.0", description: "包版本号" },
                  stage: { type: "string", example: "MVP4", description: "当前里程碑阶段" }
                }
              }
            }
          }
        }
      }
    }
  }
};

export const authPaths: Record<string, Op> = {
  "/auth/login": {
    post: {
      operationId: "authLogin",
      summary: "用户登录",
      description: [
        "使用用户名和密码换取 JWT Access Token 与 Refresh Token。",
        "",
        "- 用户名不存在与密码错误返回**相同**的 401（`invalid_credentials`），防止账号枚举",
        "- 登录成功/失败均写入审计日志（仅存 username hash，不存明文密码）",
        "- Access Token 放入 Header：`Authorization: Bearer <access>`",
        "",
        "**无需认证**"
      ].join("\n"),
      tags: ["Auth · 认证"],
      requestBody: {
        required: true,
        description: "登录凭证",
        content: { "application/json": { schema: { $ref: "#/components/schemas/LoginRequest" } } }
      },
      responses: {
        200: { description: "登录成功，返回 token 与用户信息", content: { "application/json": { schema: { $ref: "#/components/schemas/LoginResponse" } } } },
        401: { description: "用户名或密码错误", content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } } },
        400: errorResponses[400]
      }
    }
  },
  "/auth/refresh": {
    post: {
      operationId: "authRefresh",
      summary: "刷新 Access Token",
      description: [
        "使用 Refresh Token 换取新的 Access Token 与 Refresh Token（**轮换机制**：旧 refresh 立即作废）。",
        "",
        "**无需认证**（凭 refresh token 本身鉴权）"
      ].join("\n"),
      tags: ["Auth · 认证"],
      requestBody: {
        required: true,
        content: { "application/json": { schema: { $ref: "#/components/schemas/RefreshRequest" } } }
      },
      responses: {
        200: { description: "刷新成功", content: { "application/json": { schema: { $ref: "#/components/schemas/OkResponse" } } } },
        401: errorResponses[401]
      }
    }
  },
  "/auth/logout": {
    post: {
      operationId: "authLogout",
      summary: "登出",
      description: "撤销当前用户所有未过期的 Refresh Token，使已签发的 refresh 失效。需携带有效 Access Token。",
      tags: ["Auth · 认证"],
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: "登出成功", content: { "application/json": { schema: { type: "object", properties: { ok: { type: "boolean", example: true } } } } } },
        401: errorResponses[401]
      }
    }
  },
  "/auth/me": {
    get: {
      operationId: "authMe",
      summary: "当前登录用户",
      description: "根据 Access Token 返回当前用户 ID、角色、租户与 permission_version。账号被禁用返回 401。",
      tags: ["Auth · 认证"],
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: "当前用户摘要", content: { "application/json": { schema: { $ref: "#/components/schemas/OkResponse" } } } },
        401: errorResponses[401]
      }
    }
  }
};
