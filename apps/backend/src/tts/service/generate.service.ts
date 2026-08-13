import type { PrismaClient } from "@prisma/client";
import { parseBuffer } from "music-metadata";
import { hashForLookup } from "../../common/utils/encryption.js";
import { createTtsProvider, TTSError } from "../provider/index.js";
import { resolveDecryptedApiKey } from "./api-key.service.js";
import { assertTemplateUsable } from "./template.service.js";
import { TTS_MAX_TEXT_LENGTH, ttsSpeakerBoostForTemplate } from "../utils/constants.js";
import { saveAudioBuffer } from "../utils/storage.js";
import { issuePreviewTicket, publicPreviewAudioUrl } from "../utils/preview-ticket.js";

const rateBucket = new Map<string, number[]>();

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const windowMs = 60_000;
  const list = (rateBucket.get(userId) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= 20) return false;
  list.push(now);
  rateBucket.set(userId, list);
  return true;
}

export async function generateTtsAudio(
  prisma: PrismaClient,
  opts: {
    tenantId: string;
    userId: string;
    role: string;
    templateId: string;
    language: "zh" | "en";
    text: string;
    chatId?: string;
    autoSend?: boolean;
    baseUrl: string;
    testMode?: boolean;
  }
) {
  const text = opts.text.trim();
  if (!text) throw new TTSError("文本不能为空", "empty_text", 400);
  if (text.length > TTS_MAX_TEXT_LENGTH) {
    throw new TTSError(`文本长度不能超过 ${TTS_MAX_TEXT_LENGTH} 字符`, "text_too_long", 400);
  }
  if (!checkRateLimit(opts.userId)) {
    throw new TTSError("请求过于频繁，请稍后再试", "rate_limited", 429);
  }

  const access = await assertTemplateUsable(prisma, opts.tenantId, opts.userId, opts.role, opts.templateId, {
    // 仅管理端 testMode：Admin 可试听任意模板；桌面端 generate 不带 testMode，仍受启用/绑定约束。
    adminPreview: opts.testMode === true && opts.role === "Admin"
  });
  if (!access.ok) throw new TTSError("无权使用该模板", access.code, 403);
  const template = access.template;

  if (template.language !== opts.language) {
    throw new TTSError("语言与模板不匹配", "language_mismatch", 400);
  }

  const apiKey = await resolveDecryptedApiKey(prisma, opts.tenantId, template.apiKeyId);
  if (!apiKey) throw new TTSError("API Key 不可用", "api_key_unavailable", 403);

  const textHash = hashForLookup(text);
  const charCount = text.length;
  const apiKeyId = template.apiKeyId;
  let status = "success";
  let errorMessage: string | null = null;
  let audioUrl: string | null = null;
  let duration: number | null = null;
  let fileSize: number | null = null;
  let messageId: string | null = null;

  try {
    const provider = createTtsProvider(template.provider, apiKey);
    const result = await provider.synthesize(text, {
      modelId: template.modelId,
      voiceId: template.voiceId,
      language: opts.language,
      stability: template.stability,
      similarityBoost: template.similarityBoost,
      style: template.style,
      speed: template.speed,
      useSpeakerBoost: ttsSpeakerBoostForTemplate(template.isVoiceClone, template.language),
      outputFormat: template.outputFormat
    });
    const saved = saveAudioBuffer(result.buffer, result.fileExtension, opts.testMode ? "test" : "generated");
    fileSize = saved.size;
    // 经网关 /api 提供短时票；避免 /media 被 openresty SPA 占用导致试听/下载失败。
    const ticket = issuePreviewTicket(saved.absPath, result.mimeType || "audio/mpeg");
    audioUrl = publicPreviewAudioUrl(ticket, opts.baseUrl);
    try {
      const meta = await parseBuffer(result.buffer, { mimeType: result.mimeType });
      duration = meta.format.duration ?? null;
    } catch {
      duration = null;
    }

    // WhatsApp 发送由桌面端 Electron 完成；后端仅返回音频 URL。
    if (opts.autoSend) {
      status = "pending_desktop_send";
      messageId = null;
    }
  } catch (err) {
    status = "failed";
    if (err instanceof TTSError) {
      errorMessage = err.code;
      await prisma.ttsGenerateLog.create({
        data: {
          tenantId: opts.tenantId,
          templateId: template.id,
          apiKeyId,
          accountId: opts.userId,
          chatId: opts.chatId ?? null,
          textHash,
          charCount: 0,
          language: opts.language,
          provider: template.provider,
          voiceId: template.voiceId,
          modelId: template.modelId,
          status,
          errorMessage
        }
      });
      throw err;
    }
    errorMessage = "generate_failed";
    await prisma.ttsGenerateLog.create({
      data: {
        tenantId: opts.tenantId,
        templateId: template.id,
        apiKeyId,
        accountId: opts.userId,
        chatId: opts.chatId ?? null,
        textHash,
        charCount: 0,
        language: opts.language,
        provider: template.provider,
        voiceId: template.voiceId,
        modelId: template.modelId,
        status,
        errorMessage
      }
    });
    throw new TTSError("语音生成失败", "generate_failed", 502);
  }

  await prisma.ttsGenerateLog.create({
    data: {
      tenantId: opts.tenantId,
      templateId: template.id,
      apiKeyId,
      accountId: opts.userId,
      chatId: opts.chatId ?? null,
      textHash,
      charCount,
      language: opts.language,
      provider: template.provider,
      voiceId: template.voiceId,
      modelId: template.modelId,
      audioUrl,
      duration,
      fileSize,
      status
    }
  });

  return {
    success: true,
    audioUrl,
    duration,
    size: fileSize,
    messageId,
    autoSend: opts.autoSend === true,
    pendingDesktopSend: opts.autoSend === true,
    no_chat_text_logged: true
  };
}
