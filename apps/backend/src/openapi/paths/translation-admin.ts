import { authed, jsonBody, ok200, p, q, rbac, SECURITY_NOTE, type Op } from "./helpers.js";

export const translationAdminPaths: Record<string, Op> = {
  "/translation/settings": {
    get: authed("读取翻译策略配置", ["Translation Admin · 翻译管理"], {
      operationId: "translationSettingsGet",
      description: [
        "获取本租户生效的翻译策略（提供商、配额、降级、媒体 OCR/语音开关等）。",
        rbac("SETTINGS_READ", "Admin / Manager / Agent 可读"),
        "",
        "含当前配额使用百分比；Admin 可见完整配置，其他角色可能部分字段脱敏。"
      ].join("\n"),
      ...ok200()
    }),
    patch: authed("更新翻译策略配置", ["Translation Admin · 翻译管理"], {
      operationId: "translationSettingsPatch",
      description: [
        "部分更新翻译策略。",
        rbac("SETTINGS_UPDATE", "仅 Admin"),
        "",
        "可调整：默认语言、超时、重试、日/月配额、告警阈值、媒体 OCR/语音提供商等。",
        "禁止字段与翻译接口相同（不可写入原文）。"
      ].join("\n"),
      ...jsonBody("#/components/schemas/TranslationSettingsPatch", "策略字段（均可选）"),
      ...ok200()
    })
  },
  "/translation/media/preflight": {
    post: authed("媒体翻译预检", ["Translation Admin · 翻译管理"], {
      operationId: "translationMediaPreflight",
      description: [
        "图片/音频翻译前的配额与配置预检。",
        "",
        "- 仅接收 **media_fingerprint_hash**，不上传媒体二进制",
        "- 检查 OCR/语音功能是否启用、配额是否足够",
        "- 返回是否允许继续及预估消耗",
        SECURITY_NOTE
      ].join("\n"),
      ...jsonBody("#/components/schemas/MediaPreflightRequest", "媒体 metadata"),
      ...ok200()
    })
  },
  "/translation/usage": {
    get: authed("翻译用量明细", ["Translation Admin · 翻译管理"], {
      operationId: "translationUsageList",
      description: [
        "分页查询 TranslationUsage 记录（字符数、提供商、状态、是否缓存命中等）。",
        "",
        "所有已认证用户可查；Admin 可按 user_id 过滤全员。"
      ].join("\n"),
      parameters: [
        q("provider", "翻译提供商", { type: "string" }),
        q("role", "角色", { type: "string" }),
        q("user_id", "用户 ID", { type: "string" }),
        q("status", "请求状态（success / quota_exceeded 等）", { type: "string" }),
        q("direction", "inbound / outbound_preview", { type: "string" }),
        q("date_from", "起始时间", { type: "string", format: "date-time" }),
        q("date_to", "结束时间", { type: "string", format: "date-time" }),
        q("page", "页码", { type: "integer", default: 1 }),
        q("page_size", "每页条数", { type: "integer", default: 50 })
      ],
      ...ok200("用量列表 + pagination")
    })
  },
  "/translation/stats": {
    get: authed("翻译统计汇总", ["Translation Admin · 翻译管理"], {
      operationId: "translationStats",
      description: [
        "按时间范围聚合：总字符数、请求数、缓存命中率、按提供商/角色分布。",
        "",
        "供 admin-web「翻译统计」卡片使用。"
      ].join("\n"),
      parameters: [
        q("provider", "提供商", { type: "string" }),
        q("user_id", "用户 ID", { type: "string" }),
        q("role", "角色", { type: "string" }),
        q("date_from", "起始时间", { type: "string", format: "date-time" }),
        q("date_to", "结束时间", { type: "string", format: "date-time" })
      ],
      ...ok200()
    })
  },
  "/translation/quota-alerts": {
    get: authed("翻译配额告警列表", ["Translation Admin · 翻译管理"], {
      operationId: "translationQuotaAlertsList",
      description: "查询日/月配额达到阈值的 open 告警列表。",
      ...ok200()
    })
  },
  "/translation/quota-alerts/{id}/ack": {
    post: authed("确认翻译配额告警", ["Translation Admin · 翻译管理"], {
      operationId: "translationQuotaAlertsAck",
      description: "标记配额告警为已确认（acknowledged）。",
      parameters: [p("id", "告警 ID")],
      ...ok200()
    })
  }
};

export const translationQualityPaths: Record<string, Op> = {
  "/translation/quality-events": {
    post: authed("上报翻译质量事件", ["Translation Quality · 翻译质量"], {
      operationId: "translationQualityEventsCreate",
      description: [
        "Desktop 上报单次翻译的质量评分与标记。",
        "",
        "- score < 70 或含 BLOCKED_TERM_DETECTED → 自动写低质量/黑名单审计",
        "- 必须带 `no_chat_text_logged: true`",
        "- metadata 加密存储",
        SECURITY_NOTE
      ].join("\n"),
      ...jsonBody("#/components/schemas/QualityEventCreate", "质量评估结果"),
      responses: {
        201: { description: "事件已记录", content: { "application/json": { schema: { $ref: "#/components/schemas/OkResponse" } } } },
        400: { description: "forbidden_field / invalid_request" }
      }
    })
  },
  "/translation/quality-stats": {
    get: authed("翻译质量统计", ["Translation Quality · 翻译质量"], {
      operationId: "translationQualityStats",
      description: [
        "聚合质量事件：平均分、低分占比、黑名单命中率、按提供商分布。",
        rbac("TRANSLATION_QUALITY_READ", "Admin / Manager")
      ].join("\n"),
      parameters: [
        q("date_from", "起始时间", { type: "string", format: "date-time" }),
        q("date_to", "结束时间", { type: "string", format: "date-time" }),
        q("provider", "翻译提供商", { type: "string" })
      ],
      ...ok200()
    })
  }
};
