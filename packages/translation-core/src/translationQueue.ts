// Safe translation task queue (MVP5.4).
//
// The queue tracks translation work as METADATA-ONLY task records. It never
// stores chat text of any kind — no raw_text, redacted_text, translated_text,
// original_text, DOM HTML or contact names. The actual redacted payload lives
// out-of-band in the caller's runtime, keyed by message_fingerprint_hash, and
// is handed to the provider by the caller's processor closure. This module only
// schedules, retries (bounded, with exponential backoff), gates fallback, and
// records safe counters.

import {
  computeBackoffDelayMs,
  DEFAULT_FALLBACK_CONFIG,
  isFallbackAllowed,
  resolveRetryPolicy,
  shouldRetry,
  type ProviderFallbackConfig,
  type RetryPolicyConfig,
  type TranslationErrorCode
} from "./retryPolicy.js";

export type TranslationTaskStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "unsafe_rejected"
  | "fallback_succeeded"
  | "fallback_failed";

export type TranslationProviderName = "google" | "mock";

// The ONLY fields a task record may ever hold. Enforced by construction.
export interface TranslationTask {
  task_id: string;
  message_fingerprint_hash: string;
  provider: TranslationProviderName;
  source_lang: string;
  target_lang: string;
  retry_count: number;
  status: TranslationTaskStatus;
  created_at: number;
  updated_at: number;
  trace_id: string;
  safe_payload_confirmed: boolean;
  fallback_used: boolean;
  cache_hit: boolean;
  last_error_code: TranslationErrorCode | null;
}

export interface EnqueueInput {
  message_fingerprint_hash: string;
  provider?: TranslationProviderName;
  source_lang?: string;
  target_lang: string;
  trace_id: string;
  safe_payload_confirmed: boolean;
}

// Result of a single provider attempt. Carries NO text back into the queue.
export interface AttemptOutcome {
  ok: boolean;
  cacheHit?: boolean;
  fallbackUsed?: boolean;
  unsafe?: boolean;
  errorCode?: TranslationErrorCode;
}

export interface AttemptContext {
  attempt: number;
  useFallback: boolean;
}

export type TaskProcessor = (task: Readonly<TranslationTask>, ctx: AttemptContext) => Promise<AttemptOutcome>;

export interface TranslationQueueStats {
  translated_count: number;
  failed_count: number;
  retry_count: number;
  fallback_count: number;
  cache_hit_count: number;
  unsafe_rejected_count: number;
  cancelled_count: number;
  last_error_code: TranslationErrorCode | null;
  last_success_at: number | null;
}

export interface EnqueueResult {
  task: Readonly<TranslationTask>;
  created: boolean;
}

export interface SafeTranslationQueueOptions {
  maxConcurrency?: number;
  maxRetries?: number;
  retryPolicy?: Partial<RetryPolicyConfig>;
  fallbackConfig?: ProviderFallbackConfig;
  now?: () => number;
  idGen?: () => string;
  sleep?: (ms: number) => Promise<void>;
}

// Keys allowed to appear on a serialized task record. Anything else is a leak.
const ALLOWED_TASK_KEYS: readonly string[] = [
  "task_id",
  "message_fingerprint_hash",
  "provider",
  "source_lang",
  "target_lang",
  "retry_count",
  "status",
  "created_at",
  "updated_at",
  "trace_id",
  "safe_payload_confirmed",
  "fallback_used",
  "cache_hit",
  "last_error_code"
];

// Substrings that must never appear as a key on a task record.
const FORBIDDEN_TASK_KEY_HINTS: readonly string[] = [
  "raw",
  "redact",
  "translated",
  "original",
  "text",
  "html",
  "contact",
  "phone",
  "email",
  "message_body",
  "body",
  "content"
];

export function forbiddenTaskKeys(record: Record<string, unknown>): string[] {
  const found: string[] = [];
  for (const key of Object.keys(record)) {
    if (ALLOWED_TASK_KEYS.includes(key)) continue;
    found.push(key);
  }
  for (const key of Object.keys(record)) {
    const lower = key.toLowerCase();
    if (FORBIDDEN_TASK_KEY_HINTS.some((hint) => lower.includes(hint)) && !ALLOWED_TASK_KEYS.includes(key)) {
      if (!found.includes(key)) found.push(key);
    }
  }
  return found;
}

const TERMINAL: ReadonlySet<TranslationTaskStatus> = new Set([
  "succeeded",
  "failed",
  "cancelled",
  "unsafe_rejected",
  "fallback_succeeded",
  "fallback_failed"
]);

function defaultSleep(ms: number): Promise<void> {
  return ms <= 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms));
}

export class SafeTranslationQueue {
  private readonly tasks = new Map<string, TranslationTask>();
  private readonly byFingerprint = new Map<string, string>();
  private readonly policy: RetryPolicyConfig;
  private readonly fallbackConfig: ProviderFallbackConfig;
  private readonly maxConcurrency: number;
  private readonly now: () => number;
  private readonly idGen: () => string;
  private readonly sleep: (ms: number) => Promise<void>;
  private idCounter = 0;
  private readonly stats: TranslationQueueStats = {
    translated_count: 0,
    failed_count: 0,
    retry_count: 0,
    fallback_count: 0,
    cache_hit_count: 0,
    unsafe_rejected_count: 0,
    cancelled_count: 0,
    last_error_code: null,
    last_success_at: null
  };

  constructor(options: SafeTranslationQueueOptions = {}) {
    this.policy = resolveRetryPolicy({ ...options.retryPolicy, maxRetries: options.maxRetries ?? options.retryPolicy?.maxRetries });
    this.fallbackConfig = options.fallbackConfig ?? DEFAULT_FALLBACK_CONFIG;
    this.maxConcurrency = Math.max(1, Math.min(3, options.maxConcurrency ?? 2));
    this.now = options.now ?? (() => Date.now());
    this.idGen = options.idGen ?? (() => `task_${(++this.idCounter).toString(36)}`);
    this.sleep = options.sleep ?? defaultSleep;
  }

  getStats(): TranslationQueueStats {
    return { ...this.stats };
  }

  snapshot(): Readonly<TranslationTask>[] {
    return Array.from(this.tasks.values()).map((t) => ({ ...t }));
  }

  getTask(fingerprint: string): Readonly<TranslationTask> | null {
    const id = this.byFingerprint.get(fingerprint);
    if (!id) return null;
    const task = this.tasks.get(id);
    return task ? { ...task } : null;
  }

  // Enqueue (or reactivate) a task for the given message fingerprint. There is
  // AT MOST ONE task per fingerprint — repeated enqueue/retry never appends a
  // second record, so callers render at most one translation block per message.
  enqueue(input: EnqueueInput): EnqueueResult {
    const existingId = this.byFingerprint.get(input.message_fingerprint_hash);
    const ts = this.now();

    if (existingId) {
      const existing = this.tasks.get(existingId);
      if (existing) {
        // Unsafe payloads are terminal and never reactivated.
        if (existing.status === "unsafe_rejected" || input.safe_payload_confirmed === false) {
          if (input.safe_payload_confirmed === false && existing.status !== "unsafe_rejected") {
            existing.status = "unsafe_rejected";
            existing.updated_at = ts;
            this.stats.unsafe_rejected_count += 1;
            this.stats.last_error_code = "UNSAFE_PAYLOAD_REJECTED";
          }
          return { task: { ...existing }, created: false };
        }
        if (!TERMINAL.has(existing.status)) {
          // Still active — dedup, do not append.
          return { task: { ...existing }, created: false };
        }
        // Terminal but retryable: reactivate the SAME record (no duplicate).
        existing.status = "queued";
        existing.updated_at = ts;
        existing.last_error_code = null;
        existing.target_lang = input.target_lang;
        existing.source_lang = input.source_lang ?? existing.source_lang;
        existing.trace_id = input.trace_id;
        return { task: { ...existing }, created: false };
      }
    }

    const id = this.idGen();
    const status: TranslationTaskStatus = input.safe_payload_confirmed === false ? "unsafe_rejected" : "queued";
    const task: TranslationTask = {
      task_id: id,
      message_fingerprint_hash: input.message_fingerprint_hash,
      provider: input.provider ?? "google",
      source_lang: input.source_lang ?? "auto",
      target_lang: input.target_lang,
      retry_count: 0,
      status,
      created_at: ts,
      updated_at: ts,
      trace_id: input.trace_id,
      safe_payload_confirmed: input.safe_payload_confirmed,
      fallback_used: false,
      cache_hit: false,
      last_error_code: status === "unsafe_rejected" ? "UNSAFE_PAYLOAD_REJECTED" : null
    };
    this.tasks.set(id, task);
    this.byFingerprint.set(input.message_fingerprint_hash, id);
    if (status === "unsafe_rejected") {
      this.stats.unsafe_rejected_count += 1;
      this.stats.last_error_code = "UNSAFE_PAYLOAD_REJECTED";
    }
    return { task: { ...task }, created: true };
  }

  // Cancel all queued (not-yet-started) tasks. Running tasks are left to finish
  // and already-completed safe results are untouched.
  cancelQueued(): number {
    let cancelled = 0;
    for (const task of this.tasks.values()) {
      if (task.status === "queued") {
        task.status = "cancelled";
        task.updated_at = this.now();
        cancelled += 1;
      }
    }
    this.stats.cancelled_count += cancelled;
    return cancelled;
  }

  // Run the processor over all currently-queued tasks with bounded concurrency.
  async run(processor: TaskProcessor): Promise<Readonly<TranslationTask>[]> {
    const pending = Array.from(this.tasks.values())
      .filter((t) => t.status === "queued")
      .map((t) => t.task_id);

    const workerCount = Math.max(1, Math.min(this.maxConcurrency, pending.length || 1));
    let cursor = 0;
    const next = (): string | undefined => (cursor < pending.length ? pending[cursor++] : undefined);

    const worker = async (): Promise<void> => {
      for (let id = next(); id !== undefined; id = next()) {
        const task = this.tasks.get(id);
        if (!task || task.status !== "queued") continue; // may have been cancelled
        await this.runTask(task, processor);
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return pending.map((id) => ({ ...(this.tasks.get(id) as TranslationTask) }));
  }

  private markTerminal(task: TranslationTask, status: TranslationTaskStatus): void {
    task.status = status;
    task.updated_at = this.now();
  }

  private async runTask(task: TranslationTask, processor: TaskProcessor): Promise<void> {
    task.status = "running";
    task.updated_at = this.now();
    let lastError: TranslationErrorCode = "UNKNOWN_ERROR";

    for (let attempt = 0; ; attempt++) {
      const outcome = await processor({ ...task }, { attempt, useFallback: false });

      if (outcome.unsafe) {
        task.last_error_code = "UNSAFE_PAYLOAD_REJECTED";
        this.stats.unsafe_rejected_count += 1;
        this.stats.last_error_code = "UNSAFE_PAYLOAD_REJECTED";
        this.markTerminal(task, "unsafe_rejected");
        return; // no retry, no fallback
      }

      if (outcome.ok) {
        this.recordSuccess(task, outcome, false);
        return;
      }

      lastError = outcome.errorCode ?? "UNKNOWN_ERROR";
      task.last_error_code = lastError;

      if (shouldRetry({ attempt, code: lastError, policy: this.policy })) {
        task.retry_count += 1;
        this.stats.retry_count += 1;
        task.updated_at = this.now();
        await this.sleep(computeBackoffDelayMs(attempt + 1, this.policy));
        continue;
      }
      break;
    }

    // Retries exhausted / non-retryable. Attempt provider fallback if allowed.
    if (isFallbackAllowed({ code: lastError, config: this.fallbackConfig })) {
      const fb = await processor({ ...task }, { attempt: task.retry_count + 1, useFallback: true });
      if (fb.unsafe) {
        task.last_error_code = "UNSAFE_PAYLOAD_REJECTED";
        this.stats.unsafe_rejected_count += 1;
        this.stats.last_error_code = "UNSAFE_PAYLOAD_REJECTED";
        this.markTerminal(task, "unsafe_rejected");
        return;
      }
      if (fb.ok) {
        this.recordSuccess(task, { ...fb, fallbackUsed: true }, true);
        return;
      }
      task.fallback_used = true;
      task.last_error_code = fb.errorCode ?? lastError;
      this.stats.failed_count += 1;
      this.stats.last_error_code = task.last_error_code;
      this.markTerminal(task, "fallback_failed");
      return;
    }

    this.stats.failed_count += 1;
    this.stats.last_error_code = lastError;
    this.markTerminal(task, "failed");
  }

  private recordSuccess(task: TranslationTask, outcome: AttemptOutcome, viaFallback: boolean): void {
    task.fallback_used = !!outcome.fallbackUsed || viaFallback;
    task.cache_hit = !!outcome.cacheHit;
    task.last_error_code = null;
    this.stats.translated_count += 1;
    this.stats.last_success_at = this.now();
    if (outcome.cacheHit) this.stats.cache_hit_count += 1;
    if (task.fallback_used) this.stats.fallback_count += 1;
    this.markTerminal(task, task.fallback_used ? "fallback_succeeded" : "succeeded");
  }
}
