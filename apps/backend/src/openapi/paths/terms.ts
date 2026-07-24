import { authed, created201, jsonBody, ok200, p, q, rbac, SECURITY_NOTE, type Op } from "./helpers.js";

function glossaryPaths(): Record<string, Op> {
  return {
    "/translation/glossary": {
      get: authed("术语表列表", ["Glossary · 术语表"], {
        operationId: "glossaryList",
        description: [
          "分页查询术语表条目（列表不含明文术语，仅 hash + 语言对）。",
          rbac("TRANSLATION_GLOSSARY_READ", "Admin / Manager"),
          "",
          "支持按 source_lang、target_lang、category、enabled 过滤。"
        ].join("\n"),
        parameters: [
          q("source_lang", "源语言", { type: "string" }),
          q("target_lang", "目标语言", { type: "string" }),
          q("category", "分类", { type: "string" }),
          q("enabled", "是否启用", { type: "boolean" }),
          q("page", "页码", { type: "integer", default: 1 }),
          q("page_size", "每页条数", { type: "integer", default: 50 })
        ],
        ...ok200("术语列表 + pagination")
      }),
      post: authed("创建术语", ["Glossary · 术语表"], {
        operationId: "glossaryCreate",
        description: [
          "新增源语言→目标语言术语映射，加密存储词条明文。",
          rbac("TRANSLATION_GLOSSARY_WRITE", "仅 Admin"),
          "",
          "翻译时按 priority 优先匹配术语表。"
        ].join("\n"),
        ...jsonBody("#/components/schemas/GlossaryTermCreate", "术语对"),
        ...created201()
      })
    },
    "/translation/glossary/{id}": {
      patch: authed("更新术语", ["Glossary · 术语表"], {
        operationId: "glossaryUpdate",
        description: "可更新 target_term、category、priority、enabled。",
        parameters: [p("id", "术语 ID")],
        requestBody: {
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  target_term: { type: "string", description: "新译法" },
                  category: { type: "string" },
                  priority: { type: "integer" },
                  enabled: { type: "boolean" }
                }
              }
            }
          }
        },
        ...ok200()
      }),
      delete: authed("删除术语", ["Glossary · 术语表"], {
        operationId: "glossaryDelete",
        description: [
          "物理删除术语条目（不可恢复）。",
          "启停请使用 PATCH `enabled`。"
        ].join("\n"),
        parameters: [p("id", "术语 ID")],
        ...ok200()
      })
    },
    "/translation/glossary/rules": {
      get: authed("拉取术语规则（客户端）", ["Glossary · 术语表"], {
        operationId: "glossaryRules",
        description: [
          "Desktop 同步用：返回启用状态的术语规则（含解密后的 source/target term）。",
          "",
          "仅已认证客户端调用；Admin Web 管理页用列表接口。"
        ].join("\n"),
        ...ok200()
      })
    }
  };
}

function protectedTermPaths(): Record<string, Op> {
  return {
    "/translation/protected-terms": {
      get: authed("保护词列表", ["Protected Terms · 保护词"], {
        operationId: "protectedTermsList",
        description: [
          "分页查询保护词（品牌词等）；管理列表返回词文便于核对，库内仍加密；不含聊天内容。",
          rbac("TRANSLATION_TERMS_READ", "Admin / Manager")
        ].join("\n"),
        parameters: [
          q("category", "分类", { type: "string" }),
          q("enabled", "是否启用", { type: "boolean" }),
          q("page", "页码", { type: "integer", default: 1 }),
          q("page_size", "每页条数", { type: "integer", default: 50 })
        ],
        ...ok200()
      }),
      post: authed("创建保护词", ["Protected Terms · 保护词"], {
        operationId: "protectedTermsCreate",
        description: [
          "添加翻译时必须保留的原词（品牌名、产品名等）。",
          rbac("TRANSLATION_TERMS_WRITE", "仅 Admin"),
          "",
          "- 不可添加手机号/银行卡等敏感值为保护词（400 sensitive_term_rejected）",
          "- match_type=regex 时校验正则合法性",
          SECURITY_NOTE
        ].join("\n"),
        ...jsonBody("#/components/schemas/ProtectedTermCreate", "保护词"),
        ...created201()
      })
    },
    "/translation/protected-terms/{id}": {
      patch: authed("更新保护词", ["Protected Terms · 保护词"], {
        operationId: "protectedTermsUpdate",
        description: "可更新 category、enabled。",
        parameters: [p("id", "保护词 ID")],
        ...ok200()
      }),
      delete: authed("删除保护词", ["Protected Terms · 保护词"], {
        operationId: "protectedTermsDelete",
        description: [
          "物理删除保护词（不可恢复）。",
          "启停请使用 PATCH `enabled`；词文创建后不可修改，可改分类或启停。"
        ].join("\n"),
        parameters: [p("id", "保护词 ID")],
        ...ok200()
      })
    },
    "/translation/protected-terms/rules": {
      get: authed("拉取保护词规则（客户端）", ["Protected Terms · 保护词"], {
        operationId: "protectedTermsRules",
        description: "Desktop 同步：返回启用保护词及 match_type（含解密 term）。",
        ...ok200()
      })
    }
  };
}

function blockedTermPaths(): Record<string, Op> {
  return {
    "/translation/blocked-terms": {
      get: authed("黑名单词列表", ["Blocked Terms · 黑名单词"], {
        operationId: "blockedTermsList",
        description: [
          "分页查询翻译结果禁止出现的词条；管理列表返回词文便于核对，库内仍加密；不含聊天内容。",
          rbac("TRANSLATION_TERMS_READ", "Admin / Manager")
        ].join("\n"),
        parameters: [
          q("severity", "严重级别 low/medium/high", { type: "string" }),
          q("enabled", "是否启用", { type: "boolean" }),
          q("page", "页码", { type: "integer", default: 1 }),
          q("page_size", "每页条数", { type: "integer", default: 50 })
        ],
        ...ok200()
      }),
      post: authed("创建黑名单词", ["Blocked Terms · 黑名单词"], {
        operationId: "blockedTermsCreate",
        description: [
          "添加翻译结果中禁止出现的词；命中触发质量告警。",
          rbac("TRANSLATION_TERMS_WRITE", "仅 Admin"),
          "",
          "regex 类型需通过安全校验（长度 ≤256、合法正则）。"
        ].join("\n"),
        ...jsonBody("#/components/schemas/BlockedTermCreate", "黑名单词"),
        ...created201()
      })
    },
    "/translation/blocked-terms/{id}": {
      patch: authed("更新黑名单词", ["Blocked Terms · 黑名单词"], {
        operationId: "blockedTermsUpdate",
        description: "可更新 severity、enabled。",
        parameters: [p("id", "黑名单词 ID")],
        ...ok200()
      }),
      delete: authed("删除黑名单词", ["Blocked Terms · 黑名单词"], {
        operationId: "blockedTermsDelete",
        description: [
          "物理删除黑名单词（不可恢复）。",
          "启停请使用 PATCH `enabled`；词文创建后不可修改。"
        ].join("\n"),
        parameters: [p("id", "黑名单词 ID")],
        ...ok200()
      })
    },
    "/translation/blocked-terms/rules": {
      get: authed("拉取黑名单规则（客户端）", ["Blocked Terms · 黑名单词"], {
        operationId: "blockedTermsRules",
        description: "Desktop 同步：返回启用黑名单及 severity。",
        ...ok200()
      })
    }
  };
}

export const termsPaths: Record<string, Op> = {
  ...glossaryPaths(),
  ...protectedTermPaths(),
  ...blockedTermPaths()
};
