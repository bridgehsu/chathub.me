import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClient } from "./apiClient.js";
import {
  clearAuditQueue,
  flushDesktopAuditQueue,
  readAuditQueue,
  recordDesktopAudit,
  sanitizeDesktopAuditMetadata
} from "./auditApi.js";
import { memoryStore, TokenStore } from "./tokenStore.js";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("desktop audit metadata-only client", () => {
  beforeEach(() => {
    localStorage.clear();
    clearAuditQueue();
  });

  it("sends a metadata-only desktop audit event when authenticated", async () => {
    const tokens = new TokenStore(memoryStore());
    tokens.set("access-a", "refresh-a");
    const fetchFn = vi.fn(async () => jsonResponse(201, { ok: true, data: { id: "a1" } }));
    const client = new ApiClient({ baseUrl: "http://api", tokens, fetchFn });
    const status = await recordDesktopAudit({
      action_type: "DESKTOP_PERMISSION_DENIED",
      reason_code: "AGENT_DENIED",
      metadata: { role: "Agent", tenant_id: "t1", user_id: "u1", status: "denied" }
    }, client);
    expect(status).toBe("synced");
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init?.body));
    expect(body.metadata.no_chat_text_logged).toBe(true);
    expect(JSON.stringify(body)).not.toContain("password");
  });

  it("queues metadata-only events when no token is available", async () => {
    const client = new ApiClient({ baseUrl: "http://api", tokens: new TokenStore(memoryStore()) });
    const status = await recordDesktopAudit({
      action_type: "DESKTOP_LOGIN_FAILED",
      reason_code: "invalid_credentials",
      metadata: { action: "login", status: "failed" }
    }, client);
    expect(status).toBe("queued");
    const queue = readAuditQueue();
    expect(queue).toHaveLength(1);
    const text = JSON.stringify(queue);
    expect(text).not.toMatch(/password|token|message_text|raw_text/i);
  });

  it("flushes queued metadata-only events after auth is available", async () => {
    const tokens = new TokenStore(memoryStore());
    const client = new ApiClient({ baseUrl: "http://api", tokens });
    await recordDesktopAudit({
      action_type: "SEND_GUARD_BLOCKED_NO_SEND",
      reason_code: "backend_down",
      metadata: {
        platform: "desktop",
        action: "send_guard",
        sensitive_types: ["PHONE"],
        sensitive_counts: { PHONE: 1 },
        audit_failure_does_not_disable_dlp: true,
        audit_failure_does_not_allow_sensitive_send: true
      }
    }, client);
    expect(readAuditQueue()).toHaveLength(1);

    tokens.set("access-a", "refresh-a");
    const fetchFn = vi.fn(async () => jsonResponse(201, { ok: true, data: { id: "a1" } }));
    const authedClient = new ApiClient({ baseUrl: "http://api", tokens, fetchFn });
    const res = await flushDesktopAuditQueue(authedClient);
    expect(res).toEqual({ flushed: 1, remaining: 0 });
    expect(readAuditQueue()).toHaveLength(0);
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.action_type).toBe("SEND_GUARD_BLOCKED_NO_SEND");
    expect(body.metadata.audit_failure_does_not_disable_dlp).toBe(true);
    expect(JSON.stringify(body)).not.toMatch(/message_text|raw_text|password|refresh/i);
  });

  it("rejects forbidden fields and sensitive-looking values", () => {
    expect(sanitizeDesktopAuditMetadata({ message_text: "hello" }).ok).toBe(false);
    expect(sanitizeDesktopAuditMetadata({ token: "abc" }).ok).toBe(false);
    expect(sanitizeDesktopAuditMetadata({ status: "+60123456789" }).ok).toBe(false);
    expect(sanitizeDesktopAuditMetadata({ status: "a@b.example" }).ok).toBe(false);
    expect(sanitizeDesktopAuditMetadata({ status: "4111 1111 1111 1111" }).ok).toBe(false);
    expect(sanitizeDesktopAuditMetadata({ status: "0x52908400098527886E0F7030069857D2E4169EE7" }).ok).toBe(false);
  });

  it("allows safe safety metadata arrays and count objects", () => {
    const sanitized = sanitizeDesktopAuditMetadata({
      action: "recent_dlp",
      sensitive_types: ["PHONE_LIKE_SEQUENCE"],
      counts: { arabic_digit_count: 10 },
      message_fingerprint_hashes: ["hash_1234567890abcdef"],
      no_chat_text_logged: true,
      no_sensitive_value_logged: true
    });
    expect(sanitized.ok).toBe(true);
    expect(sanitized.clean.counts).toEqual({ arabic_digit_count: 10 });
  });
});
