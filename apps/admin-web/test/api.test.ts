import { describe, it, expect, vi } from "vitest";
import { makeClient, networkFailClient } from "./helpers.js";
import * as authApi from "../src/api/authApi.js";
import { listUsers } from "../src/api/usersApi.js";
import { listAuditLogs } from "../src/api/auditApi.js";
import { getPermissionMatrix } from "../src/api/permissionsApi.js";
import { getIntegrationSettings, updateIntegrationSettings } from "../src/api/settingsApi.js";
import {
  ackTranslationQuotaAlert,
  getTranslationQuotaAlerts,
  getTranslationSettings,
  getTranslationStats,
  getTranslationUsage,
  updateTranslationSettings,
} from "../src/api/translationAdminApi.js";
import { ApiError } from "../src/api/errors.js";

const ACCESS = "ACCESS_TOKEN_aaa.bbb.ccc";
const REFRESH = "REFRESH_TOKEN_xyz_123";
const NEW_ACCESS = "ACCESS_TOKEN_new.222.333";
const NEW_REFRESH = "REFRESH_TOKEN_new_999";
const PASSWORD = "Sup3rSecret!pw";

const loginOk = {
  ok: true,
  data: {
    access: ACCESS,
    refresh: REFRESH,
    user: {
      id: "u1",
      username: "admin",
      role: "Admin",
      tenant_id: "t1",
      status: "active",
      permission_version: 1,
    },
  },
};

describe("auth flow", () => {
  it("1. login success stores tokens + returns user", async () => {
    const { client, tokens } = makeClient((req) => {
      expect(req.url).toBe("http://test.local/auth/login");
      expect(req.method).toBe("POST");
      return { status: 200, body: loginOk };
    });
    const res = await authApi.login("admin", PASSWORD, client);
    expect(res.user.username).toBe("admin");
    expect(tokens.getAccess()).toBe(ACCESS);
    expect(tokens.getRefresh()).toBe(REFRESH);
  });

  it("2. login failure → ApiError invalid_credentials, no tokens", async () => {
    const { client, tokens } = makeClient(() => ({
      status: 401,
      body: { ok: false, error: "invalid_credentials" },
    }));
    await expect(authApi.login("admin", "wrong", client)).rejects.toMatchObject({
      code: "invalid_credentials",
    });
    expect(tokens.getAccess()).toBeNull();
  });

  it("3. /auth/me restores user (bearer attached)", async () => {
    const { client, calls } = makeClient(
      (req) => {
        expect(req.headers["authorization"]).toBe(`Bearer ${ACCESS}`);
        return {
          status: 200,
          body: {
            ok: true,
            data: {
              user_id: "u1",
              username: "admin",
              role: "Admin",
              tenant_id: "t1",
              status: "active",
              permission_version: 1,
            },
          },
        };
      },
      { initialTokens: { access: ACCESS, refresh: REFRESH } }
    );
    const me = await authApi.me(client);
    expect(me.username).toBe("admin");
    expect(calls[0].headers["authorization"]).toContain("Bearer");
  });

  it("4. logout clears tokens", async () => {
    const { client, tokens } = makeClient(() => ({ status: 200, body: { ok: true } }), {
      initialTokens: { access: ACCESS, refresh: REFRESH },
    });
    await authApi.logout(client);
    expect(tokens.getAccess()).toBeNull();
    expect(tokens.getRefresh()).toBeNull();
  });
});

describe("error mapping", () => {
  it("12. 403 → forbidden", async () => {
    const { client } = makeClient(
      () => ({ status: 403, body: { ok: false, error: "forbidden" } }),
      { initialTokens: { access: ACCESS, refresh: REFRESH } }
    );
    await expect(listUsers(client)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("5xx → server_error", async () => {
    const { client } = makeClient(
      () => ({ status: 500, body: { ok: false, error: "internal_error" } }),
      { initialTokens: { access: ACCESS, refresh: REFRESH } }
    );
    await expect(listUsers(client)).rejects.toMatchObject({ code: "server_error" });
  });

  it("13. backend down → network error", async () => {
    const { client } = networkFailClient();
    await expect(listUsers(client)).rejects.toMatchObject({ code: "network" });
  });
});

describe("401 → refresh flow", () => {
  it("refresh succeeds → original request retried with new token", async () => {
    let usersCall = 0;
    const { client, tokens } = makeClient(
      (req) => {
        if (req.url.endsWith("/users")) {
          usersCall += 1;
          if (usersCall === 1) return { status: 401, body: { ok: false, error: "unauthorized" } };
          expect(req.headers["authorization"]).toBe(`Bearer ${NEW_ACCESS}`);
          return { status: 200, body: { ok: true, data: [] } };
        }
        if (req.url.endsWith("/auth/refresh")) {
          return {
            status: 200,
            body: { ok: true, data: { access: NEW_ACCESS, refresh: NEW_REFRESH } },
          };
        }
        return { status: 404, body: { ok: false } };
      },
      { initialTokens: { access: ACCESS, refresh: REFRESH } }
    );
    const rows = await listUsers(client);
    expect(rows).toEqual([]);
    expect(tokens.getAccess()).toBe(NEW_ACCESS);
    expect(usersCall).toBe(2);
  });

  it("refresh fails → onUnauthorized fired, tokens cleared, ApiError unauthorized", async () => {
    const { client, tokens, getUnauthorizedCount } = makeClient(
      (req) => {
        if (req.url.endsWith("/auth/refresh"))
          return { status: 401, body: { ok: false, error: "invalid_token" } };
        return { status: 401, body: { ok: false, error: "unauthorized" } };
      },
      { initialTokens: { access: ACCESS, refresh: REFRESH } }
    );
    await expect(listUsers(client)).rejects.toMatchObject({ code: "unauthorized" });
    expect(getUnauthorizedCount()).toBe(1);
    expect(tokens.getAccess()).toBeNull();
  });
});

describe("data pages", () => {
  it("5. users page loads list", async () => {
    const users = [
      {
        id: "u1",
        username: "admin",
        role: "Admin",
        status: "active",
        tenant_id: "t1",
        permission_version: 1,
        last_login_at: null,
        created_at: "2026-06-30T00:00:00Z",
      },
    ];
    const { client } = makeClient(() => ({ status: 200, body: { ok: true, data: users } }), {
      initialTokens: { access: ACCESS, refresh: REFRESH },
    });
    const rows = await listUsers(client);
    expect(rows).toHaveLength(1);
    // SafeUser 绝不含 password_hash / email_encrypted
    const raw = JSON.stringify(rows);
    expect(raw).not.toContain("password_hash");
    expect(raw).not.toContain("email_encrypted");
  });

  it("8/9/10. audit logs load with pagination, summary only (no metadata_encrypted / no plaintext)", async () => {
    const env = {
      ok: true,
      data: [
        {
          id: "a1",
          created_at: "2026-06-30T00:00:00Z",
          user_id: "u1",
          role: "Admin",
          action_type: "AUTH_LOGIN",
          resource_type: null,
          resource_id_hash: null,
          reason_code: null,
          platform: "whatsapp",
          metadata_summary: { success: true, platform: "whatsapp", no_chat_text_logged: true },
          ip_hash: "abcd1234",
          user_agent_hash: "ef567890",
        },
      ],
      pagination: { page: 1, page_size: 20, returned: 1, filtered_total: 1 },
    };
    const { client } = makeClient(() => ({ status: 200, body: env }), {
      initialTokens: { access: ACCESS, refresh: REFRESH },
    });
    const res = await listAuditLogs({ page: 1 }, client);
    expect(res.rows).toHaveLength(1);
    expect(res.pagination?.filtered_total).toBe(1);
    const raw = JSON.stringify(res);
    expect(raw).not.toContain("metadata_encrypted");
    // 不出现敏感原文标志性子串
    for (const forbidden of ["@gmail", "bankcard_number", "mnemonic_words", "0x", "+1", "+86"]) {
      expect(raw).not.toContain(forbidden);
    }
  });

  it("11. permissions matrix loads", async () => {
    const matrix = { USERS_CREATE: { Admin: true, Manager: false, Agent: false } };
    const { client } = makeClient(() => ({ status: 200, body: { ok: true, data: { matrix } } }), {
      initialTokens: { access: ACCESS, refresh: REFRESH },
    });
    const m = await getPermissionMatrix(client);
    expect(m.USERS_CREATE.Admin).toBe(true);
    expect(m.USERS_CREATE.Agent).toBe(false);
  });

  it("settings API loads safe summaries and updates without returning key plaintext", async () => {
    const key = "fake-google-key-for-admin-api-tests";
    const settings = {
      translation: {
        provider: "google",
        google: {
          configured: true,
          effective_configured: true,
          env_fallback_configured: false,
          updated_at: "2026-07-01T00:00:00.000Z",
        },
        ai_translator: {
          enabled: true,
          provider: "openai",
          model: "gpt-test",
          model_version: "stable",
        },
      },
      ai: {
        active_provider: "openai",
        providers: {
          openai: { configured: true, model: "gpt-test" },
          claude_code: { configured: false, model: "claude-code", command: "claude" },
          anthropic: { configured: false, model: "claude-test" },
          custom: { configured: false, model: "custom-model", base_url: null },
        },
        multi_agent: {
          enabled: true,
          strategy: "supervisor",
          agents: [
            {
              id: "a1",
              name: "Safety",
              provider: "claude_code",
              model: "claude-code",
              role: "safety_review",
              enabled: true,
            },
          ],
        },
      },
      safety: { no_key_plaintext_returned: true, encrypted_at_rest: true },
    };
    const { client, calls } = makeClient(
      (req) => {
        if (req.url.endsWith("/settings/integrations") && req.method === "PATCH")
          return { status: 200, body: { ok: true, data: settings } };
        return { status: 200, body: { ok: true, data: settings } };
      },
      { initialTokens: { access: ACCESS, refresh: REFRESH } }
    );
    const loaded = await getIntegrationSettings(client);
    expect(loaded.translation.google.configured).toBe(true);
    const saved = await updateIntegrationSettings(
      { translation: { google: { api_key: key } } },
      client
    );
    expect(saved.safety.no_key_plaintext_returned).toBe(true);
    expect(JSON.stringify(saved)).not.toContain(key);
    expect(JSON.stringify(calls.at(-1)?.body)).toContain(key);
  });

  it("MVP5.5 translation admin APIs load settings, usage, stats and quota alerts without secret/text", async () => {
    const translationSettings = {
      provider: "google",
      enabled: true,
      default_source_lang: "auto",
      default_target_lang: "zh-cn",
      fallback_provider: "mock",
      fallback_enabled: true,
      timeout_ms: 8000,
      retry_limit: 2,
      rate_limit_per_minute: 60,
      daily_quota_chars: 1000,
      monthly_quota_chars: 10000,
      alert_threshold_percent: 80,
      quota: {
        daily_used_chars: 120,
        monthly_used_chars: 400,
        daily_quota_exceeded: false,
        monthly_quota_exceeded: false,
        rate_limit_exceeded: false,
        quota_exceeded: false,
      },
      role_scope: "tenant",
      can_update: true,
      updated_at: "2026-07-02T00:00:00.000Z",
      media: {
        image_ocr: { enabled: true, provider: "google_vision" },
        speech_to_text: { enabled: true, provider: "google_speech" },
        no_media_payload_uploaded: true,
        no_screenshot_uploaded: true,
      },
      safety: {
        no_key_plaintext_returned: true,
        provider_key_encrypted_or_env_only: true,
        no_chat_text_logged: true,
        no_sensitive_value_logged: true,
      },
    };
    const usage = [
      {
        id: "tu1",
        created_at: "2026-07-02T00:00:00.000Z",
        user_id: "u1",
        role: "Admin",
        platform: "whatsapp",
        account_env_id: "env1",
        provider: "google",
        direction: "inbound",
        source_lang: "auto",
        target_lang: "zh-cn",
        char_count: 42,
        request_count: 1,
        cache_hit: false,
        safe_payload_confirmed: true,
        status: "success",
        trace_id_hash: "trace_hash_safe",
        message_fingerprint_hash: "msg_hash_safe",
        conversation_fingerprint_hash: "conv_hash_safe",
      },
    ];
    const stats = {
      total_chars: 42,
      request_count: 1,
      success_count: 1,
      failed_count: 0,
      cache_hit_count: 0,
      scope: "tenant",
      no_chat_text_logged: true,
      no_sensitive_value_logged: true,
    };
    const alerts = [
      {
        id: "qa1",
        provider: "google",
        quota_type: "daily",
        threshold_percent: 80,
        used_chars: 900,
        quota_chars: 1000,
        status: "open",
        created_at: "2026-07-02T00:00:00.000Z",
        acknowledged_by: null,
        acknowledged_at: null,
      },
    ];
    const { client, calls } = makeClient(
      (req) => {
        const body = (req.body ?? {}) as { provider?: string };
        if (req.url.endsWith("/translation/settings") && req.method === "PATCH")
          return {
            status: 200,
            body: { ok: true, data: { ...translationSettings, provider: body.provider } },
          };
        if (req.url.endsWith("/translation/settings"))
          return { status: 200, body: { ok: true, data: translationSettings } };
        if (req.url.includes("/translation/usage"))
          return {
            status: 200,
            body: {
              ok: true,
              data: usage,
              pagination: { page: 1, page_size: 20, returned: 1, filtered_total: 1 },
            },
          };
        if (req.url.endsWith("/translation/stats"))
          return { status: 200, body: { ok: true, data: stats } };
        if (req.url.endsWith("/translation/quota-alerts/qa1/ack"))
          return {
            status: 200,
            body: {
              ok: true,
              data: { id: "qa1", status: "acked", acknowledged_at: "2026-07-02T00:01:00.000Z" },
            },
          };
        if (req.url.endsWith("/translation/quota-alerts"))
          return { status: 200, body: { ok: true, data: alerts } };
        return { status: 404, body: { ok: false, error: "not_found" } };
      },
      { initialTokens: { access: ACCESS, refresh: REFRESH } }
    );

    const loadedSettings = await getTranslationSettings(client);
    const updated = await updateTranslationSettings(
      {
        provider: "mock",
        fallback_enabled: false,
        media_ocr_enabled: true,
        media_ocr_provider: "google_vision",
        media_speech_enabled: true,
        media_speech_provider: "google_speech",
      },
      client
    );
    const usageRows = await getTranslationUsage(client);
    const loadedStats = await getTranslationStats(client);
    const loadedAlerts = await getTranslationQuotaAlerts(client);
    const acked = await ackTranslationQuotaAlert("qa1", client);
    const raw = JSON.stringify({
      loadedSettings,
      updated,
      usageRows,
      loadedStats,
      loadedAlerts,
      acked,
    });

    expect(loadedSettings.safety.no_key_plaintext_returned).toBe(true);
    expect(loadedSettings.media?.image_ocr.provider).toBe("google_vision");
    expect(loadedSettings.media?.speech_to_text.provider).toBe("google_speech");
    expect(updated.provider).toBe("mock");
    expect(usageRows.data?.[0].char_count).toBe(42);
    expect(loadedStats.total_chars).toBe(42);
    expect(loadedAlerts[0].status).toBe("open");
    expect(acked.status).toBe("acked");
    expect(raw).not.toMatch(
      /api_key|secret|token|password|raw_text|redacted_text|translated_text|contact_name|dom_html|media_base64|image_bytes|audio_bytes|screenshot_path|screenshot_base64/i
    );
    expect(JSON.stringify(calls.at(1)?.body)).not.toMatch(
      /api_key|secret|raw_text|translated_text|media_base64|image_bytes|audio_bytes|screenshot_path|screenshot_base64/i
    );
  });
});

describe("secrets never logged", () => {
  it("14/15. no token and no password reach console during login + refresh", async () => {
    const spies = [
      vi.spyOn(console, "log").mockImplementation(() => undefined),
      vi.spyOn(console, "info").mockImplementation(() => undefined),
      vi.spyOn(console, "warn").mockImplementation(() => undefined),
      vi.spyOn(console, "error").mockImplementation(() => undefined),
      vi.spyOn(console, "debug").mockImplementation(() => undefined),
    ];
    const { client } = makeClient((req) => {
      if (req.url.endsWith("/auth/login")) return { status: 200, body: loginOk };
      if (req.url.endsWith("/users")) return { status: 200, body: { ok: true, data: [] } };
      return { status: 404, body: { ok: false } };
    });
    await authApi.login("admin", PASSWORD, client);
    await listUsers(client);

    const logged = spies
      .flatMap((s) => s.mock.calls.flat())
      .map((a) => (typeof a === "string" ? a : JSON.stringify(a)))
      .join(" ");
    expect(logged).not.toContain(ACCESS);
    expect(logged).not.toContain(REFRESH);
    expect(logged).not.toContain(PASSWORD);
    spies.forEach((s) => s.mockRestore());
  });
});

it("ApiError carries friendly non-sensitive message", () => {
  const e = new ApiError("forbidden", 403);
  expect(e.message).toContain("权限不足");
  expect(e.message).not.toContain("token");
});
