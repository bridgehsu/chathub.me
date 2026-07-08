import { authed, jsonBody, ok200, SECURITY_NOTE, type Op } from "./helpers.js";

export const translationPaths: Record<string, Op> = {
  "/translate/received": {
    post: authed("翻译已脱敏文本", ["Translation · 客户端翻译"], {
      operationId: "translateReceived",
      description: [
        "核心翻译接口：接收 **已脱敏** 文本，调用 Google Cloud Translation（或 mock 降级）。",
        "",
        "**调用方**：Desktop 客户端",
        "",
        "流程要点：",
        "- 禁止字段（raw_text、original 等）→ 400 `translation_input_rejected`",
        "- 敏感内容二次检测 → 可能拒绝或降级",
        "- 支持内存缓存（同 fingerprint + 语言对命中缓存）",
        "- 记录 TranslationUsage 用量与审计 metadata",
        "- 配额超限 → 相应错误码 + 配额告警",
        "",
        SECURITY_NOTE
      ].join("\n"),
      ...jsonBody("#/components/schemas/TranslateRequest", "已脱敏待译文本"),
      ...ok200("翻译结果：translated_text、provider、cache_hit、usage 等")
    })
  },
  "/translate/cache/invalidate": {
    post: authed("失效会话翻译缓存", ["Translation · 客户端翻译"], {
      operationId: "translateCacheInvalidate",
      description: [
        "按 **conversation_fingerprint_hash** 清除该会话相关的翻译缓存条目。",
        "",
        "典型场景：切换会话、批量重译前清理旧缓存。"
      ].join("\n"),
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["conversation_fingerprint_hash"],
              properties: {
                conversation_fingerprint_hash: { type: "string", description: "会话 fingerprint hash" }
              }
            }
          }
        }
      },
      ...ok200("返回 invalidated_count")
    })
  },
  "/translate/cache/clear": {
    post: authed("清空全部翻译缓存", ["Translation · 客户端翻译"], {
      operationId: "translateCacheClear",
      description: "清空进程内全部翻译缓存（运维/调试用途；影响所有会话）。",
      ...ok200()
    })
  },
  "/translate/cache/status": {
    get: authed("翻译缓存状态", ["Translation · 客户端翻译"], {
      operationId: "translateCacheStatus",
      description: "返回当前内存缓存条目数、命中统计等诊断信息。",
      ...ok200()
    })
  }
};
