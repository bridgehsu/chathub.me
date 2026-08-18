/** OpenAPI 公共 Schema（字段均含中文 description）。 */
export const openApiSchemas = {
  ErrorResponse: {
    type: "object",
    description: "错误响应体",
    required: ["ok", "error", "reqId"],
    properties: {
      ok: { type: "boolean", example: false, description: "固定为 false" },
      error: { type: "string", example: "invalid_request", description: "错误码（如 invalid_credentials、forbidden、not_found）" },
      reqId: { type: "string", format: "uuid", description: "请求追踪 ID，便于排查日志" }
    }
  },
  OkResponse: {
    type: "object",
    description: "成功响应体（通用）",
    required: ["ok"],
    properties: {
      ok: { type: "boolean", example: true, description: "固定为 true" },
      data: { type: "object", additionalProperties: true, description: "业务数据载荷" }
    }
  },
  Pagination: {
    type: "object",
    description: "分页信息",
    properties: {
      page: { type: "integer", description: "当前页码（从 1 开始）" },
      page_size: { type: "integer", description: "每页条数" },
      returned: { type: "integer", description: "本页实际返回条数" },
      filtered_total: { type: "integer", description: "过滤后总条数" }
    }
  },

  LoginRequest: {
    type: "object",
    description: "登录请求体",
    required: ["username", "password"],
    properties: {
      username: { type: "string", maxLength: 128, example: "admin", description: "用户名（非邮箱）" },
      password: { type: "string", maxLength: 256, format: "password", description: "登录密码" }
    }
  },
  LoginResponse: {
    type: "object",
    description: "登录成功响应",
    properties: {
      ok: { type: "boolean", example: true },
      data: {
        type: "object",
        properties: {
          access: { type: "string", description: "JWT Access Token，用于 Authorization: Bearer" },
          refresh: { type: "string", description: "Refresh Token，用于 POST /auth/refresh 续期" },
          user: {
            type: "object",
            description: "当前登录用户摘要",
            properties: {
              id: { type: "string", description: "用户 ID（cuid）" },
              username: { type: "string", description: "用户名" },
              role: { type: "string", enum: ["Admin", "Manager", "Agent"], description: "角色" },
              tenant_id: { type: "string", description: "所属租户 ID" },
              status: { type: "string", enum: ["active", "disabled"], description: "账号状态" },
              permission_version: { type: "integer", description: "权限版本号；变更角色后需重新登录" }
            }
          }
        }
      }
    }
  },
  RefreshRequest: {
    type: "object",
    description: "刷新 Token 请求体",
    required: ["refresh"],
    properties: {
      refresh: { type: "string", maxLength: 512, description: "有效的 refresh token（一次性轮换）" }
    }
  },

  UserCreate: {
    type: "object",
    description: "创建子账号请求体",
    required: ["username", "password"],
    properties: {
      username: { type: "string", maxLength: 64, description: "新用户名，租户内唯一" },
      password: { type: "string", minLength: 8, maxLength: 256, format: "password", description: "初始密码（至少 8 位）" },
      role: { type: "string", enum: ["Admin", "Manager", "Agent"], default: "Agent", description: "角色：Admin 管理员 / Manager 主管 / Agent 客服" },
      email: { type: "string", format: "email", description: "邮箱（可选，加密存储，不回显明文）" }
    }
  },
  UserPatch: {
    type: "object",
    description: "更新用户请求体",
    properties: {
      role: { type: "string", enum: ["Admin", "Manager", "Agent"], description: "变更角色；会递增 permission_version" },
      status: { type: "string", enum: ["active", "disabled"], description: "启用或禁用账号" }
    }
  },
  PermissionPatch: {
    type: "object",
    description: "修改 Manager/Agent 某 capability 的允许/禁止；Admin 列不可改",
    required: ["role", "capability", "allowed"],
    properties: {
      role: { type: "string", enum: ["Manager", "Agent"], description: "目标角色（仅 Manager / Agent）" },
      capability: { type: "string", maxLength: 64, description: "能力码，如 ARCHIVE_READ" },
      allowed: { type: "boolean", description: "true=允许，false=禁止" }
    }
  },
  SafeUser: {
    type: "object",
    description: "用户安全视图（不含密码/hash）",
    properties: {
      id: { type: "string" },
      username: { type: "string" },
      role: { type: "string", enum: ["Admin", "Manager", "Agent"] },
      status: { type: "string", enum: ["active", "disabled"] },
      tenant_id: { type: "string" },
      permission_version: { type: "integer" },
      last_login_at: { type: "string", format: "date-time", nullable: true },
      created_at: { type: "string", format: "date-time" }
    }
  },

  IntegrationSettingsPatch: {
    type: "object",
    description: "集成设置更新（部分字段）；API Key 写入后不回显明文",
    properties: {
      translation: {
        type: "object",
        description: "翻译集成配置",
        properties: {
          google: {
            type: "object",
            properties: {
              api_key: { type: "string", description: "Google Cloud Translation API Key" },
              clear_api_key: { type: "boolean", description: "设为 true 清除已存 Key" }
            }
          },
          ai_translator: {
            type: "object",
            properties: {
              enabled: { type: "boolean", description: "是否启用 AI 翻译引擎" },
              provider: { type: "string", enum: ["openai", "claude_code", "anthropic", "custom"] },
              model: { type: "string", description: "模型名称" },
              model_version: { type: "string", description: "模型版本标识" }
            }
          }
        }
      },
      ai: {
        type: "object",
        description: "AI 提供商与多 Agent 配置",
        properties: {
          active_provider: { type: "string", enum: ["openai", "claude_code", "anthropic", "custom"] },
          providers: { type: "object", additionalProperties: true, description: "各提供商 api_key / model / base_url" },
          multi_agent: {
            type: "object",
            properties: {
              enabled: { type: "boolean" },
              strategy: { type: "string", enum: ["sequential", "parallel", "supervisor"] },
              agents: { type: "array", items: { type: "object" }, description: "多 Agent 编排列表（最多 12 个）" }
            }
          }
        }
      }
    }
  },

  AuditEventRequest: {
    type: "object",
    description: "客户端上报审计事件（metadata 白名单校验）",
    required: ["action_type"],
    properties: {
      action_type: { type: "string", maxLength: 96, description: "动作类型（须在服务端白名单内，如 TRANSLATION_REQUEST）" },
      resource_type: { type: "string", maxLength: 96, description: "资源类型（如 translation、dlp_policy）" },
      resource_id_hash: { type: "string", description: "资源 ID 的 HMAC hash（非明文 ID）" },
      reason_code: { type: "string", description: "原因码（如 FORBIDDEN_FIELD）" },
      metadata: { type: "object", additionalProperties: true, description: "附加 metadata（键名白名单校验，禁止原文）" },
      account_env_id: { type: "string", description: "账号环境 ID" },
      conversation_fingerprint_hash: { type: "string", description: "会话 fingerprint hash" },
      message_fingerprint_hash: { type: "string", description: "消息 fingerprint hash" },
      platform: { type: "string", example: "whatsapp", description: "平台标识" }
    }
  },

  DlpPolicyCreate: {
    type: "object",
    description: "创建 DLP 策略",
    required: ["name", "level", "rule_type"],
    properties: {
      name: { type: "string", maxLength: 128, description: "策略名称" },
      description: { type: "string", maxLength: 512, description: "策略说明" },
      level: {
        type: "string",
        enum: ["LEVEL_1_LOCK_CHAT", "LEVEL_2_REPLACE_AND_ALERT", "LEVEL_3_ALERT_ONLY"],
        description: "L1 锁定聊天 / L2 替换占位并告警 / L3 仅告警"
      },
      rule_type: {
        type: "string",
        enum: ["KEYWORD", "REGEX", "SENSITIVE_TYPE", "NUMERIC_SEQUENCE", "DIGIT_WORD_SEQUENCE", "MIXED_DIGIT_SEQUENCE", "RECENT_10_WINDOW", "CUSTOM"],
        description: "规则类型"
      },
      enabled: { type: "boolean", default: true, description: "是否启用" },
      priority: { type: "integer", default: 0, description: "优先级（越大越优先）" },
      conditions: {
        type: "object",
        description: "匹配条件（加密存储）；如 keywords、sensitive_types、digit_unit_threshold",
        additionalProperties: true
      },
      actions: { type: "array", items: { type: "string" }, description: "命中后动作列表" },
      placeholder: { type: "string", maxLength: 16, description: "L2 替换占位符（如 🔒）" },
      applies_to_roles: { type: "array", items: { type: "string" }, description: "适用角色；空=全部" },
      applies_to_platforms: { type: "array", items: { type: "string" }, description: "适用平台；空=全部" },
      scan_direction: { type: "string", default: "all", description: "扫描方向：all / incoming / outgoing" },
      recent_window_size: { type: "integer", default: 10, description: "RECENT_10_WINDOW 窗口大小" }
    }
  },
  DlpEvaluateRequest: {
    type: "object",
    description: "DLP 策略评估请求（metadata-only，不含原文）",
    properties: {
      platform: { type: "string", default: "whatsapp", description: "平台" },
      role: { type: "string", default: "Agent", description: "当前用户角色" },
      direction: { type: "string", default: "outgoing", description: "消息方向" },
      hit_types: {
        type: "array",
        items: { type: "string" },
        description: "客户端预计算的命中类型（PHONE/BANK_CARD/KEYWORD:xxx 等），不含原文"
      },
      digit_unit_count: { type: "integer", default: 0, description: "数字单元计数（长数字检测用）" }
    }
  },
  DlpAlertCreate: {
    type: "object",
    description: "创建 DLP 告警（客户端或内部上报）",
    properties: {
      severity: { type: "string", default: "high", description: "严重级别" },
      source: { type: "string", default: "client", description: "告警来源" },
      platform: { type: "string", default: "whatsapp" },
      conversation_fingerprint_hash: { type: "string", description: "会话 hash（非原文）" },
      rule_ids: { type: "array", items: { type: "string" }, description: "命中的策略 ID 列表" },
      action_taken: { type: "string", description: "已执行动作（lock_chat / replace_with_placeholder 等）" },
      level: { type: "string", description: "最高命中级别" },
      risk_hash: { type: "string", description: "风险指纹 hash" },
      dedup_key: { type: "string", description: "去重键（60s 内相同 dedup_key 复用）" },
      sensitive_types: { type: "array", items: { type: "string" }, description: "敏感类型列表（如 BANK_CARD）" },
      counts: { type: "object", additionalProperties: { type: "integer" }, description: "各类型命中计数" },
      reason_code: { type: "string", description: "原因码" },
      trigger_text: { type: "string", maxLength: 4096, description: "触发时的输入框或命中消息原文（加密存入 metadata，仅详情页展示）" }
    }
  },

  TranslateRequest: {
    type: "object",
    description: "翻译请求（仅接受已脱敏文本）",
    required: ["redacted_text"],
    properties: {
      redacted_text: { type: "string", minLength: 1, maxLength: 5000, description: "已脱敏文本（必填）；禁止传入原文或 raw_text 等字段" },
      target_lang: { type: "string", default: "zh-cn", example: "zh-cn", description: "目标语言代码" },
      source_lang: { type: "string", example: "auto", description: "源语言；auto 或省略则自动检测" },
      fallback_provider: { type: "string", enum: ["mock", "none"], default: "none", description: "降级翻译提供商" },
      retry_count_limit: { type: "integer", minimum: 0, maximum: 2, default: 2, description: "失败重试次数上限" },
      trace_id: { type: "string", description: "客户端追踪 ID" },
      platform: { type: "string", default: "whatsapp", description: "平台标识" },
      direction: { type: "string", enum: ["inbound", "outbound_preview"], default: "inbound", description: "inbound 接收消息 / outbound_preview 发送预览" },
      account_env_id: { type: "string", description: "账号环境 ID" },
      conversation_fingerprint_hash: { type: "string", description: "会话 fingerprint（用于缓存与审计）" },
      message_fingerprint_hash: { type: "string", description: "消息 fingerprint" }
    }
  },
  TranslationSettingsPatch: {
    type: "object",
    description: "翻译策略配置更新",
    properties: {
      provider: { type: "string", description: "翻译提供商（如 google）" },
      enabled: { type: "boolean", description: "是否启用翻译" },
      default_source_lang: { type: "string", description: "默认源语言" },
      default_target_lang: { type: "string", description: "默认目标语言" },
      fallback_provider: { type: "string", enum: ["mock", "none"], description: "降级提供商" },
      fallback_enabled: { type: "boolean", description: "是否启用降级" },
      timeout_ms: { type: "integer", description: "请求超时（毫秒）" },
      retry_limit: { type: "integer", description: "重试次数" },
      rate_limit_per_minute: { type: "integer", description: "每分钟速率限制" },
      daily_quota_chars: { type: "integer", description: "日字符配额" },
      monthly_quota_chars: { type: "integer", description: "月字符配额" },
      alert_threshold_percent: { type: "integer", description: "配额告警阈值（百分比）" },
      media_ocr_enabled: { type: "boolean", description: "是否启用图片 OCR 翻译" },
      media_ocr_provider: { type: "string", enum: ["none", "google_vision", "openai_vision"] },
      media_speech_enabled: { type: "boolean", description: "是否启用语音转写翻译" },
      media_speech_provider: { type: "string", enum: ["none", "google_speech", "openai_audio"] }
    }
  },
  MediaPreflightRequest: {
    type: "object",
    description: "媒体翻译预检（仅 fingerprint，不含媒体二进制）",
    required: ["kind", "media_fingerprint_hash"],
    properties: {
      kind: { type: "string", enum: ["image", "audio"], description: "媒体类型" },
      media_fingerprint_hash: { type: "string", description: "媒体文件 fingerprint hash" },
      target_lang: { type: "string", default: "zh-cn" },
      source_lang: { type: "string" },
      platform: { type: "string", default: "whatsapp" },
      account_env_id: { type: "string" },
      conversation_fingerprint_hash: { type: "string" },
      message_fingerprint_hash: { type: "string" }
    }
  },

  GlossaryTermCreate: {
    type: "object",
    description: "创建术语表条目",
    required: ["source_term", "target_term", "source_lang", "target_lang"],
    properties: {
      source_term: { type: "string", maxLength: 500, description: "源语言术语" },
      target_term: { type: "string", maxLength: 500, description: "目标语言译法" },
      source_lang: { type: "string", example: "en", description: "源语言代码" },
      target_lang: { type: "string", example: "zh-cn", description: "目标语言代码" },
      category: { type: "string", default: "general", description: "分类标签" },
      priority: { type: "integer", default: 0, description: "匹配优先级" }
    }
  },
  ProtectedTermCreate: {
    type: "object",
    description: "创建保护词（品牌词等，翻译时必须保留）",
    required: ["term"],
    properties: {
      term: { type: "string", maxLength: 500, description: "保护词内容；不可为手机号/银行卡等敏感值" },
      match_type: { type: "string", enum: ["exact", "contains", "regex"], default: "exact", description: "匹配方式" },
      category: { type: "string", default: "brand", description: "分类（如 brand、product）" }
    }
  },
  BlockedTermCreate: {
    type: "object",
    description: "创建黑名单词（翻译结果中禁止出现）",
    required: ["term"],
    properties: {
      term: { type: "string", maxLength: 500, description: "黑名单词条" },
      match_type: { type: "string", enum: ["exact", "contains", "regex"], default: "exact", description: "匹配方式" },
      severity: { type: "string", enum: ["low", "medium", "high"], default: "medium", description: "严重级别" }
    }
  },
  QualityEventCreate: {
    type: "object",
    description: "上报翻译质量评估事件",
    required: ["provider", "direction", "target_lang", "score", "no_chat_text_logged"],
    properties: {
      provider: { type: "string", description: "翻译提供商" },
      direction: { type: "string", enum: ["inbound", "outbound_preview"], description: "翻译方向" },
      source_lang: { type: "string", description: "源语言" },
      target_lang: { type: "string", description: "目标语言" },
      message_fingerprint_hash: { type: "string", description: "消息 fingerprint" },
      conversation_fingerprint_hash: { type: "string", description: "会话 fingerprint" },
      score: { type: "integer", minimum: 0, maximum: 100, description: "质量评分 0–100" },
      quality_flags: { type: "array", items: { type: "string" }, description: "质量标记（如 BLOCKED_TERM_DETECTED）" },
      blocked_term_ids: { type: "array", items: { type: "string" }, description: "命中的黑名单词 ID" },
      protected_term_missing_ids: { type: "array", items: { type: "string" }, description: "缺失的保护词 ID" },
      no_chat_text_logged: { type: "boolean", enum: [true], description: "必须为 true，声明未记录聊天原文" }
    }
  }
};

export const errorResponses = {
  400: { description: "请求参数无效（invalid_request / 字段校验失败）", content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } } },
  401: { description: "未认证或 Token 无效/过期（unauthorized / invalid_token / token_stale）", content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } } },
  403: { description: "无权限（forbidden / PERMISSION_DENIED）", content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } } },
  404: { description: "资源不存在（not_found）", content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } } },
  409: { description: "冲突（如 username_taken / last_admin_protected）", content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } } }
};

export const bearerSecurity = [{ bearerAuth: [] as string[] }];
