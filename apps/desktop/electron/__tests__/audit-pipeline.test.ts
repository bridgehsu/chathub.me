import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildSafetyAuditEvent,
  flushPendingAuditQueue,
  normalizeSafetyAuditActionType,
  readPendingAuditQueue,
  sanitizeSafetyAuditMetadata,
  writeSafetyAuditEvent
} from "../audit-pipeline.js";

let dir = "";
let queuePath = "";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hx-audit-pipeline-"));
  queuePath = join(dir, "desktop-safety-audit-pending-queue.jsonl");
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

describe("desktop safety audit pipeline", () => {
  it("normalizes local policy aliases to backend-supported action types", () => {
    expect(normalizeSafetyAuditActionType("DLP_POLICY_LEVEL1_LOCKED")).toBe("DLP_LEVEL_1_CHAT_LOCKED");
    expect(normalizeSafetyAuditActionType("DLP_POLICY_REPLACED_AND_SENT_PLACEHOLDER")).toBe("DLP_LEVEL_2_REPLACED");
    expect(normalizeSafetyAuditActionType("DLP_POLICY_LEVEL3_ALERT_ONLY")).toBe("DLP_LEVEL_3_ALERT_ONLY");
    expect(normalizeSafetyAuditActionType("UNKNOWN_LOCAL_ACTION")).toBe("SEND_GUARD_BLOCKED_NO_SEND");
  });

  it("rejects forbidden metadata and sensitive-looking values", () => {
    expect(sanitizeSafetyAuditMetadata({ message_text: "not stored" }).ok).toBe(false);
    expect(sanitizeSafetyAuditMetadata({ password: "not stored" }).ok).toBe(false);
    expect(sanitizeSafetyAuditMetadata({ status: "+60123456789" }).ok).toBe(false);
    expect(sanitizeSafetyAuditMetadata({ status: "a@b.example" }).ok).toBe(false);
    expect(sanitizeSafetyAuditMetadata({ status: "4111 1111 1111 1111" }).ok).toBe(false);
  });

  it("builds metadata-only audit events and moves message hashes into allowed top-level fields", () => {
    const built = buildSafetyAuditEvent({
      action_type: "RECENT_MESSAGE_DLP_LOCKED",
      platform: "whatsapp",
      conversation_fingerprint_hash: "conv_hash_1234567890",
      attempted_message_hash: "msg_hash_1234567890",
      arabic_digit_count: 10,
      english_digit_word_count: 0,
      mixed_digit_count: 0,
      risk_hash: "risk_hash_1234567890",
      no_chat_text_logged: true,
      no_sensitive_value_logged: true
    }, "recent_message_dlp");
    expect(built.ok).toBe(true);
    expect(built.body?.message_fingerprint_hash).toBe("msg_hash_1234567890");
    expect(built.body?.metadata).not.toHaveProperty("attempted_message_hash");
    expect(built.body?.metadata.counts).toEqual({ arabic_digit_count: 10, english_digit_word_count: 0, mixed_digit_count: 0 });
  });

  it("queues metadata-only events when backend audit is unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    const res = await writeSafetyAuditEvent({
      queuePath,
      baseUrl: "http://api",
      accessToken: "access-a",
      resourceType: "send_guard",
      rawEvent: {
        action_type: "SEND_GUARD_BLOCKED_NO_SEND",
        platform: "whatsapp",
        sensitive_types: ["PHONE"],
        sensitive_counts: { PHONE: 1 },
        original_sent_to_platform: false,
        audit_failure_does_not_disable_dlp: true,
        audit_failure_does_not_allow_sensitive_send: true
      }
    });
    expect(res.status).toBe("queued");
    const queue = readPendingAuditQueue(queuePath);
    expect(queue).toHaveLength(1);
    const rawQueue = readFileSync(queuePath, "utf8");
    expect(rawQueue).not.toMatch(/message_text|raw_text|password|refresh_token|secret/i);
    expect(rawQueue).toContain("audit_failure_does_not_disable_dlp");
  });

  it("flushes pending queue after backend audit recovers", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(503, { ok: false })));
    await writeSafetyAuditEvent({
      queuePath,
      baseUrl: "http://api",
      accessToken: "access-a",
      resourceType: "visible_redaction",
      rawEvent: {
        action_type: "VISIBLE_REDACTION_AUTO_APPLIED",
        processed_count: 2,
        no_chat_text_logged: true,
        no_sensitive_value_logged: true,
        no_dom_html_logged: true
      }
    });
    expect(readPendingAuditQueue(queuePath)).toHaveLength(1);

    const fetchFn = vi.fn(async () => jsonResponse(201, { ok: true, data: { id: "a1" } }));
    vi.stubGlobal("fetch", fetchFn);
    const flushed = await flushPendingAuditQueue({ queuePath, baseUrl: "http://api", accessToken: "access-a" });
    expect(flushed).toEqual({ flushed: 1, remaining: 0 });
    expect(readPendingAuditQueue(queuePath)).toHaveLength(0);
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(init.headers && JSON.stringify(init.headers))).not.toContain("refresh");
  });
});
