import { authed, created201, jsonBody, ok200, p, rbac, SECURITY_NOTE, type Op } from "./helpers.js";

export const dlpPaths: Record<string, Op> = {
  "/dlp/policies": {
    get: authed("DLP 策略列表", ["DLP · 数据防泄漏"], {
      operationId: "dlpPoliciesList",
      description: [
        "获取本租户全部未删除的 DLP 策略，按 priority 降序。",
        rbac("DLP_POLICY_READ", "Admin / Manager；Agent 不可见"),
        "",
        "返回解密后的 conditions / actions；对应 admin-web「DLP 策略」页。"
      ].join("\n"),
      ...ok200("策略数组")
    }),
    post: authed("创建 DLP 策略", ["DLP · 数据防泄漏"], {
      operationId: "dlpPoliciesCreate",
      description: [
        "新建一条 DLP 策略。",
        rbac("DLP_POLICY_WRITE", "仅 Admin"),
        "",
        "**级别说明**：",
        "- `LEVEL_1_LOCK_CHAT` — 锁定聊天，需 Admin 解锁",
        "- `LEVEL_2_REPLACE_AND_ALERT` — 替换为占位符并告警",
        "- `LEVEL_3_ALERT_ONLY` — 仅后台告警",
        "",
        "conditions / action_config 加密入库；写 DLP_POLICY_CREATE 审计。"
      ].join("\n"),
      ...jsonBody("#/components/schemas/DlpPolicyCreate", "策略定义"),
      ...created201("策略已创建")
    })
  },
  "/dlp/policies/runtime": {
    get: authed("DLP 运行时策略（桌面端）", ["DLP · 数据防泄漏"], {
      operationId: "dlpPoliciesRuntime",
      description: [
        "返回本租户全部 **已启用** 策略，供桌面 Send Guard 本地评估。",
        "任意已登录角色可调用（含 Agent）；管理端完整列表仍走 `/dlp/policies`（需 DLP_POLICY_READ）。",
        "",
        "返回解密后的 conditions / actions；不含聊天原文。"
      ].join("\n"),
      ...ok200("已启用策略数组")
    })
  },
  "/dlp/policies/{id}": {
    get: authed("DLP 策略详情", ["DLP · 数据防泄漏"], {
      operationId: "dlpPoliciesGet",
      description: "按 ID 获取单条策略详情。",
      parameters: [p("id", "策略 ID")],
      ...ok200()
    }),
    patch: authed("更新 DLP 策略", ["DLP · 数据防泄漏"], {
      operationId: "dlpPoliciesUpdate",
      description: [
        "部分更新策略字段（名称、级别、条件、启用状态等）。",
        rbac("DLP_POLICY_WRITE", "仅 Admin")
      ].join("\n"),
      parameters: [p("id", "策略 ID")],
      requestBody: {
        description: "与创建字段相同，均为可选",
        content: { "application/json": { schema: { $ref: "#/components/schemas/DlpPolicyCreate" } } }
      },
      ...ok200()
    }),
    delete: authed("删除 DLP 策略", ["DLP · 数据防泄漏"], {
      operationId: "dlpPoliciesDelete",
      description: "软删除（设置 deleted_at），非物理删除。",
      parameters: [p("id", "策略 ID")],
      ...ok200("已软删除")
    })
  },
  "/dlp/policies/{id}/enable": {
    post: authed("启用 DLP 策略", ["DLP · 数据防泄漏"], {
      operationId: "dlpPoliciesEnable",
      description: "将策略 `enabled` 设为 true。",
      parameters: [p("id", "策略 ID")],
      ...ok200()
    })
  },
  "/dlp/policies/{id}/disable": {
    post: authed("禁用 DLP 策略", ["DLP · 数据防泄漏"], {
      operationId: "dlpPoliciesDisable",
      description: "将策略 `enabled` 设为 false（不删除规则）。",
      parameters: [p("id", "策略 ID")],
      ...ok200()
    })
  },
  "/dlp/evaluate": {
    post: authed("DLP 策略评估", ["DLP · 数据防泄漏"], {
      operationId: "dlpEvaluate",
      description: [
        "根据客户端预计算的命中 metadata 评估应执行的 DLP 动作。",
        "",
        "- 输入为 **hit_types**（如 PHONE、BANK_CARD）和 **digit_unit_count**，不含消息原文",
        "- 返回最高命中级别、匹配策略 ID 列表、建议 action 与 placeholder",
        "- Desktop 发送前/脱敏流程中调用",
        SECURITY_NOTE
      ].join("\n"),
      ...jsonBody("#/components/schemas/DlpEvaluateRequest", "评估输入"),
      ...ok200("评估结果：matched、highest_level、action、matched_policy_ids")
    })
  },
  "/dlp/alerts": {
    get: authed("DLP 告警列表", ["DLP · 数据防泄漏"], {
      operationId: "dlpAlertsList",
      description: [
        "查询本租户 DLP 告警，最近 200 条，含解密 metadata。",
        rbac("DLP_ALERT_READ", "Admin / Manager")
      ].join("\n"),
      ...ok200()
    }),
    post: authed("创建 DLP 告警", ["DLP · 数据防泄漏"], {
      operationId: "dlpAlertsCreate",
      description: [
        "客户端或内部流程上报 DLP 告警。",
        "",
        "- 支持 **dedup_key** 去重：60 秒内相同 key 的 open 告警复用",
        "- 每条 rule_id 同步写入 DlpPolicyHit 命中记录",
        SECURITY_NOTE
      ].join("\n"),
      ...jsonBody("#/components/schemas/DlpAlertCreate", "告警 metadata"),
      ...created201()
    })
  },
  "/dlp/alerts/{id}/ack": {
    post: authed("确认 DLP 告警", ["DLP · 数据防泄漏"], {
      operationId: "dlpAlertsAck",
      description: [
        "将告警状态设为 acknowledged。",
        rbac("DLP_ALERT_ACK", "Admin / Manager")
      ].join("\n"),
      parameters: [p("id", "告警 ID")],
      ...ok200()
    })
  },
  "/dlp/stats": {
    get: authed("DLP 统计", ["DLP · 数据防泄漏"], {
      operationId: "dlpStats",
      description: [
        "返回今日 / 昨天 / 累计的 L1/L2/L3 命中计数、待处理告警数、按策略聚合（今日）。",
        rbac("DLP_ALERT_READ", "Admin / Manager"),
        "",
        "纯计数，不含任何聊天内容。"
      ].join("\n"),
      ...ok200()
    })
  }
};
