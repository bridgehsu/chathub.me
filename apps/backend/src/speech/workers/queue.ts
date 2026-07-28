import { Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";

export type SpeechJobName = "process_task" | "retry_failed_segments";

export interface SpeechJobPayload {
  taskId: string;
  mode?: "full" | "retry_failed";
}

let queue: Queue<SpeechJobPayload> | null = null;
let worker: Worker<SpeechJobPayload> | null = null;
let redis: Redis | null = null;
const localQueue: SpeechJobPayload[] = [];
let localPumpRunning = false;
let processor: ((job: SpeechJobPayload) => Promise<void>) | null = null;

function redisUrl(): string | null {
  const url = (process.env.REDIS_URL || "").trim();
  return url || null;
}

export function setSpeechJobProcessor(fn: (job: SpeechJobPayload) => Promise<void>): void {
  processor = fn;
}

async function pumpLocal(): Promise<void> {
  if (localPumpRunning) return;
  localPumpRunning = true;
  try {
    while (localQueue.length > 0) {
      const job = localQueue.shift();
      if (!job || !processor) continue;
      try {
        await processor(job);
      } catch (err) {
        console.error("[speech] local_job_failed", { taskId: job.taskId, error: String(err) });
      }
    }
  } finally {
    localPumpRunning = false;
  }
}

/** 投递任务：有 Redis 用 BullMQ，否则进程内异步队列。 */
export async function enqueueSpeechJob(payload: SpeechJobPayload): Promise<void> {
  const url = redisUrl();
  if (url) {
    if (!queue) {
      redis = new Redis(url, { maxRetriesPerRequest: null });
      queue = new Queue<SpeechJobPayload>("speech-tasks", { connection: redis });
    }
    await queue.add(payload.mode === "retry_failed" ? "retry_failed_segments" : "process_task", payload, {
      attempts: 1,
      removeOnComplete: 100,
      removeOnFail: 200
    });
    return;
  }
  localQueue.push(payload);
  void pumpLocal();
}

/** 启动 BullMQ Worker（无 Redis 时仅登记 processor，由本地泵驱动）。 */
export function startSpeechWorker(): void {
  if (!processor) return;
  const url = redisUrl();
  if (!url) return;
  if (worker) return;
  const connection = new Redis(url, { maxRetriesPerRequest: null });
  worker = new Worker<SpeechJobPayload>(
    "speech-tasks",
    async (job: Job<SpeechJobPayload>) => {
      if (!processor) return;
      await processor(job.data);
    },
    { connection, concurrency: 1 }
  );
  worker.on("failed", (job, err) => {
    console.error("[speech] bullmq_job_failed", { taskId: job?.data?.taskId, error: String(err) });
  });
}
