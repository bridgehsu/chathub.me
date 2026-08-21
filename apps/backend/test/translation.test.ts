import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 51).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 53).toString("base64");
process.env.HX_JWT_SECRET = "translation-test-secret-translation-test-secret";
process.env.DATABASE_URL = "file:./test-translation.db";
process.env.NODE_ENV = "test";
process.env.GOOGLE_TRANSLATE_API_KEY = "fake-google-key-for-tests";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let token = "";
let adminToken = "";
let managerToken = "";
let otherAgentToken = "";
let tenantId = "";
let agentId = "";
let otherAgentId = "";
const PW = "Secret123!pass";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

beforeAll(async () => {
  resetSqliteDatabase("test-translation.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { seedPermissions } = await import("../src/rbac/permissions.js");
  const { hashPassword } = await import("../src/auth/password.js");
  const t = await prisma.tenant.create({ data: { name: "TranslateTenant" } });
  tenantId = t.id;
  await seedPermissions(prisma);
  const agent = await prisma.user.create({ data: { tenantId: t.id, username: "agent", role: "Agent", status: "active", passwordHash: await hashPassword(PW) } });
  const otherAgent = await prisma.user.create({ data: { tenantId: t.id, username: "agent2", role: "Agent", status: "active", passwordHash: await hashPassword(PW) } });
  await prisma.user.create({ data: { tenantId: t.id, username: "admin", role: "Admin", status: "active", passwordHash: await hashPassword(PW) } });
  await prisma.user.create({ data: { tenantId: t.id, username: "manager", role: "Manager", status: "active", passwordHash: await hashPassword(PW) } });
  agentId = agent.id;
  otherAgentId = otherAgent.id;

  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.ready();
  token = (await app.inject({ method: "POST", url: "/auth/login", payload: { username: "agent", password: PW } })).json().data.access;
  otherAgentToken = (await app.inject({ method: "POST", url: "/auth/login", payload: { username: "agent2", password: PW } })).json().data.access;
  adminToken = (await app.inject({ method: "POST", url: "/auth/login", payload: { username: "admin", password: PW } })).json().data.access;
  managerToken = (await app.inject({ method: "POST", url: "/auth/login", payload: { username: "manager", password: PW } })).json().data.access;
});

beforeEach(async () => {
  process.env.GOOGLE_TRANSLATE_API_KEY = "fake-google-key-for-tests";
  await prisma.translationUsage.deleteMany();
  await prisma.translationQuotaAlert.deleteMany();
  await prisma.translationSetting.deleteMany();
  vi.restoreAllMocks();
});

afterAll(async () => { await app?.close(); await prisma?.$disconnect(); vi.restoreAllMocks(); });

const auth = () => ({ authorization: `Bearer ${token}` });
const adminAuth = () => ({ authorization: `Bearer ${adminToken}` });
const managerAuth = () => ({ authorization: `Bearer ${managerToken}` });
const otherAgentAuth = () => ({ authorization: `Bearer ${otherAgentToken}` });

describe("M5.1 received message translation API", () => {
  it("requires auth", async () => {
    const r = await app.inject({ method: "POST", url: "/translate/received", payload: { redacted_text: "hello", target_lang: "zh-cn" } });
    expect(r.statusCode).toBe(401);
  });

  it("rejects forbidden raw message fields before translation", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const r = await app.inject({
      method: "POST",
      url: "/translate/received",
      headers: auth(),
      payload: { redacted_text: "hello", message_text: "raw should not be accepted", target_lang: "zh-cn" }
    });
    expect(r.statusCode).toBe(400);
    expect(r.body).not.toContain("raw should not be accepted");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects sensitive-looking redacted_text and never calls Google", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const r = await app.inject({
      method: "POST",
      url: "/translate/received",
      headers: auth(),
      payload: { redacted_text: "call +60123456789", target_lang: "zh-cn" }
    });
    expect(r.statusCode).toBe(400);
    expect(r.body).not.toContain("60123456789");
    expect(fetchSpy).not.toHaveBeenCalled();
    const audit = await prisma.auditLog.findFirst({
      where: { actionType: "TRANSLATION_PAYLOAD_REJECTED_UNSAFE" },
      orderBy: { createdAt: "desc" }
    });
    expect(audit?.metadataEncrypted).toBeTruthy();
    expect(audit!.metadataEncrypted!).not.toContain("60123456789");
  });

  it("translates only the already-redacted received text via Google and audits metadata only", async () => {
    const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.q).toBe("hello [PHONE]");
      expect(JSON.stringify(body)).not.toContain("+60123456789");
      expect(body.target).toBe("zh-cn");
      expect(body.source).toBeUndefined();
      return jsonResponse(200, { data: { translations: [{ translatedText: "你好 [PHONE]", detectedSourceLanguage: "en" }] } });
    });
    vi.stubGlobal("fetch", fetchSpy);

    const r = await app.inject({
      method: "POST",
      url: "/translate/received",
      headers: auth(),
      payload: {
        redacted_text: "hello [PHONE]",
        target_lang: "zh-cn",
        source_lang: "auto",
        platform: "whatsapp",
        conversation_fingerprint_hash: "conv_hash_translation_001",
        message_fingerprint_hash: "msg_hash_translation_001"
      }
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.translated_text).toBe("你好 [PHONE]");
    expect(r.json().data.no_sensitive_original_restored).toBe(true);
    const row = await prisma.auditLog.findFirst({ where: { actionType: "TRANSLATION_RECEIVED_TRANSLATED_METADATA_ONLY" }, orderBy: { createdAt: "desc" } });
    expect(row?.metadataEncrypted).toBeTruthy();
    expect(row!.metadataEncrypted!).not.toContain("hello [PHONE]");
    expect(row!.metadataEncrypted!).not.toContain("你好 [PHONE]");
    const { decryptJson } = await import("../src/common/utils/encryption.js");
    const meta = decryptJson<Record<string, unknown>>(row!.metadataEncrypted!);
    expect(meta).toMatchObject({
      platform: "whatsapp",
      target_lang: "zh-cn",
      no_chat_text_logged: true,
      no_sensitive_value_logged: true,
      no_token_logged: true
    });
    expect(JSON.stringify(meta)).not.toContain("hello [PHONE]");
  });

  it("returns unavailable without exposing secrets when the translation key is not configured", async () => {
    delete process.env.GOOGLE_TRANSLATE_API_KEY;
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const r = await app.inject({
      method: "POST",
      url: "/translate/received",
      headers: auth(),
      payload: { redacted_text: "hello [PHONE]", target_lang: "zh-cn" }
    });
    expect(r.statusCode).toBe(503);
    expect(r.body).not.toContain("key");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("uses the tenant encrypted Google key from backend settings before env fallback", async () => {
    delete process.env.GOOGLE_TRANSLATE_API_KEY;
    const tenantGoogleKey = "fake-tenant-google-key-for-tests";
    const { encryptJson } = await import("../src/common/utils/encryption.js");
    await prisma.systemSetting.upsert({
      where: { tenantId_key: { tenantId, key: "integrations.translation_ai" } },
      update: {
        valueEncrypted: encryptJson({
          translation: { provider: "google", google: { api_key: tenantGoogleKey } },
          ai: {}
        })
      },
      create: {
        tenantId,
        key: "integrations.translation_ai",
        valueEncrypted: encryptJson({
          translation: { provider: "google", google: { api_key: tenantGoogleKey } },
          ai: {}
        })
      }
    });
    const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toContain(tenantGoogleKey);
      const body = JSON.parse(String(init?.body));
      expect(body.q).toBe("hello [EMAIL]");
      return jsonResponse(200, { data: { translations: [{ translatedText: "你好 [EMAIL]", detectedSourceLanguage: "en" }] } });
    });
    vi.stubGlobal("fetch", fetchSpy);
    const r = await app.inject({
      method: "POST",
      url: "/translate/received",
      headers: auth(),
      payload: { redacted_text: "hello [EMAIL]", target_lang: "zh-cn" }
    });
    expect(r.statusCode).toBe(200);
    expect(r.body).not.toContain(tenantGoogleKey);
    expect(r.json().data.translated_text).toBe("你好 [EMAIL]");
  });

  it("M5.4 retries provider timeout with a hard limit and then succeeds", async () => {
    let calls = 0;
    const fetchSpy = vi.fn(async () => {
      calls += 1;
      if (calls === 1) return jsonResponse(504, { error: { code: 504 } });
      return jsonResponse(200, { data: { translations: [{ translatedText: "重试成功", detectedSourceLanguage: "en" }] } });
    });
    vi.stubGlobal("fetch", fetchSpy);
    const r = await app.inject({
      method: "POST",
      url: "/translate/received",
      headers: auth(),
      payload: {
        redacted_text: "retry sample [PHONE]",
        target_lang: "zh-cn",
        retry_count_limit: 2,
        trace_id: "trace_retry_ok",
        message_fingerprint_hash: "msg_hash_retry_ok"
      }
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.retry_count).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const audit = await prisma.auditLog.findFirst({ where: { actionType: "TRANSLATION_RETRY_COMPLETED" }, orderBy: { createdAt: "desc" } });
    expect(audit?.metadataEncrypted).toBeTruthy();
    expect(audit!.metadataEncrypted!).not.toContain("retry sample");
  });

  it("M5.4 stops retrying at the configured limit and returns a safe failure", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse(504, { error: { code: 504, message: "provider payload hidden" } }));
    vi.stubGlobal("fetch", fetchSpy);
    const r = await app.inject({
      method: "POST",
      url: "/translate/received",
      headers: auth(),
      payload: {
        redacted_text: "retry limit [EMAIL]",
        target_lang: "zh-cn",
        retry_count_limit: 2,
        trace_id: "trace_retry_limit",
        message_fingerprint_hash: "msg_hash_retry_limit"
      }
    });
    expect(r.statusCode).toBe(502);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(r.body).toContain("PROVIDER_TIMEOUT");
    expect(r.body).not.toContain("retry limit");
    expect(r.body).not.toContain("provider payload hidden");
  });

  it("M5.4 emits a provider-specific timeout audit event with metadata only", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse(504, { error: { code: 504, message: "hidden google timeout detail" } }));
    vi.stubGlobal("fetch", fetchSpy);
    const r = await app.inject({
      method: "POST",
      url: "/translate/received",
      headers: auth(),
      payload: {
        redacted_text: "provider timeout audit [EMAIL]",
        target_lang: "zh-cn",
        retry_count_limit: 0,
        trace_id: "trace_provider_timeout_audit",
        message_fingerprint_hash: "msg_hash_provider_timeout_audit"
      }
    });
    expect(r.statusCode).toBe(502);
    const audit = await prisma.auditLog.findFirst({ where: { actionType: "TRANSLATION_PROVIDER_TIMEOUT" }, orderBy: { createdAt: "desc" } });
    expect(audit?.metadataEncrypted).toBeTruthy();
    expect(audit!.metadataEncrypted!).not.toContain("provider timeout audit");
    expect(audit!.metadataEncrypted!).not.toContain("hidden google timeout detail");
  });

  it("M5.4 uses mock fallback after provider failure without leaking provider payload", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse(500, { error: { message: "google response text must stay hidden" } }));
    vi.stubGlobal("fetch", fetchSpy);
    const r = await app.inject({
      method: "POST",
      url: "/translate/received",
      headers: auth(),
      payload: {
        redacted_text: "fallback sample [PHONE]",
        target_lang: "zh-cn",
        fallback_provider: "mock",
        retry_count_limit: 0,
        trace_id: "trace_fallback_ok",
        message_fingerprint_hash: "msg_hash_fallback_ok"
      }
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.fallback_used).toBe(true);
    expect(r.json().data.fallback_provider).toBe("mock");
    expect(r.body).not.toContain("fallback sample");
    expect(r.body).not.toContain("google response text");
    const audit = await prisma.auditLog.findFirst({ where: { actionType: "TRANSLATION_PROVIDER_FALLBACK_USED" }, orderBy: { createdAt: "desc" } });
    expect(audit?.metadataEncrypted).toBeTruthy();
    expect(audit!.metadataEncrypted!).not.toContain("fallback sample");
  });

  it("M5.4 rejects unsafe payload before retry or fallback", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const r = await app.inject({
      method: "POST",
      url: "/translate/received",
      headers: auth(),
      payload: {
        redacted_text: "unsafe +60123456789",
        target_lang: "zh-cn",
        fallback_provider: "mock",
        retry_count_limit: 2,
        trace_id: "trace_unsafe_rejected"
      }
    });
    expect(r.statusCode).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(r.body).not.toContain("60123456789");
  });

  it("M5.4 cache invalidation changes cache state without storing raw text", async () => {
    let calls = 0;
    const fetchSpy = vi.fn(async () => {
      calls += 1;
      return jsonResponse(200, { data: { translations: [{ translatedText: `缓存结果${calls}`, detectedSourceLanguage: "en" }] } });
    });
    vi.stubGlobal("fetch", fetchSpy);
    const payload = {
      redacted_text: "cache sample [PHONE]",
      target_lang: "zh-cn",
      conversation_fingerprint_hash: "conv_hash_cache_m54",
      message_fingerprint_hash: "msg_hash_cache_m54"
    };
    const first = await app.inject({ method: "POST", url: "/translate/received", headers: auth(), payload });
    const second = await app.inject({ method: "POST", url: "/translate/received", headers: auth(), payload: { ...payload, message_fingerprint_hash: "msg_hash_cache_m54_b" } });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(second.json().data.cache_hit).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const invalidated = await app.inject({
      method: "POST",
      url: "/translate/cache/invalidate",
      headers: auth(),
      payload: { conversation_fingerprint_hash: "conv_hash_cache_m54" }
    });
    expect(invalidated.statusCode).toBe(200);
    expect(invalidated.json().data.no_raw_text_stored).toBe(true);
    expect(invalidated.body).not.toContain("cache sample");
  });

  it("M5.4 Agent cannot clear all translation cache and denial is audited", async () => {
    const denied = await app.inject({ method: "POST", url: "/translate/cache/clear", headers: auth(), payload: {} });
    expect(denied.statusCode).toBe(403);
    const audit = await prisma.auditLog.findFirst({ where: { actionType: "PERMISSION_DENIED", reasonCode: "TRANSLATION_CACHE_CLEAR_ALL_DENIED" }, orderBy: { createdAt: "desc" } });
    expect(audit?.metadataEncrypted).toBeTruthy();
    expect(audit!.metadataEncrypted!).not.toContain("token");
    const ok = await app.inject({ method: "POST", url: "/translate/cache/clear", headers: adminAuth(), payload: {} });
    expect(ok.statusCode).toBe(200);
  });
});

describe("M5.5 translation admin configuration, usage and quota", () => {
  it("Admin can update translation settings while Manager and Agent are read-only", async () => {
    const adminPatch = await app.inject({
      method: "PATCH",
      url: "/translation/settings",
      headers: adminAuth(),
      payload: {
        provider: "google",
        enabled: true,
        default_source_lang: "auto",
        default_target_lang: "zh-cn",
        fallback_provider: "mock",
        fallback_enabled: true,
        timeout_ms: 5000,
        retry_limit: 1,
        rate_limit_per_minute: 30,
        daily_quota_chars: 1000,
        monthly_quota_chars: 5000,
        alert_threshold_percent: 75,
        media_ocr_enabled: true,
        media_ocr_provider: "google_vision",
        media_speech_enabled: true,
        media_speech_provider: "google_speech"
      }
    });
    expect(adminPatch.statusCode).toBe(200);
    expect(adminPatch.body).not.toMatch(/api_key|fake-google-key/i);
    expect(adminPatch.json().data).toMatchObject({
      provider: "google",
      enabled: true,
      fallback_provider: "mock",
      retry_limit: 1,
      media: {
        image_ocr: { enabled: true, provider: "google_vision" },
        speech_to_text: { enabled: true, provider: "google_speech" },
        no_media_payload_uploaded: true,
        no_screenshot_uploaded: true
      },
      can_update: true
    });

    const managerGet = await app.inject({ method: "GET", url: "/translation/settings", headers: managerAuth() });
    expect(managerGet.statusCode).toBe(200);
    expect(managerGet.json().data.can_update).toBe(false);
    expect(managerGet.body).not.toMatch(/api_key|fake-google-key/i);

    const agentGet = await app.inject({ method: "GET", url: "/translation/settings", headers: auth() });
    expect(agentGet.statusCode).toBe(200);
    expect(agentGet.json().data.role_scope).toBe("self_policy_limited");
    expect(agentGet.json().data.media).toBeUndefined();
    expect(agentGet.body).not.toMatch(/api_key|fake-google-key/i);

    const managerPatch = await app.inject({ method: "PATCH", url: "/translation/settings", headers: managerAuth(), payload: { provider: "mock" } });
    const agentPatch = await app.inject({ method: "PATCH", url: "/translation/settings", headers: auth(), payload: { provider: "mock" } });
    expect(managerPatch.statusCode).toBe(403);
    expect(agentPatch.statusCode).toBe(403);
  });

  it("stores translation provider config encrypted and rejects provider secret fields", async () => {
    const rejected = await app.inject({
      method: "PATCH",
      url: "/translation/settings",
      headers: adminAuth(),
      payload: { provider: "google", provider_secret: "do-not-store-provider-secret" }
    });
    expect(rejected.statusCode).toBe(400);
    expect(rejected.body).not.toContain("do-not-store-provider-secret");

    const ok = await app.inject({
      method: "PATCH",
      url: "/translation/settings",
      headers: adminAuth(),
      payload: { provider: "google", enabled: true, fallback_provider: "mock" }
    });
    expect(ok.statusCode).toBe(200);
    const row = await prisma.translationSetting.findFirstOrThrow({ where: { tenantId, provider: "google" } });
    expect(row.configEncrypted).toBeTruthy();
    expect(row.configEncrypted!).not.toContain("provider_secret_storage");
    const { decryptJson } = await import("../src/common/utils/encryption.js");
    const config = decryptJson<Record<string, unknown>>(row.configEncrypted!);
    expect(config.no_provider_secret_plaintext).toBe(true);
  });

  it("preflights image OCR and voice transcription metadata-only without media upload", async () => {
    const settings = await app.inject({
      method: "PATCH",
      url: "/translation/settings",
      headers: adminAuth(),
      payload: {
        provider: "google",
        media_ocr_enabled: true,
        media_ocr_provider: "google_vision",
        media_speech_enabled: true,
        media_speech_provider: "google_speech"
      }
    });
    expect(settings.statusCode).toBe(200);
    expect(settings.json().data.media.image_ocr).toMatchObject({ enabled: true, provider: "google_vision" });
    expect(settings.json().data.media.speech_to_text).toMatchObject({ enabled: true, provider: "google_speech" });
    expect(settings.body).not.toMatch(/image_bytes|audio_bytes|media_base64|screenshot_path|screenshot_base64/i);

    const image = await app.inject({
      method: "POST",
      url: "/translation/media/preflight",
      headers: auth(),
      payload: {
        kind: "image",
        media_fingerprint_hash: "media_hash_image_safe",
        target_lang: "zh-cn",
        platform: "whatsapp",
        conversation_fingerprint_hash: "conv_hash_media_safe",
        message_fingerprint_hash: "msg_hash_media_safe"
      }
    });
    expect(image.statusCode).toBe(200);
    expect(image.json().data).toMatchObject({
      kind: "image",
      configured: true,
      provider: "google_vision",
      next_action: "local_media_extraction_required",
      no_media_payload_uploaded: true,
      no_chat_text_logged: true
    });

    const audio = await app.inject({
      method: "POST",
      url: "/translation/media/preflight",
      headers: auth(),
      payload: {
        kind: "audio",
        media_fingerprint_hash: "media_hash_audio_safe",
        target_lang: "zh-cn",
        platform: "whatsapp",
        conversation_fingerprint_hash: "conv_hash_media_safe",
        message_fingerprint_hash: "msg_hash_audio_safe"
      }
    });
    expect(audio.statusCode).toBe(200);
    expect(audio.json().data).toMatchObject({
      kind: "audio",
      configured: true,
      provider: "google_speech",
      no_media_payload_uploaded: true
    });

    const rejected = await app.inject({
      method: "POST",
      url: "/translation/media/preflight",
      headers: auth(),
      payload: {
        kind: "image",
        media_fingerprint_hash: "media_hash_rejected_safe",
        target_lang: "zh-cn",
        media_base64: "do-not-upload-media-bytes"
      }
    });
    expect(rejected.statusCode).toBe(400);
    expect(rejected.body).not.toContain("do-not-upload-media-bytes");
    const audit = await prisma.auditLog.findFirst({ where: { actionType: "TRANSLATION_MEDIA_PREFLIGHT_REQUESTED" }, orderBy: { createdAt: "desc" } });
    expect(audit?.metadataEncrypted).toBeTruthy();
    expect(audit!.metadataEncrypted!).not.toMatch(/image_bytes|audio_bytes|media_base64|screenshot_path|screenshot_base64|chat text/i);
    const { decryptJson } = await import("../src/common/utils/encryption.js");
    const meta = decryptJson<Record<string, unknown>>(audit!.metadataEncrypted!);
    expect(meta).toMatchObject({
      media_kind: "audio",
      media_fingerprint_hash: "media_hash_audio_safe",
      configured: true,
      speech_provider: "google_speech",
      no_media_payload_uploaded: true,
      no_screenshot_uploaded: true
    });
  });

  it("records translation usage metadata-only and filters usage by role", async () => {
    const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.q).toBe("usage [PHONE]");
      return jsonResponse(200, { data: { translations: [{ translatedText: "usage result [PHONE]", detectedSourceLanguage: "en" }] } });
    });
    vi.stubGlobal("fetch", fetchSpy);

    const translated = await app.inject({
      method: "POST",
      url: "/translate/received",
      headers: auth(),
      payload: {
        redacted_text: "usage [PHONE]",
        target_lang: "zh-cn",
        direction: "inbound",
        trace_id: "trace_usage_meta",
        message_fingerprint_hash: "msg_hash_usage_meta",
        conversation_fingerprint_hash: "conv_hash_usage_meta"
      }
    });
    expect(translated.statusCode).toBe(200);
    const row = await prisma.translationUsage.findFirstOrThrow({ where: { tenantId }, orderBy: { createdAt: "desc" } });
    expect(row.charCount).toBe("usage [PHONE]".length);
    expect(row.traceIdHash).toBeTruthy();
    expect(row.traceIdHash).not.toBe("trace_usage_meta");
    expect(JSON.stringify(row)).not.toContain("usage [PHONE]");
    expect(JSON.stringify(row)).not.toContain("usage result");

    const adminUsage = await app.inject({ method: "GET", url: "/translation/usage", headers: adminAuth() });
    const managerUsage = await app.inject({ method: "GET", url: "/translation/usage", headers: managerAuth() });
    const agentUsage = await app.inject({ method: "GET", url: "/translation/usage", headers: auth() });
    const otherAgentUsage = await app.inject({ method: "GET", url: `/translation/usage?user_id=${agentId}`, headers: otherAgentAuth() });
    expect(adminUsage.statusCode).toBe(200);
    expect(managerUsage.statusCode).toBe(200);
    expect(agentUsage.statusCode).toBe(200);
    expect(otherAgentUsage.statusCode).toBe(403);
    expect(adminUsage.body).not.toContain("usage [PHONE]");
    expect(managerUsage.body).not.toContain("usage result");
    expect(agentUsage.json().data.every((r: { user_id: string | null }) => r.user_id === agentId)).toBe(true);
  });

  it("returns tenant stats without text and Agent stats stay self scoped", async () => {
    await prisma.translationUsage.createMany({
      data: [
        {
          tenantId,
          userId: agentId,
          role: "Agent",
          provider: "google",
          direction: "inbound",
          targetLang: "zh-cn",
          charCount: 10,
          requestCount: 1,
          cacheHit: false,
          safePayloadConfirmed: true,
          status: "success"
        },
        {
          tenantId,
          userId: otherAgentId,
          role: "Agent",
          provider: "google",
          direction: "inbound",
          targetLang: "zh-cn",
          charCount: 20,
          requestCount: 1,
          cacheHit: true,
          safePayloadConfirmed: true,
          status: "success"
        }
      ]
    });
    const adminStats = await app.inject({ method: "GET", url: "/translation/stats", headers: adminAuth() });
    const agentStats = await app.inject({ method: "GET", url: "/translation/stats", headers: auth() });
    const denied = await app.inject({ method: "GET", url: `/translation/stats?user_id=${otherAgentId}`, headers: auth() });
    expect(adminStats.statusCode).toBe(200);
    expect(adminStats.json().data.total_chars).toBe(30);
    expect(agentStats.statusCode).toBe(200);
    expect(agentStats.json().data.total_chars).toBe(10);
    expect(agentStats.json().data.scope).toBe("self");
    expect(denied.statusCode).toBe(403);
    expect(adminStats.body).not.toMatch(/raw_text|translated_text|message_text/i);
  });

  it("creates quota threshold/exceeded alerts, blocks Google, uses policy fallback and supports Admin ack", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse(200, { data: { translations: [{ translatedText: "should not be used" }] } }));
    vi.stubGlobal("fetch", fetchSpy);
    const settings = await app.inject({
      method: "PATCH",
      url: "/translation/settings",
      headers: adminAuth(),
      payload: {
        provider: "google",
        enabled: true,
        fallback_provider: "mock",
        fallback_enabled: true,
        daily_quota_chars: 5,
        monthly_quota_chars: 5,
        alert_threshold_percent: 50
      }
    });
    expect(settings.statusCode).toBe(200);

    const blocked = await app.inject({
      method: "POST",
      url: "/translate/received",
      headers: auth(),
      payload: {
        redacted_text: "quota [PHONE]",
        target_lang: "zh-cn",
        fallback_provider: "mock",
        trace_id: "trace_quota_policy",
        message_fingerprint_hash: "msg_hash_quota_policy"
      }
    });
    expect(blocked.statusCode).toBe(200);
    expect(blocked.json().data.fallback_used).toBe(true);
    expect(blocked.json().data.provider_status).toBe("policy_fallback");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(blocked.body).not.toContain("quota [PHONE]");

    const usage = await prisma.translationUsage.findFirstOrThrow({ where: { tenantId }, orderBy: { createdAt: "desc" } });
    expect(usage.status).toBe("quota_exceeded_fallback");
    expect(usage.provider).toBe("mock");
    const alerts = await app.inject({ method: "GET", url: "/translation/quota-alerts", headers: adminAuth() });
    expect(alerts.statusCode).toBe(200);
    expect(alerts.json().data.length).toBeGreaterThan(0);
    const alertId = alerts.json().data[0].id;
    const managerAck = await app.inject({ method: "POST", url: `/translation/quota-alerts/${alertId}/ack`, headers: managerAuth(), payload: {} });
    expect(managerAck.statusCode).toBe(403);
    const ack = await app.inject({ method: "POST", url: `/translation/quota-alerts/${alertId}/ack`, headers: adminAuth(), payload: {} });
    expect(ack.statusCode).toBe(200);
    expect(ack.json().data.status).toBe("acked");
    const quotaAudit = await prisma.auditLog.findFirst({ where: { actionType: "TRANSLATION_QUOTA_EXCEEDED" }, orderBy: { createdAt: "desc" } });
    const ackAudit = await prisma.auditLog.findFirst({ where: { actionType: "TRANSLATION_QUOTA_ALERT_ACKED" }, orderBy: { createdAt: "desc" } });
    expect(quotaAudit?.metadataEncrypted).toBeTruthy();
    expect(ackAudit?.metadataEncrypted).toBeTruthy();
    expect(quotaAudit!.metadataEncrypted!).not.toContain("quota [PHONE]");
  });

  it("supports MVP5.5 translation audit action types through metadata-only audit API", async () => {
    const actions = [
      "TRANSLATION_SETTINGS_UPDATED",
      "TRANSLATION_USAGE_RECORDED",
      "TRANSLATION_QUOTA_THRESHOLD_REACHED",
      "TRANSLATION_QUOTA_EXCEEDED",
      "TRANSLATION_PROVIDER_FALLBACK_BY_POLICY",
      "TRANSLATION_MEDIA_PREFLIGHT_REQUESTED",
      "TRANSLATION_MEDIA_OCR_CONFIG_UPDATED",
      "TRANSLATION_MEDIA_SPEECH_CONFIG_UPDATED"
    ];
    for (const action_type of actions) {
      const r = await app.inject({
        method: "POST",
        url: "/audit/events",
        headers: adminAuth(),
        payload: {
          action_type,
          resource_type: "translation",
          metadata: {
            provider: "google",
            fallback_provider: "mock",
            source_lang: "auto",
            target_lang: "zh-cn",
            char_count: 12,
            request_count: 1,
            cache_hit: false,
            status: "ok",
            trace_id_hash: "trace_hash_safe",
            no_chat_text_logged: true
          }
        }
      });
      expect(r.statusCode).toBe(201);
    }
  });
});

describe("outbound send language allowlist", () => {
  it("does not block outbound_preview target_lang outside send allowlist (preview translate only)", async () => {
    await prisma.user.update({
      where: { id: agentId },
      data: { allowedSendLanguages: '["en"]', translationEnabled: true }
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(200, {
          data: { translations: [{ translatedText: "你好" }] }
        })
      )
    );
    const r = await app.inject({
      method: "POST",
      url: "/translate/received",
      headers: auth(),
      payload: {
        redacted_text: "hello world",
        target_lang: "zh-cn",
        direction: "outbound_preview"
      }
    });
    expect(r.statusCode).toBe(200);
  });

  it("allows outbound_preview for English by default", async () => {
    await prisma.user.update({
      where: { id: agentId },
      data: { allowedSendLanguages: '["en"]', translationEnabled: true }
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(200, {
          data: { translations: [{ translatedText: "hello" }] }
        })
      )
    );
    const r = await app.inject({
      method: "POST",
      url: "/translate/received",
      headers: auth(),
      payload: {
        redacted_text: "你好世界",
        target_lang: "en",
        direction: "outbound_preview"
      }
    });
    expect(r.statusCode).toBe(200);
  });

  it("PATCH allowed_send_languages is returned on SafeUser and auth/me", async () => {
    const patch = await app.inject({
      method: "PATCH",
      url: `/users/${agentId}`,
      headers: adminAuth(),
      payload: { allowed_send_languages: ["en", "ms"] }
    });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().data.allowed_send_languages).toEqual(["en", "ms"]);

    // permission bump revokes refresh; re-login
    token = (await app.inject({ method: "POST", url: "/auth/login", payload: { username: "agent", password: PW } })).json().data.access;
    const me = await app.inject({ method: "GET", url: "/auth/me", headers: auth() });
    expect(me.statusCode).toBe(200);
    expect(me.json().data.allowed_send_languages).toEqual(["en", "ms"]);
  });
});
