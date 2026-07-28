import { readFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { getPrisma } from "../../db.js";
import { buildObjectKey, getObjectStream, publicUrl, uploadObject } from "../../media/minio.js";
import { getEffectiveGoogleTranslateApiKey } from "../../settings/integrations.js";
import { getOutboundProxyDispatcher } from "../../http/proxy.js";
import { SPEECH_RECOGNITION_CONCURRENCY, RETRY_CONFIG } from "../constants.js";
import { OrderedSegmentBuffer } from "../ordered-buffer.js";
import { calculateProgress } from "../progress.js";
import { GoogleSpeechProvider } from "../providers/google-speech.provider.js";
import { GoogleTranslationProvider } from "../providers/google-translation.provider.js";
import { FixedDurationSegmentStrategy } from "../strategies/fixed-duration-segment.strategy.js";
import { speechTaskStateMachine } from "../state-machine.js";
import { removeTextOverlap } from "../text-overlap.js";
import type { AudioSegmentDraft, SegmentResult, SpeechTaskStatus } from "../types.js";
import {
  cleanupWorkDir,
  createSpeechWorkDir,
  normalizeToWav16kMono,
  probeAudioFile,
  validateAudioMetadata
} from "../services/audio-processing.service.js";
import { publishSpeechEvent } from "../services/speech-event.service.js";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function joinText(prev: string, next: string): string {
  if (!next) return prev;
  if (!prev) return next;
  const needSpace = /[A-Za-z0-9]$/.test(prev) && /^[A-Za-z0-9]/.test(next);
  return prev + (needSpace ? " " : "") + next;
}

async function retryWithBackoff<T>(fn: () => Promise<T>): Promise<T> {
  let last: unknown;
  for (let i = 0; i < RETRY_CONFIG.maxAttempts; i += 1) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      const msg = String(err);
      const retryable = /timeout|429|5\d\d|network|ECONN|rate.?limit|PROVIDER_TIMEOUT|PROVIDER_RATE|PROVIDER_NETWORK/i.test(msg);
      if (!retryable || i === RETRY_CONFIG.maxAttempts - 1) throw err;
      await sleep(RETRY_CONFIG.delaysMs[i] ?? 8000);
    }
  }
  throw last;
}

async function downloadObjectToFile(objectKey: string, destPath: string): Promise<void> {
  const stream = await getObjectStream(objectKey);
  await pipeline(stream, createWriteStream(destPath));
}

async function transition(taskId: string, next: SpeechTaskStatus): Promise<void> {
  const prisma = getPrisma();
  const task = await prisma.speechTask.findUnique({ where: { taskId } });
  if (!task) throw new Error("task_not_found");
  speechTaskStateMachine.assertTransition(task.status as SpeechTaskStatus, next);
  await prisma.speechTask.update({
    where: { taskId },
    data: {
      status: next,
      ...(task.startedAt ? {} : { startedAt: new Date() })
    }
  });
}

async function bumpProgress(
  taskId: string,
  stage: "upload" | "normalize" | "segment" | "recognize" | "translate" | "finalize",
  extra?: Record<string, unknown>
): Promise<void> {
  const prisma = getPrisma();
  const task = await prisma.speechTask.findUniqueOrThrow({ where: { taskId } });
  const progress = calculateProgress({
    stage,
    recognizedSegments: task.recognizedSegmentCount,
    translatedSegments: task.translatedSegmentCount,
    totalSegments: task.segmentCount,
    previous: task.progress
  });
  // 同进度也允许带 stage/片段序号推送，避免前端长时间无反馈
  if (progress !== task.progress) {
    await prisma.speechTask.update({ where: { taskId }, data: { progress } });
  }
  await publishSpeechEvent(taskId, "task.progress", {
    progress: Math.max(progress, task.progress),
    completedSegments: task.completedSegmentCount,
    totalSegments: task.segmentCount,
    stage,
    ...extra
  });
}

async function processWithConcurrency<T>(items: T[], concurrency: number, workerFn: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.max(1, concurrency) }, async () => {
      while (queue.length) {
        const item = queue.shift();
        if (!item) return;
        await workerFn(item);
      }
    })
  );
}

async function isCancelled(taskId: string): Promise<boolean> {
  const task = await getPrisma().speechTask.findUnique({
    where: { taskId },
    select: { cancelRequested: true, status: true }
  });
  return Boolean(task?.cancelRequested) || task?.status === "cancelled";
}

async function failTask(taskId: string, errorCode: string, message: string): Promise<void> {
  const prisma = getPrisma();
  await prisma.speechTask.update({
    where: { taskId },
    data: { status: "failed", errorCode, errorMessage: message, completedAt: new Date() }
  });
  await publishSpeechEvent(taskId, "task.failed", { status: "failed", errorCode, message });
}

async function cancelTaskFinalize(taskId: string): Promise<void> {
  await getPrisma().speechTask.update({
    where: { taskId },
    data: { status: "cancelled", completedAt: new Date() }
  });
  await publishSpeechEvent(taskId, "task.cancelled", { status: "cancelled" });
}

/** 按序发布识别+翻译结果（有限并发识别后的排序出口）。 */
async function persistAndPublishSegment(
  taskId: string,
  item: SegmentResult,
  speechSourceLang: string,
  speechTargetLang: string,
  translationProvider: GoogleTranslationProvider
): Promise<void> {
  const prisma = getPrisma();
  const task = await prisma.speechTask.findUniqueOrThrow({ where: { taskId } });
  const merged = removeTextOverlap(task.recognizedText || "", item.rawSourceText);
  const append = merged.appendText || (!task.recognizedText ? item.rawSourceText : "");
  const nextSource = joinText(task.recognizedText || "", append);

  await prisma.speechSegment.update({
    where: { segmentId: item.segment.id },
    data: {
      sourceText: append || item.rawSourceText,
      status: append || item.rawSourceText ? "translating" : "completed"
    }
  });
  await prisma.speechTask.update({
    where: { taskId },
    data: {
      recognizedText: nextSource,
      recognizedSegmentCount: { increment: 1 }
    }
  });

  if (append || item.rawSourceText) {
    await publishSpeechEvent(taskId, "transcript.segment", {
      segmentIndex: item.segment.index,
      startMs: item.segment.startMs,
      endMs: item.segment.endMs,
      text: append || item.rawSourceText,
      isFinal: true
    });
  }
  await bumpProgress(taskId, "recognize");

  const textForTranslate = append || item.rawSourceText;
  if (!textForTranslate.trim()) {
    await prisma.speechSegment.update({
      where: { segmentId: item.segment.id },
      data: { status: "completed" }
    });
    await prisma.speechTask.update({
      where: { taskId },
      data: { completedSegmentCount: { increment: 1 } }
    });
    return;
  }

  try {
    const translation = await retryWithBackoff(() =>
      translationProvider.translate(textForTranslate, {
        sourceLanguage: speechSourceLang,
        targetLanguage: speechTargetLang
      })
    );
    const latest = await prisma.speechTask.findUniqueOrThrow({ where: { taskId } });
    const nextTranslated = joinText(latest.translatedText || "", translation.text);
    await prisma.speechSegment.update({
      where: { segmentId: item.segment.id },
      data: { translatedText: translation.text, status: "completed" }
    });
    await prisma.speechTask.update({
      where: { taskId },
      data: {
        translatedText: nextTranslated,
        translatedSegmentCount: { increment: 1 },
        completedSegmentCount: { increment: 1 }
      }
    });
    await publishSpeechEvent(taskId, "translation.segment", {
      segmentIndex: item.segment.index,
      sourceText: textForTranslate,
      translatedText: translation.text,
      sourceLanguage: speechSourceLang,
      targetLanguage: speechTargetLang,
      isFinal: true
    });
    await bumpProgress(taskId, "translate");
  } catch (err) {
    await prisma.speechSegment.update({
      where: { segmentId: item.segment.id },
      data: {
        status: "failed",
        errorCode: "TRANSLATION_FAILED",
        errorMessage: String(err).slice(0, 200)
      }
    });
    await publishSpeechEvent(taskId, "segment.failed", {
      segmentIndex: item.segment.index,
      stage: "translation",
      retryable: true,
      errorCode: "TRANSLATION_FAILED",
      message: "翻译服务暂时不可用"
    });
  }
}

export async function processSpeechTask(taskId: string, mode: "full" | "retry_failed" = "full"): Promise<void> {
  const prisma = getPrisma();
  const task = await prisma.speechTask.findUnique({ where: { taskId } });
  if (!task) return;
  if (task.status === "completed" || task.status === "cancelled") return;

  let workDir: string | null = null;
  try {
    const apiKey = await getEffectiveGoogleTranslateApiKey(prisma, task.tenantId);
    if (!apiKey) {
      await failTask(taskId, "PROVIDER_NOT_CONFIGURED", "未配置 Google API Key");
      return;
    }
    const dispatcher = getOutboundProxyDispatcher();
    const speechProvider = new GoogleSpeechProvider(apiKey, dispatcher);
    const translationProvider = new GoogleTranslationProvider(apiKey, dispatcher);
    const strategy = new FixedDurationSegmentStrategy();

    workDir = await createSpeechWorkDir(taskId);
    const originalPath = join(workDir, "original.bin");
    await downloadObjectToFile(task.originalObjectKey, originalPath);
    await bumpProgress(taskId, "upload");

    await transition(taskId, "normalizing");
    await publishSpeechEvent(taskId, "task.processing", { status: "processing" });

    const probe = await probeAudioFile(originalPath, Number(task.fileSize));
    validateAudioMetadata(probe);
    await prisma.speechTask.update({ where: { taskId }, data: { durationMs: BigInt(probe.durationMs) } });
    await bumpProgress(taskId, "normalize");

    const normalized = await normalizeToWav16kMono(originalPath, workDir);
    const normKey = buildObjectKey(task.tenantId, "speech", `${taskId}-normalized.wav`);
    await uploadObject(normKey, await readFile(normalized.path), "audio/wav");
    await prisma.speechTask.update({
      where: { taskId },
      data: { normalizedObjectKey: normKey, normalizedFileUrl: publicUrl(normKey) }
    });

    if (await isCancelled(taskId)) {
      await cancelTaskFinalize(taskId);
      return;
    }

    await transition(taskId, "segmenting");
    let segments: AudioSegmentDraft[];

    if (mode === "retry_failed") {
      const failed = await prisma.speechSegment.findMany({
        where: { taskId, status: "failed" },
        orderBy: { segmentIndex: "asc" }
      });
      const rebuilt = await strategy.createSegments(normalized.path, probe.durationMs, taskId);
      segments = failed
        .map((s) => {
          const match = rebuilt.find((r) => r.index === s.segmentIndex);
          if (!match) return null;
          return { ...match, id: s.segmentId, retryCount: s.retryCount };
        })
        .filter((s): s is AudioSegmentDraft => Boolean(s));
      for (const s of segments) {
        await prisma.speechSegment.update({
          where: { segmentId: s.id },
          data: { status: "pending", errorCode: null, errorMessage: null, localPath: s.filePath }
        });
      }
    } else {
      segments = await strategy.createSegments(normalized.path, probe.durationMs, taskId);
      await prisma.speechSegment.createMany({
        data: segments.map((s) => ({
          segmentId: s.id,
          taskId,
          segmentIndex: s.index,
          startMs: BigInt(s.startMs),
          endMs: BigInt(s.endMs),
          durationMs: BigInt(s.durationMs),
          localPath: s.filePath,
          status: "pending"
        }))
      });
      await prisma.speechTask.update({ where: { taskId }, data: { segmentCount: segments.length } });
      await publishSpeechEvent(taskId, "audio.metadata", {
        durationMs: probe.durationMs,
        segmentCount: segments.length
      });
    }

    await bumpProgress(taskId, "segment");
    await transition(taskId, "processing");
    // 进入识别阶段立刻推到 ≥20%，避免前端长时间停在切片完成的 18%
    await bumpProgress(taskId, "recognize", { recognizingIndex: 0, message: "开始识别" });

    const orderedBuffer = new OrderedSegmentBuffer();
    let startedCount = 0;

    const processOne = async (segment: AudioSegmentDraft): Promise<void> => {
      if (await isCancelled(taskId)) return;
      startedCount += 1;
      const started = startedCount;
      try {
        await prisma.speechSegment.update({
          where: { segmentId: segment.id },
          data: { status: "recognizing", retryCount: { increment: 1 } }
        });
        await bumpProgress(taskId, "recognize", {
          recognizingIndex: segment.index,
          startedSegments: started,
          message: `正在识别第 ${segment.index + 1} 段`
        });
        console.info("[speech] segment_recognize_start", {
          taskId,
          index: segment.index,
          durationMs: segment.durationMs,
          path: segment.filePath
        });
        const recognition = await retryWithBackoff(() =>
          speechProvider.recognize(segment, {
            languageCode: task.sourceLanguage === "auto" ? "zh-CN" : task.sourceLanguage,
            punctuation: true
          })
        );
        console.info("[speech] segment_recognize_ok", {
          taskId,
          index: segment.index,
          textLen: recognition.text.length
        });
        await prisma.speechSegment.update({
          where: { segmentId: segment.id },
          data: { status: "recognized", rawSourceText: recognition.text }
        });
        const publishable = orderedBuffer.add({
          segment,
          rawSourceText: recognition.text,
          sourceText: recognition.text
        });
        for (const item of publishable) {
          if (await isCancelled(taskId)) return;
          await persistAndPublishSegment(
            taskId,
            item,
            task.sourceLanguage === "auto" ? "zh-CN" : task.sourceLanguage,
            task.targetLanguage,
            translationProvider
          );
        }
      } catch (err) {
        console.error("[speech] segment_recognize_failed", {
          taskId,
          index: segment.index,
          error: String(err).slice(0, 300)
        });
        const code = /UNSUPPORTED|AUDIO/i.test(String(err)) ? "UNSUPPORTED_AUDIO" : "SPEECH_PROVIDER_ERROR";
        await prisma.speechSegment.update({
          where: { segmentId: segment.id },
          data: { status: "failed", errorCode: code, errorMessage: String(err).slice(0, 200) }
        });
        const publishable = orderedBuffer.add({ segment, rawSourceText: "", sourceText: "" });
        for (const item of publishable) {
          if (!item.rawSourceText) {
            await publishSpeechEvent(taskId, "segment.failed", {
              segmentIndex: item.segment.index,
              stage: "recognition",
              retryable: code !== "UNSUPPORTED_AUDIO",
              errorCode: code,
              message: "语音识别失败"
            });
            continue;
          }
          await persistAndPublishSegment(
            taskId,
            item,
            task.sourceLanguage === "auto" ? "zh-CN" : task.sourceLanguage,
            task.targetLanguage,
            translationProvider
          );
        }
      }
    };

    // 先跑第 0 段，尽快出第一段原文；其余有限并发
    const [first, ...rest] = segments;
    if (first) await processOne(first);
    if (rest.length) await processWithConcurrency(rest, SPEECH_RECOGNITION_CONCURRENCY, processOne);

    if (await isCancelled(taskId)) {
      await cancelTaskFinalize(taskId);
      return;
    }

    const finalTask = await prisma.speechTask.findUniqueOrThrow({ where: { taskId } });
    const failedCount = await prisma.speechSegment.count({ where: { taskId, status: "failed" } });
    const okCount = await prisma.speechSegment.count({ where: { taskId, status: "completed" } });
    const finalStatus: SpeechTaskStatus =
      failedCount > 0 && okCount === 0 ? "failed" : failedCount > 0 ? "partially_completed" : "completed";

    speechTaskStateMachine.assertTransition(finalTask.status as SpeechTaskStatus, finalStatus);
    await prisma.speechTask.update({
      where: { taskId },
      data: {
        status: finalStatus,
        progress: 100,
        completedAt: new Date(),
        errorCode: finalStatus === "failed" ? "TASK_PROCESSING_FAILED" : null,
        errorMessage:
          finalStatus === "failed" ? "音频无法识别" : finalStatus === "partially_completed" ? "部分片段失败" : null
      }
    });
    await bumpProgress(taskId, "finalize");

    if (finalStatus === "failed") {
      await publishSpeechEvent(taskId, "task.failed", {
        status: "failed",
        errorCode: "TASK_PROCESSING_FAILED",
        message: "部分音频无法处理"
      });
    } else {
      const refreshed = await prisma.speechTask.findUniqueOrThrow({ where: { taskId } });
      await publishSpeechEvent(taskId, "task.completed", {
        status: finalStatus,
        recognizedText: refreshed.recognizedText || "",
        translatedText: refreshed.translatedText || "",
        durationMs: Number(refreshed.durationMs),
        processingTimeMs: refreshed.startedAt ? Date.now() - refreshed.startedAt.getTime() : 0
      });
    }
  } catch (err) {
    console.error("[speech] process_failed", { taskId, error: String(err) });
    await failTask(taskId, "TASK_PROCESSING_FAILED", "任务处理失败");
  } finally {
    await cleanupWorkDir(workDir);
  }
}
