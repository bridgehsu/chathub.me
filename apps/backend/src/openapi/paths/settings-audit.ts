import { authed, jsonBody, ok200, q, rbac, SECURITY_NOTE, type Op } from "./helpers.js";

export const settingsPaths: Record<string, Op> = {
  "/settings/integrations": {
    get: authed("读取集成设置（脱敏）", ["Settings · 系统设置"], {
      operationId: "settingsIntegrationsGet",
      description: [
        "读取翻译与 AI 集成配置。",
        rbac("SETTINGS_READ", "Admin / Manager / Agent 可读"),
        "",
        "- Google 翻译 API Key、各 AI 提供商 Key **不回显明文**，仅返回是否已配置、模型名等",
        "- 对应 admin-web「AI 设置」页面"
      ].join("\n"),
      ...ok200("脱敏后的 integrations DTO")
    }),
    patch: authed("更新集成设置", ["Settings · 系统设置"], {
      operationId: "settingsIntegrationsPatch",
      description: [
        "部分更新翻译 / AI 集成配置。",
        rbac("SETTINGS_UPDATE", "仅 Admin"),
        "",
        "可配置项包括：",
        "- `translation.google.api_key` — Google Cloud Translation",
        "- `translation.ai_translator` — AI 翻译引擎开关与模型",
        "- `ai.providers.*` — OpenAI / Anthropic / Claude Code / Custom",
        "- `ai.multi_agent` — 多 Agent 编排",
        "",
        "敏感 Key 加密存储；更新写 SYSTEM_SETTING_UPDATED 审计（不记录 Key 明文）。"
      ].join("\n"),
      ...jsonBody("#/components/schemas/IntegrationSettingsPatch", "部分更新字段"),
      ...ok200("更新后的脱敏配置")
    })
  }
};

export const auditPaths: Record<string, Op> = {
  "/audit/events": {
    post: authed("上报审计事件", ["Audit · 审计"], {
      operationId: "auditEventsCreate",
      description: [
        "Desktop 客户端主动上报审计事件。",
        "",
        "- `action_type` 须在服务端白名单内，否则 400",
        "- `metadata` 键名白名单校验，未知键拒绝",
        SECURITY_NOTE,
        "",
        "典型场景：翻译请求、DLP 命中、脱敏操作等。"
      ].join("\n"),
      ...jsonBody("#/components/schemas/AuditEventRequest", "审计事件载荷"),
      responses: {
        201: { description: "事件已入库", content: { "application/json": { schema: { $ref: "#/components/schemas/OkResponse" } } } },
        400: { description: "unsupported_action_type / audit_metadata_rejected" }
      }
    })
  },
  "/audit/logs": {
    get: authed("查询审计日志", ["Audit · 审计"], {
      operationId: "auditLogsList",
      description: [
        "分页查询本租户审计日志，支持多维度过滤。",
        rbac("AUDIT_READ", "Admin / Manager 查全员；Agent 仅查自己"),
        "",
        "- Agent 不可通过 `user_id` 查询他人日志（403 + PERMISSION_DENIED 审计）",
        "- 返回 `metadata_summary` 为解密后的摘要，不含聊天原文",
        "- IP / User-Agent 以 hash 形式存储"
      ].join("\n"),
      parameters: [
        q("action_type", "按动作类型过滤（如 AUTH_LOGIN、TRANSLATION_REQUEST）", { type: "string" }),
        q("role", "按角色过滤", { type: "string", enum: ["Admin", "Manager", "Agent"] }),
        q("user_id", "按用户 ID 过滤（Agent 不可用）", { type: "string" }),
        q("resource_type", "资源类型", { type: "string" }),
        q("reason_code", "原因码", { type: "string" }),
        q("date_from", "起始时间（ISO 8601）", { type: "string", format: "date-time" }),
        q("date_to", "结束时间（ISO 8601）", { type: "string", format: "date-time" }),
        q("platform", "平台（metadata 内过滤）", { type: "string" }),
        q("severity", "严重级别（metadata 内过滤）", { type: "string" }),
        q("page", "页码，从 1 开始", { type: "integer", default: 1 }),
        q("page_size", "每页条数，最大 100", { type: "integer", default: 50 })
      ],
      ...ok200("审计日志列表 + pagination")
    })
  }
};
