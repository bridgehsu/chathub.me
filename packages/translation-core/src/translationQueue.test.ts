import { describe, it, expect } from "vitest";
import {
  forbiddenTaskKeys,
  SafeTranslationQueue,
  type AttemptContext,
  type AttemptOutcome,
  type TranslationTask
} from "./translationQueue.js";

function makeQueue(overrides = {}) {
  let clock = 1000;
  return new SafeTranslationQueue({
    maxConcurrency: 2,
    maxRetries: 2,
    retryPolicy: { baseDelayMs: 1, maxBackoffDelayMs: 4 },
    now: () => (clock += 1),
    sleep: async () => {
      /* no real delay in tests */
    },
    ...overrides
  });
}

const baseInput = {
  message_fingerprint_hash: "msg_hash_1",
  target_lang: "zh-cn",
  trace_id: "trace_abcdef",
  safe_payload_confirmed: true
};

describe("SafeTranslationQueue", () => {
  it("succeeds on first attempt and records safe stats", async () => {
    const q = makeQueue();
    q.enqueue(baseInput);
    await q.run(async () => ({ ok: true }));
    const stats = q.getStats();
    expect(stats.translated_count).toBe(1);
    expect(stats.failed_count).toBe(0);
    expect(q.getTask("msg_hash_1")?.status).toBe("succeeded");
    expect(stats.last_success_at).not.toBeNull();
  });

  it("retries a limited number of times then fails with a safe error", async () => {
    const q = makeQueue({ maxRetries: 2 });
    q.enqueue(baseInput);
    let calls = 0;
    await q.run(async () => {
      calls += 1;
      return { ok: false, errorCode: "PROVIDER_TIMEOUT" } as AttemptOutcome;
    });
    // initial + 2 retries = 3 primary attempts, then 1 fallback attempt (disabled here → see next test)
    // fallback is enabled by default, so timeout triggers one fallback call that also fails.
    expect(calls).toBe(4);
    const stats = q.getStats();
    expect(stats.retry_count).toBe(2);
    expect(q.getTask("msg_hash_1")?.status).toBe("fallback_failed");
    expect(stats.last_error_code).toBe("PROVIDER_TIMEOUT");
  });

  it("does not retry when fallback is disabled and count limit is 0", async () => {
    const q = makeQueue({
      maxRetries: 0,
      fallbackConfig: {
        fallbackEnabled: false,
        fallbackOnTimeout: false,
        fallbackOnQuota: false,
        fallbackOnNetworkError: false,
        fallbackOnUnsafePayload: false
      }
    });
    q.enqueue(baseInput);
    let calls = 0;
    await q.run(async () => {
      calls += 1;
      return { ok: false, errorCode: "PROVIDER_TIMEOUT" };
    });
    expect(calls).toBe(1);
    expect(q.getStats().retry_count).toBe(0);
    expect(q.getTask("msg_hash_1")?.status).toBe("failed");
  });

  it("falls back to a second provider on timeout and only sends safe payload", async () => {
    const q = makeQueue({ maxRetries: 0 });
    q.enqueue(baseInput);
    const seenContexts: AttemptContext[] = [];
    await q.run(async (task: Readonly<TranslationTask>, ctx: AttemptContext) => {
      seenContexts.push(ctx);
      // Assert the processor only ever receives a metadata task — never text.
      expect(forbiddenTaskKeys(task as unknown as Record<string, unknown>)).toEqual([]);
      if (!ctx.useFallback) return { ok: false, errorCode: "PROVIDER_TIMEOUT" };
      return { ok: true, fallbackUsed: true };
    });
    const stats = q.getStats();
    expect(stats.fallback_count).toBe(1);
    expect(stats.translated_count).toBe(1);
    expect(q.getTask("msg_hash_1")?.status).toBe("fallback_succeeded");
    expect(seenContexts.some((c) => c.useFallback)).toBe(true);
  });

  it("rejects unsafe payloads immediately without retry or fallback", async () => {
    const q = makeQueue();
    q.enqueue(baseInput);
    let calls = 0;
    await q.run(async () => {
      calls += 1;
      return { ok: false, unsafe: true };
    });
    expect(calls).toBe(1); // no retry, no fallback
    expect(q.getStats().unsafe_rejected_count).toBe(1);
    expect(q.getStats().fallback_count).toBe(0);
    expect(q.getTask("msg_hash_1")?.status).toBe("unsafe_rejected");
  });

  it("rejects a payload marked unsafe at enqueue and never runs it", async () => {
    const q = makeQueue();
    const { task } = q.enqueue({ ...baseInput, safe_payload_confirmed: false });
    expect(task.status).toBe("unsafe_rejected");
    let calls = 0;
    await q.run(async () => {
      calls += 1;
      return { ok: true };
    });
    expect(calls).toBe(0);
    expect(q.getStats().unsafe_rejected_count).toBe(1);
  });

  it("dedups by fingerprint — repeated retry never appends a duplicate task", async () => {
    const q = makeQueue();
    const a = q.enqueue(baseInput);
    const b = q.enqueue(baseInput);
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(a.task.task_id).toBe(b.task.task_id);
    expect(q.snapshot().length).toBe(1);

    await q.run(async () => ({ ok: false, errorCode: "PROVIDER_TIMEOUT" }));
    // Reactivate for a manual retry: still one record, same id.
    const c = q.enqueue(baseInput);
    expect(c.created).toBe(false);
    expect(c.task.task_id).toBe(a.task.task_id);
    expect(q.snapshot().length).toBe(1);
  });

  it("cancels queued tasks without affecting completed safe results", async () => {
    const q = makeQueue({ maxConcurrency: 1 });
    q.enqueue({ ...baseInput, message_fingerprint_hash: "done" });
    await q.run(async () => ({ ok: true }));

    q.enqueue({ ...baseInput, message_fingerprint_hash: "pending1" });
    q.enqueue({ ...baseInput, message_fingerprint_hash: "pending2" });
    const cancelled = q.cancelQueued();
    expect(cancelled).toBe(2);
    expect(q.getTask("done")?.status).toBe("succeeded");
    expect(q.getTask("pending1")?.status).toBe("cancelled");

    // A cancelled task is skipped by run().
    let calls = 0;
    await q.run(async () => {
      calls += 1;
      return { ok: true };
    });
    expect(calls).toBe(0);
  });

  it("respects the concurrency cap (rate-limits batch retries)", async () => {
    const q = makeQueue({ maxConcurrency: 2 });
    for (let i = 0; i < 6; i++) q.enqueue({ ...baseInput, message_fingerprint_hash: `m${i}` });
    let active = 0;
    let peak = 0;
    await q.run(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active -= 1;
      return { ok: true };
    });
    expect(peak).toBeLessThanOrEqual(2);
    expect(q.getStats().translated_count).toBe(6);
  });

  it("never exposes raw/redacted/translated text on any task record", async () => {
    const q = makeQueue();
    q.enqueue(baseInput);
    await q.run(async () => ({ ok: true }));
    for (const task of q.snapshot()) {
      const record = task as unknown as Record<string, unknown>;
      expect(forbiddenTaskKeys(record)).toEqual([]);
      const json = JSON.stringify(record);
      expect(json).not.toMatch(/redacted_text|translated_text|raw_text|original_text|dom_html/i);
    }
  });

  it("counts cache hits in stats", async () => {
    const q = makeQueue();
    q.enqueue(baseInput);
    await q.run(async () => ({ ok: true, cacheHit: true }));
    expect(q.getStats().cache_hit_count).toBe(1);
    expect(q.getTask("msg_hash_1")?.cache_hit).toBe(true);
  });
});
