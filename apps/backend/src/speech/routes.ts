import { randomUUID } from "node:crypto";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import fastifyMultipart from "@fastify/multipart";
import { requireAuth } from "../auth/middleware.js";
import { getPrisma } from "../db.js";
import { buildObjectKey, publicUrl, uploadObject } from "../media/minio.js";
import { ALLOWED_AUDIO_MIMES, SPEECH_UPLOAD_LIMITS } from "./constants.js";
import { publishSpeechEvent, speechEventHub } from "./services/speech-event.service.js";
import { enqueueSpeechJob, setSpeechJobProcessor, startSpeechWorker } from "./workers/queue.js";
import { processSpeechTask } from "./workers/speech-task.worker.js";
import type { SpeechEventType } from "./types.js";

function newTaskId(): string {
  const d = new Date();
  const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
  return `stt_${stamp}_${randomUUID().slice(0, 8)}`;
}

function writeSse(reply: FastifyReply, event: string, data: unknown, id?: number | string): void {
  if (id != null) reply.raw.write(`id: ${id}\n`);
  reply.raw.write(`event: ${event}\n`);
  reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
}

export const speechRoutes: FastifyPluginAsync = async (app) => {
  // 注册处理器（BullMQ 或本地队列）
  setSpeechJobProcessor(async (job) => {
    await processSpeechTask(job.taskId, job.mode === "retry_failed" ? "retry_failed" : "full");
  });
  startSpeechWorker();

  await app.register(async (scope) => {
    await scope.register(fastifyMultipart, {
      limits: { fileSize: SPEECH_UPLOAD_LIMITS.maxFileSizeBytes, files: 1 }
    });

    /** 上传完整语音并创建异步任务（立即返回）。 */
    scope.post("/speech/tasks", { preHandler: requireAuth }, async (req, reply) => {
      const u = req.user!;
      const prisma = getPrisma();

      const active = await prisma.speechTask.count({
        where: {
          userId: u.sub,
          status: { in: ["queued", "uploading", "normalizing", "segmenting", "processing"] }
        }
      });
      if (active >= SPEECH_UPLOAD_LIMITS.maxActiveTasksPerUser) {
        return reply.status(429).send({ ok: false, error: "too_many_active_tasks", reqId: req.id });
      }

      const parts = req.parts();
      let fileBuf: Buffer | null = null;
      let mime = "application/octet-stream";
      let filename = "audio.bin";
      const fields: Record<string, string> = {};

      for await (const part of parts) {
        if (part.type === "file") {
          mime = part.mimetype || mime;
          filename = part.filename || filename;
          fileBuf = await part.toBuffer();
        } else {
          fields[part.fieldname] = String(part.value ?? "");
        }
      }

      if (!fileBuf || fileBuf.length < 64) {
        return reply.status(400).send({ ok: false, error: "file_required", reqId: req.id });
      }
      if (fileBuf.length > SPEECH_UPLOAD_LIMITS.maxFileSizeBytes) {
        return reply.status(413).send({ ok: false, error: "file_too_large", reqId: req.id });
      }
      if (!ALLOWED_AUDIO_MIMES.has(mime.toLowerCase())) {
        // 仍允许 octet-stream，由后续 probe/normalize 判定
        if (!mime.toLowerCase().includes("audio") && mime !== "application/octet-stream") {
          return reply.status(400).send({ ok: false, error: "unsupported_media_type", reqId: req.id });
        }
      }

      const messageId = (fields.messageId || fields.message_id || "").trim();
      const conversationId = (fields.conversationId || fields.conversation_id || "").trim();
      const sourceLanguage = (fields.sourceLanguage || fields.source_lang || "auto").trim() || "auto";
      const targetLanguage = (fields.targetLanguage || fields.target_lang || "zh-CN").trim();
      const accountEnvId = (fields.accountEnvId || fields.account_env_id || "").trim() || null;
      if (!messageId || !conversationId) {
        return reply.status(400).send({ ok: false, error: "messageId_and_conversationId_required", reqId: req.id });
      }

      const taskId = newTaskId();
      const objectKey = buildObjectKey(u.tenant_id, "speech", filename);
      await uploadObject(objectKey, fileBuf, mime);

      await prisma.speechTask.create({
        data: {
          taskId,
          tenantId: u.tenant_id,
          userId: u.sub,
          messageId,
          conversationId,
          accountEnvId,
          sourceLanguage,
          targetLanguage,
          originalFileUrl: publicUrl(objectKey),
          originalObjectKey: objectKey,
          fileSize: BigInt(fileBuf.length),
          status: "queued",
          progress: 0
        }
      });

      await publishSpeechEvent(taskId, "task.created", { status: "queued" });
      await enqueueSpeechJob({ taskId, mode: "full" });

      return reply.send({
        ok: true,
        data: {
          taskId,
          messageId,
          status: "queued",
          durationMs: 0,
          streamUrl: `/speech/tasks/${taskId}/events`
        },
        reqId: req.id
      });
    });
  });

  /** 任务快照：刷新 / 断线恢复 / 历史消息。 */
  app.get("/speech/tasks/:taskId", { preHandler: requireAuth }, async (req, reply) => {
    const u = req.user!;
    const taskId = (req.params as { taskId: string }).taskId;
    const prisma = getPrisma();
    const task = await prisma.speechTask.findUnique({
      where: { taskId },
      include: { segments: { orderBy: { segmentIndex: "asc" } } }
    });
    if (!task || task.userId !== u.sub) {
      return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    }
    return reply.send({
      ok: true,
      data: {
        taskId: task.taskId,
        messageId: task.messageId,
        status: task.status,
        progress: task.progress,
        sourceLanguage: task.sourceLanguage,
        targetLanguage: task.targetLanguage,
        recognizedText: task.recognizedText || "",
        translatedText: task.translatedText || "",
        durationMs: Number(task.durationMs),
        segmentCount: task.segmentCount,
        errorCode: task.errorCode,
        errorMessage: task.errorMessage,
        segments: task.segments.map((s) => ({
          index: s.segmentIndex,
          startMs: Number(s.startMs),
          endMs: Number(s.endMs),
          sourceText: s.sourceText || "",
          translatedText: s.translatedText || "",
          status: s.status
        }))
      },
      reqId: req.id
    });
  });

  /** SSE 订阅（fetch + ReadableStream；Authorization Bearer）。 */
  app.get("/speech/tasks/:taskId/events", { preHandler: requireAuth }, async (req, reply) => {
    const u = req.user!;
    const taskId = (req.params as { taskId: string }).taskId;
    const prisma = getPrisma();
    const task = await prisma.speechTask.findUnique({ where: { taskId } });
    if (!task || task.userId !== u.sub) {
      return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    }

    const lastEventIdHeader = String(req.headers["last-event-id"] || "");
    const afterSequence = Number(lastEventIdHeader || 0) || 0;

    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "Access-Control-Allow-Origin": "*"
    });

    const replay = await speechEventHub.listAfter(taskId, afterSequence);
    for (const ev of replay) {
      const seq = Number((ev.payload as { sequence?: number }).sequence || 0);
      writeSse(reply, ev.eventType, ev.payload, seq);
    }

    const heartbeat = setInterval(() => {
      try {
        writeSse(reply, "heartbeat", { timestamp: Date.now() });
      } catch {
        /* closed */
      }
    }, 15_000);

    const unsubscribe = speechEventHub.subscribe(taskId, (eventType, payload) => {
      try {
        const seq = Number((payload as { sequence?: number }).sequence || 0);
        writeSse(reply, eventType as SpeechEventType, payload, seq);
        if (eventType === "task.completed" || eventType === "task.failed" || eventType === "task.cancelled") {
          clearInterval(heartbeat);
          unsubscribe();
          reply.raw.end();
        }
      } catch {
        clearInterval(heartbeat);
        unsubscribe();
      }
    });

    // 若任务已结束且没有更多事件，补发快照式完成事件后关闭
    if (["completed", "partially_completed", "failed", "cancelled"].includes(task.status) && replay.length === 0) {
      writeSse(reply, task.status === "failed" ? "task.failed" : task.status === "cancelled" ? "task.cancelled" : "task.completed", {
        eventId: `evt_snapshot`,
        taskId,
        sequence: afterSequence + 1,
        timestamp: Date.now(),
        status: task.status,
        recognizedText: task.recognizedText || "",
        translatedText: task.translatedText || ""
      }, afterSequence + 1);
      clearInterval(heartbeat);
      unsubscribe();
      reply.raw.end();
    }

    req.raw.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  app.post("/speech/tasks/:taskId/cancel", { preHandler: requireAuth }, async (req, reply) => {
    const u = req.user!;
    const taskId = (req.params as { taskId: string }).taskId;
    const prisma = getPrisma();
    const task = await prisma.speechTask.findUnique({ where: { taskId } });
    if (!task || task.userId !== u.sub) {
      return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    }
    if (["completed", "failed", "cancelled"].includes(task.status)) {
      return reply.send({ ok: true, data: { taskId, status: task.status }, reqId: req.id });
    }
    await prisma.speechTask.update({
      where: { taskId },
      data: { cancelRequested: true }
    });
    return reply.send({ ok: true, data: { taskId, status: "cancelling" }, reqId: req.id });
  });

  app.post("/speech/tasks/:taskId/retry", { preHandler: requireAuth }, async (req, reply) => {
    const u = req.user!;
    const taskId = (req.params as { taskId: string }).taskId;
    const prisma = getPrisma();
    const task = await prisma.speechTask.findUnique({ where: { taskId } });
    if (!task || task.userId !== u.sub) {
      return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    }
    const failed = await prisma.speechSegment.count({ where: { taskId, status: "failed" } });
    if (failed === 0) {
      return reply.status(400).send({ ok: false, error: "no_failed_segments", reqId: req.id });
    }
    await prisma.speechTask.update({
      where: { taskId },
      data: { status: "queued", cancelRequested: false, errorCode: null, errorMessage: null, completedAt: null }
    });
    await enqueueSpeechJob({ taskId, mode: "retry_failed" });
    return reply.send({ ok: true, data: { taskId, status: "queued", retryFailedSegments: failed }, reqId: req.id });
  });
};

/** 兼容未使用的 import 告警（类型）。 */
export type _SpeechReq = FastifyRequest;
