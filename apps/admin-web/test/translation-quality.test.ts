import { describe, it, expect } from "vitest";
import { makeClient } from "./helpers.js";
import {
  getGlossaryTerms,
  createGlossaryTerm,
  getProtectedTerms,
  getBlockedTerms,
  getQualityStats,
} from "../src/api/translationQualityApi.js";
import { navCaps, can } from "../src/auth/rbac.js";
import type { CapabilityMatrix } from "../src/api/types.js";

const MATRIX: CapabilityMatrix = {
  USERS_READ: { Admin: true, Manager: true, Agent: true },
  USERS_CREATE: { Admin: true, Manager: false, Agent: false },
  USERS_UPDATE: { Admin: true, Manager: false, Agent: false },
  USERS_DISABLE: { Admin: true, Manager: false, Agent: false },
  PERMISSIONS_READ: { Admin: true, Manager: true, Agent: true },
  AUDIT_READ: { Admin: true, Manager: true, Agent: true },
  SETTINGS_READ: { Admin: true, Manager: true, Agent: true },
  SETTINGS_UPDATE: { Admin: true, Manager: false, Agent: false },
  DLP_POLICY_READ: { Admin: true, Manager: true, Agent: false },
  DLP_POLICY_WRITE: { Admin: true, Manager: false, Agent: false },
  DLP_ALERT_READ: { Admin: true, Manager: true, Agent: false },
  DLP_ALERT_ACK: { Admin: true, Manager: true, Agent: false },
  SENSITIVE_VIEW: { Admin: true, Manager: true, Agent: false },
  ACCOUNT_ENV_ASSIGN: { Admin: true, Manager: true, Agent: false },
  BUBBLE_REPLACEMENT_CONTROL: { Admin: true, Manager: true, Agent: true },
  TRANSLATION_GLOSSARY_READ: { Admin: true, Manager: true, Agent: false },
  TRANSLATION_GLOSSARY_WRITE: { Admin: true, Manager: false, Agent: false },
  TRANSLATION_TERMS_READ: { Admin: true, Manager: true, Agent: false },
  TRANSLATION_TERMS_WRITE: { Admin: true, Manager: false, Agent: false },
  TRANSLATION_QUALITY_READ: { Admin: true, Manager: true, Agent: false },
};

const glossaryRow = {
  id: "g1",
  source_lang: "en",
  target_lang: "zh-cn",
  category: "brand",
  priority: 10,
  enabled: true,
  source_term_hash: "abc123def456xyz",
  created_by: "admin",
  updated_by: "admin",
  created_at: "2026-07-02T00:00:00.000Z",
  updated_at: "2026-07-02T00:00:00.000Z",
};

describe("MVP5.6 Admin Web RBAC — navCaps", () => {
  it("1. Admin 可以访问术语表、保护词、质量统计页面", () => {
    const caps = navCaps(MATRIX, "Admin");
    expect(caps.translationGlossary).toBe(true);
    expect(caps.translationTerms).toBe(true);
    expect(caps.translationQualityStats).toBe(true);
  });

  it("2. Manager 可以访问术语表、保护词（只读）、质量统计", () => {
    const caps = navCaps(MATRIX, "Manager");
    expect(caps.translationGlossary).toBe(true);
    expect(caps.translationTerms).toBe(true);
    expect(caps.translationQualityStats).toBe(true);
  });

  it("3. Agent 不可访问术语表 / 保护词 / 质量统计页面", () => {
    const caps = navCaps(MATRIX, "Agent");
    expect(caps.translationGlossary).toBe(false);
    expect(caps.translationTerms).toBe(false);
    expect(caps.translationQualityStats).toBe(false);
  });

  it("4. Admin 可写术语表，Manager/Agent 不可写", () => {
    expect(can(MATRIX, "Admin", "TRANSLATION_GLOSSARY_WRITE")).toBe(true);
    expect(can(MATRIX, "Manager", "TRANSLATION_GLOSSARY_WRITE")).toBe(false);
    expect(can(MATRIX, "Agent", "TRANSLATION_GLOSSARY_WRITE")).toBe(false);
  });

  it("5. Admin 可写保护词/黑名单词，Manager/Agent 不可写", () => {
    expect(can(MATRIX, "Admin", "TRANSLATION_TERMS_WRITE")).toBe(true);
    expect(can(MATRIX, "Manager", "TRANSLATION_TERMS_WRITE")).toBe(false);
    expect(can(MATRIX, "Agent", "TRANSLATION_TERMS_WRITE")).toBe(false);
  });
});

describe("MVP5.6 Admin Web API — glossary", () => {
  it("6. getGlossaryTerms 加载成功", async () => {
    const { client } = makeClient(() => ({
      status: 200,
      body: {
        ok: true,
        data: [glossaryRow],
        pagination: { page: 1, page_size: 50, returned: 1, filtered_total: 1 },
      },
    }));
    const result = await getGlossaryTerms({}, client);
    expect(result.data).toHaveLength(1);
    expect(result.data![0].id).toBe("g1");
    // 不返回明文词条
    expect((result.data![0] as { source_term?: string }).source_term).toBeUndefined();
    expect((result.data![0] as { target_term?: string }).target_term).toBeUndefined();
  });

  it("7. createGlossaryTerm 调用正确路由", async () => {
    const { client, calls } = makeClient(() => ({
      status: 201,
      body: { ok: true, data: glossaryRow },
    }));
    await createGlossaryTerm(
      { source_term: "invoice", target_term: "发票", source_lang: "en", target_lang: "zh-cn" },
      client
    );
    expect(calls[0].url).toContain("/translation/glossary");
    expect(calls[0].method).toBe("POST");
  });

  it("8. getProtectedTerms 加载成功", async () => {
    const { client } = makeClient(() => ({
      status: 200,
      body: {
        ok: true,
        data: [
          {
            id: "p1",
            term: "Acme",
            match_type: "exact",
            category: "brand",
            enabled: true,
            term_hash: "ph123",
            created_by: null,
            updated_by: null,
            created_at: "2026-07-02T00:00:00.000Z",
            updated_at: "2026-07-02T00:00:00.000Z",
          },
        ],
        pagination: { page: 1, page_size: 50, returned: 1, filtered_total: 1 },
      },
    }));
    const result = await getProtectedTerms({}, client);
    expect(result.data).toHaveLength(1);
    expect(result.data![0].term).toBe("Acme");
  });

  it("9. getBlockedTerms 加载成功", async () => {
    const { client } = makeClient(() => ({
      status: 200,
      body: {
        ok: true,
        data: [
          {
            id: "b1",
            term: "scam",
            match_type: "exact",
            severity: "high",
            enabled: true,
            term_hash: "bh123",
            created_by: null,
            updated_by: null,
            created_at: "2026-07-02T00:00:00.000Z",
            updated_at: "2026-07-02T00:00:00.000Z",
          },
        ],
        pagination: { page: 1, page_size: 50, returned: 1, filtered_total: 1 },
      },
    }));
    const result = await getBlockedTerms({}, client);
    expect(result.data).toHaveLength(1);
    expect(result.data![0].term).toBe("scam");
  });

  it("10. getQualityStats 加载成功 (no chat text)", async () => {
    const { client } = makeClient(() => ({
      status: 200,
      body: {
        ok: true,
        data: {
          total_events: 100,
          low_quality_count: 10,
          avg_score: 92,
          blocked_term_hits: 3,
          protected_term_missing_count: 1,
          provider_breakdown: { google: { count: 80, avg_score: 94 } },
          today_counts: { total: 20, low_quality: 2, blocked_term_hits: 1 },
          no_chat_text_logged: true,
          no_translation_text_stored: true,
        },
      },
    }));
    const stats = await getQualityStats({}, client);
    expect(stats.total_events).toBe(100);
    expect(stats.no_chat_text_logged).toBe(true);
    expect(stats.no_translation_text_stored).toBe(true);
    // 确认响应不含原文字段
    const json = JSON.stringify(stats);
    expect(json).not.toContain("raw_text");
    expect(json).not.toContain("original_text");
    expect(json).not.toContain("translated_text");
  });
});
