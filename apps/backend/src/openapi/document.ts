import { openApiPaths } from "./paths/index.js";
import { openApiSchemas } from "./schemas.js";

/** 完整 OpenAPI 3.0 文档（供 @fastify/swagger 使用）。 */
export const openApiDocument = {
  openapi: "3.0.3",
  info: {
    title: "HX Translator Backend API",
    description: [
      "# HX Translator 后端 API",
      "",
      "多平台翻译客服工作台的后端 REST 接口，服务 **admin-web**（后台管理）与 **desktop**（Electron 客户端）。",
      "",
      "## 认证方式",
      "",
      "1. 调用 `POST /auth/login` 获取 `access` 与 `refresh` token",
      "2. 后续请求 Header：`Authorization: Bearer <access_token>`",
      "3. access 过期后调用 `POST /auth/refresh` 轮换 refresh token",
      "",
      "无需认证的接口：`/health`、`/version`、`/auth/login`、`/auth/refresh`",
      "",
      "## 统一响应格式",
      "",
      "| 场景 | 格式 |",
      "|------|------|",
      "| 成功 | `{ ok: true, data: ... }` |",
      "| 失败 | `{ ok: false, error: \"错误码\", reqId: \"uuid\" }` |",
      "",
      "常见错误码：`invalid_request` · `invalid_credentials` · `unauthorized` · `forbidden` · `not_found` · `token_stale`",
      "",
      "## RBAC 角色",
      "",
      "| 角色 | 说明 |",
      "|------|------|",
      "| **Admin** | 租户管理员，全部配置权限 |",
      "| **Manager** | 主管，只读 DLP/审计/术语，不可改设置 |",
      "| **Agent** | 客服，仅操作自己相关数据 |",
      "",
      "## 安全红线",
      "",
      "- 翻译 / 审计 / DLP 接口 **不接受聊天原文**",
      "- 仅处理脱敏文本（redacted_text）、fingerprint hash、敏感类型枚举",
      "- API Key / 密码 / 邮箱明文加密存储，响应脱敏",
      "",
      "## 本地调试",
      "",
      "Swagger UI：**http://localhost:4000/docs**",
      "",
      "管理员初始账号见 `apps/backend/.env` 的 `HX_SEED_ADMIN_PASSWORD`。"
    ].join("\n"),
    version: "0.1.0",
    contact: { name: "HX Translator", url: "https://github.com/hx-translator" }
  },
  servers: [
    { url: "http://127.0.0.1:4000", description: "本地开发（127.0.0.1）" },
    { url: "http://localhost:4000", description: "本地开发（localhost）" }
  ],
  tags: [
    { name: "Health · 健康检查", description: "服务存活探测与版本信息，无需认证" },
    { name: "Auth · 认证", description: "登录、Token 刷新、登出、当前用户" },
    { name: "Users · 用户管理", description: "子账号 CRUD 与 RBAC 权限矩阵" },
    { name: "Settings · 系统设置", description: "Google 翻译 / AI 提供商集成配置（admin-web AI 设置页）" },
    { name: "Audit · 审计", description: "审计事件上报与日志查询；不含聊天原文" },
    { name: "DLP · 数据防泄漏", description: "三级 DLP 策略、评估、告警与统计（M3.11）" },
    { name: "Translation · 客户端翻译", description: "Desktop 调用的核心翻译与缓存接口（MVP5）" },
    { name: "Translation Admin · 翻译管理", description: "翻译策略、用量、配额告警与媒体预检" },
    { name: "Translation Quality · 翻译质量", description: "质量事件上报与统计（MVP5.6）" },
    { name: "Glossary · 术语表", description: "自定义术语映射，翻译时优先匹配" },
    { name: "Protected Terms · 保护词", description: "品牌词等必须在译文中保留的原词" },
    { name: "Blocked Terms · 黑名单词", description: "译文中禁止出现的词条" }
  ],
  paths: openApiPaths,
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
        description: "从 POST /auth/login 响应的 data.access 字段获取；填入 Swagger Authorize 对话框（不含 Bearer 前缀）"
      }
    },
    schemas: openApiSchemas
  }
};
