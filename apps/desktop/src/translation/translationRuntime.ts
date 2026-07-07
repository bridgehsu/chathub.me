// Desktop safe translation runtime (MVP5.4).
//
// Orchestrates manual retry, batch retry, conversation re-translation and
// provider fallback on top of the metadata-only SafeTranslationQueue. The
// redacted payload text lives HERE, out-of-band, keyed by fingerprint hash, and
// is handed to the backend only through the translate function. The queue and
// its task records never see any chat text. Nothing in this module logs chat
// text or DOM HTML.

import {
  SafeTranslationQueue,
  classifyTranslationErrorCode,
  safeErrorMessage,
  type AttemptContext,
  type AttemptOutcome,
  type ProviderFallbackConfig,
  type TranslationErrorCode,
  type TranslationQueueStats,
  type TranslationTask
} from "@hx/translation-core";
import { ApiError } from "../api/errors.js";
import {
  translateReceived,
  type TranslateReceivedInput,
  type TranslateReceivedResult
} from "../api/translationApi.js";

export type TranslateFn = (input: TranslateReceivedInput) => Promise<TranslateReceivedResult>;

export interface RuntimeMessage {
  message_fingerprint_hash: string;
  conversation_fingerprint_hash: string;
  redacted_text: string;
  target_lang: string;
  source_lang?: string;
  // Local pre-check result: a message flagged unsafe is never uploaded.
  unsafe?: boolean;
  locked?: boolean;
}

export interface RuntimeApplyResult {
  message_fingerprint_hash: string;
  trace_id: string;
  ok: boolean;
  status: TranslationTask["status"];
  created: boolean;
  translated_text?: string;
  fallback_used: boolean;
  cache_hit: boolean;
  retry_count: number;
  error_code?: TranslationErrorCode;
  error_safe_message?: string;
}

export interface BatchResult {
  results: RuntimeApplyResult[];
  stats: {
    requested: number;
    translated: number;
    failed: number;
    unsafe_rejected: number;
    fallback_used: number;
    cache_hit: number;
    skipped: number;
  };
}

export interface TranslationRuntimeOptions {
  accountEnvId: string;
  fallbackProvider?: "mock" | "none";
  retryCountLimit?: number;
  maxConcurrency?: number;
  fallbackConfig?: ProviderFallbackConfig;
  translate?: TranslateFn;
  idGen?: () => string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

interface PayloadEntry {
  redacted_text: string;
  conversation_fingerprint_hash: string;
  unsafe: boolean;
  locked: boolean;
}

let traceCounter = 0;
function defaultTraceId(): string {
  traceCounter += 1;
  return `trace_${Date.now().toString(36)}_${traceCounter.toString(36)}`;
}

export class TranslationRuntime {
  private readonly queue: SafeTranslationQueue;
  private readonly accountEnvId: string;
  private readonly fallbackProvider: "mock" | "none";
  private readonly translate: TranslateFn;
  private readonly idGen: () => string;
  // Out-of-band payload + result stores. NEVER handed to the queue.
  private readonly payloads = new Map<string, PayloadEntry>();
  private readonly results = new Map<string, RuntimeApplyResult>();

  constructor(options: TranslationRuntimeOptions) {
    this.accountEnvId = options.accountEnvId;
    this.fallbackProvider = options.fallbackProvider ?? "mock";
    this.translate = options.translate ?? ((input) => translateReceived(input));
    this.idGen = options.idGen ?? defaultTraceId;
    this.queue = new SafeTranslationQueue({
      maxConcurrency: options.maxConcurrency ?? 2,
      maxRetries: options.retryCountLimit ?? 2,
      fallbackConfig: options.fallbackConfig,
      idGen: options.idGen,
      now: options.now,
      sleep: options.sleep
    });
  }

  getStats(): TranslationQueueStats {
    return this.queue.getStats();
  }

  getResult(hash: string): RuntimeApplyResult | null {
    return this.results.get(hash) ?? null;
  }

  cancelRetryQueue(): number {
    return this.queue.cancelQueued();
  }

  // Register a single message and enqueue it (dedup by fingerprint). Returns the
  // task record so the caller knows whether a new block should be appended.
  private register(message: RuntimeMessage): { traceId: string; created: boolean } {
    const traceId = this.idGen();
    this.payloads.set(message.message_fingerprint_hash, {
      redacted_text: message.redacted_text,
      conversation_fingerprint_hash: message.conversation_fingerprint_hash,
      unsafe: !!message.unsafe,
      locked: !!message.locked
    });
    const safe = !message.unsafe && !message.locked;
    const { task, created } = this.queue.enqueue({
      message_fingerprint_hash: message.message_fingerprint_hash,
      provider: "google",
      source_lang: message.source_lang ?? "auto",
      target_lang: message.target_lang,
      trace_id: traceId,
      safe_payload_confirmed: safe
    });
    return { traceId: task.trace_id, created };
  }

  private processor: AttemptAwareProcessor = async (task, ctx) => {
    const payload = this.payloads.get(task.message_fingerprint_hash);
    if (!payload) return { ok: false, errorCode: "CACHE_ERROR" };
    if (payload.unsafe || payload.locked) return { ok: false, unsafe: true };
    try {
      const res = await this.translate({
        redacted_text: payload.redacted_text,
        target_lang: task.target_lang,
        source_lang: task.source_lang === "auto" ? undefined : task.source_lang,
        // The queue drives retry/fallback; each backend call is a single attempt.
        fallback_provider: ctx.useFallback ? this.fallbackProvider : "none",
        retry_count_limit: 0,
        trace_id: task.trace_id,
        platform: "whatsapp",
        account_env_id: this.accountEnvId,
        conversation_fingerprint_hash: payload.conversation_fingerprint_hash,
        message_fingerprint_hash: task.message_fingerprint_hash
      });
      this.results.set(task.message_fingerprint_hash, {
        message_fingerprint_hash: task.message_fingerprint_hash,
        trace_id: task.trace_id,
        ok: true,
        status: "succeeded",
        created: true,
        translated_text: res.translated_text,
        fallback_used: !!res.fallback_used || ctx.useFallback,
        cache_hit: !!res.cache_hit,
        retry_count: task.retry_count
      });
      return { ok: true, fallbackUsed: !!res.fallback_used || ctx.useFallback, cacheHit: !!res.cache_hit };
    } catch (error) {
      const reason = error instanceof ApiError ? (error.reasonCode ?? error.code) : "";
      const code = classifyTranslationErrorCode(reason);
      if (code === "UNSAFE_PAYLOAD_REJECTED") return { ok: false, unsafe: true };
      return { ok: false, errorCode: code };
    }
  };

  private buildResult(hash: string, traceId: string, created: boolean): RuntimeApplyResult {
    const task = this.queue.getTask(hash);
    const status = task?.status ?? "failed";
    const success = this.results.get(hash);
    if ((status === "succeeded" || status === "fallback_succeeded") && success) {
      return {
        ...success,
        status,
        created,
        retry_count: task?.retry_count ?? 0,
        fallback_used: task?.fallback_used ?? success.fallback_used,
        cache_hit: task?.cache_hit ?? success.cache_hit
      };
    }
    const code: TranslationErrorCode =
      status === "unsafe_rejected" ? "UNSAFE_PAYLOAD_REJECTED" : task?.last_error_code ?? "UNKNOWN_ERROR";
    return {
      message_fingerprint_hash: hash,
      trace_id: traceId,
      ok: false,
      status,
      created,
      fallback_used: task?.fallback_used ?? false,
      cache_hit: false,
      retry_count: task?.retry_count ?? 0,
      error_code: code,
      error_safe_message: safeErrorMessage(code)
    };
  }

  // Retry a single message translation (re-read + redaction happen upstream).
  async retryMessageTranslation(message: RuntimeMessage): Promise<RuntimeApplyResult> {
    const { traceId, created } = this.register(message);
    await this.queue.run(this.processor);
    return this.buildResult(message.message_fingerprint_hash, traceId, created);
  }

  // Batch-retry the currently visible messages. Concurrency is capped by the
  // queue (max 3) to avoid a request storm.
  async retryVisibleMessages(messages: RuntimeMessage[]): Promise<BatchResult> {
    const registered = messages.map((m) => ({ hash: m.message_fingerprint_hash, ...this.register(m) }));
    await this.queue.run(this.processor);
    return this.collect(registered);
  }

  // Re-translate the visible conversation after a language change. The caller
  // restores existing translation blocks first (onRestore); enqueue is idempotent
  // because there is one task per fingerprint, so no duplicate blocks appear.
  async retranslateConversationVisible(
    messages: RuntimeMessage[],
    opts: { onRestore?: () => void | Promise<void> } = {}
  ): Promise<BatchResult> {
    if (opts.onRestore) await opts.onRestore();
    return this.retryVisibleMessages(messages);
  }

  private collect(registered: { hash: string; traceId: string; created: boolean }[]): BatchResult {
    const results = registered.map((r) => this.buildResult(r.hash, r.traceId, r.created));
    const stats = {
      requested: results.length,
      translated: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok && r.status !== "unsafe_rejected" && r.status !== "cancelled").length,
      unsafe_rejected: results.filter((r) => r.status === "unsafe_rejected").length,
      fallback_used: results.filter((r) => r.fallback_used).length,
      cache_hit: results.filter((r) => r.cache_hit).length,
      skipped: results.filter((r) => r.status === "cancelled").length
    };
    return { results, stats };
  }
}

type AttemptAwareProcessor = (task: Readonly<TranslationTask>, ctx: AttemptContext) => Promise<AttemptOutcome>;
