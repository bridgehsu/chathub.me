import type { PrismaClient } from "@prisma/client";
import { resolveDecryptedApiKey } from "./api-key.service.js";
import { canUseInstantVoiceCloning } from "./subscription.service.js";
import { TTSError } from "../provider/index.js";
import { outboundFetch } from "../../http/proxy.js";
import {
  TTS_CLONE_ALLOWED_MIME,
  TTS_CLONE_MAX_FILE_BYTES,
  TTS_CLONE_MAX_FILES,
  TTS_CLONE_MIN_FILES,
  TTS_CLONE_MIN_DURATION_SEC,
  TTS_DEFAULT_MODEL_ID,
  TTS_DEFAULT_OUTPUT_FORMAT,
  TTS_LANGUAGES,
  ttsSynthesisProfile,
  type TtsLanguage
} from "../utils/constants.js";
import { saveSampleBuffer, deleteSampleFiles } from "../utils/storage.js";

export interface VoiceCloneSampleInput {
  buffer: Buffer;
  filename: string;
  mimetype: string;
}

export interface VoiceCloneResult {
  clone_id: string;
  template_id: string;
  template_name: string;
  voice_id: string;
  voice_name: string;
  language: string;
  no_chat_text_logged: true;
}

function voiceCloneDto(row: {
  id: string;
  voiceName: string;
  elevenlabsVoiceId: string | null;
  language: string;
  status: string;
  errorMessage: string | null;
  sampleCount: number;
  templateId: string | null;
  createdAt: Date;
  template?: { templateName: string } | null;
}) {
  return {
    id: row.id,
    voice_name: row.voiceName,
    voice_id: row.elevenlabsVoiceId,
    language: row.language,
    status: row.status,
    error_message: row.errorMessage,
    sample_count: row.sampleCount,
    template_id: row.templateId,
    template_name: row.template?.templateName ?? null,
    created_at: row.createdAt.toISOString()
  };
}

export function validateCloneSamples(samples: VoiceCloneSampleInput[]): void {
  if (!samples.length) {
    throw new TTSError("请至少上传一段录音样本", "missing_samples", 400);
  }
  if (samples.length < TTS_CLONE_MIN_FILES) {
    throw new TTSError(`请至少上传 ${TTS_CLONE_MIN_FILES} 段录音样本`, "too_few_samples", 400);
  }
  if (samples.length > TTS_CLONE_MAX_FILES) {
    throw new TTSError(`最多上传 ${TTS_CLONE_MAX_FILES} 段样本`, "too_many_samples", 400);
  }
  for (const sample of samples) {
    const mime = (sample.mimetype || "").split(";")[0]?.trim().toLowerCase();
    if (!TTS_CLONE_ALLOWED_MIME.has(mime)) {
      throw new TTSError("不支持的音频格式，请使用 webm / wav / mp3", "invalid_audio_format", 400);
    }
    if (sample.buffer.length > TTS_CLONE_MAX_FILE_BYTES) {
      throw new TTSError("单段录音不能超过 10MB", "sample_too_large", 400);
    }
    if (sample.buffer.length < 1024) {
      throw new TTSError("录音文件过小，请重新录制", "sample_too_small", 400);
    }
  }
}

async function resolveDefaultCloneApiKey(prisma: PrismaClient, tenantId: string) {
  const row = await prisma.ttsApiKey.findFirst({
    where: { tenantId, enabled: true, provider: "elevenlabs" },
    orderBy: { createdAt: "asc" }
  });
  if (!row) {
    throw new TTSError("未配置可用的 ElevenLabs API Key，请联系管理员", "api_key_unavailable", 403);
  }
  return row;
}

async function resolveCloneApiKey(prisma: PrismaClient, tenantId: string, apiKeyId?: string) {
  if (apiKeyId) {
    const row = await prisma.ttsApiKey.findFirst({
      where: { id: apiKeyId, tenantId, enabled: true, provider: "elevenlabs" }
    });
    if (!row) {
      throw new TTSError("指定的 API Key 不可用", "api_key_unavailable", 403);
    }
    return row;
  }
  return resolveDefaultCloneApiKey(prisma, tenantId);
}

async function assertCloneAllowed(apiKey: string): Promise<void> {
  const allowed = await canUseInstantVoiceCloning(apiKey);
  if (allowed === false) {
    throw new TTSError(
      "当前 ElevenLabs 套餐不支持 Instant Voice Cloning，需 Starter 及以上",
      "clone_not_allowed",
      402
    );
  }
}

async function createElevenLabsInstantClone(
  apiKey: string,
  voiceName: string,
  samples: VoiceCloneSampleInput[],
  description = "HX Translator voice clone"
): Promise<string> {
  const form = new FormData();
  form.append("name", voiceName.slice(0, 100));
  form.append("description", description);
  for (const sample of samples) {
    const mime = (sample.mimetype || "audio/webm").split(";")[0]?.trim() || "audio/webm";
    const blob = new Blob([new Uint8Array(sample.buffer)], { type: mime });
    form.append("files", blob, sample.filename || "sample.webm");
  }

  const res = await outboundFetch("https://api.elevenlabs.io/v1/voices/add", {
    method: "POST",
    headers: { "xi-api-key": apiKey },
    body: form
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    const lower = body.toLowerCase();
    if (res.status === 401 || lower.includes("invalid api key")) {
      throw new TTSError("ElevenLabs API Key 无效", "invalid_api_key", 401);
    }
    if (lower.includes("paid_plan") || lower.includes("subscription") || lower.includes("instant voice cloning")) {
      throw new TTSError("当前套餐不支持声音克隆，需 ElevenLabs Starter 及以上", "clone_not_allowed", 402);
    }
    if (lower.includes("voice limit") || lower.includes("voice_limit")) {
      throw new TTSError("ElevenLabs 自定义人声槽位已满，请删除旧声音后重试", "voice_limit_reached", 402);
    }
    throw new TTSError("ElevenLabs 声音克隆失败", "clone_failed", res.status >= 400 && res.status < 600 ? res.status : 502);
  }

  const data = (await res.json()) as { voice_id?: string; voiceId?: string };
  const voiceId = data.voice_id ?? data.voiceId;
  if (!voiceId) {
    throw new TTSError("ElevenLabs 未返回 voice_id", "clone_failed", 502);
  }
  return voiceId;
}

export async function listVoiceClonesForUser(prisma: PrismaClient, tenantId: string, userId: string) {
  const rows = await prisma.ttsVoiceClone.findMany({
    where: { tenantId, accountId: userId },
    include: { template: { select: { templateName: true } } },
    orderBy: { createdAt: "desc" },
    take: 20
  });
  return rows.map(voiceCloneDto);
}

export async function createVoiceCloneFromSamples(
  prisma: PrismaClient,
  opts: {
    tenantId: string;
    userId: string;
    role: string;
    voiceName: string;
    language: "zh" | "en";
    consentConfirmed: boolean;
    durationSec?: number;
    samples: VoiceCloneSampleInput[];
    apiKeyId?: string;
    source?: "desktop" | "admin";
  }
): Promise<VoiceCloneResult> {
  if (!opts.consentConfirmed) {
    throw new TTSError("请先确认声音克隆授权", "consent_required", 400);
  }
  if (!TTS_LANGUAGES.includes(opts.language)) {
    throw new TTSError("语言不支持", "invalid_language", 400);
  }
  const voiceName = opts.voiceName.trim();
  if (!voiceName) {
    throw new TTSError("请填写声音名称", "missing_voice_name", 400);
  }

  validateCloneSamples(opts.samples);
  if (typeof opts.durationSec === "number" && opts.durationSec > 0 && opts.durationSec < TTS_CLONE_MIN_DURATION_SEC) {
    throw new TTSError(`录音时长建议至少 ${TTS_CLONE_MIN_DURATION_SEC} 秒`, "sample_too_short", 400);
  }

  const apiKeyRow = await resolveCloneApiKey(prisma, opts.tenantId, opts.apiKeyId);
  const apiKey = await resolveDecryptedApiKey(prisma, opts.tenantId, apiKeyRow.id);
  if (!apiKey) {
    throw new TTSError("API Key 不可用", "api_key_unavailable", 403);
  }

  await assertCloneAllowed(apiKey);

  const user = await prisma.user.findFirst({
    where: { id: opts.userId, tenantId: opts.tenantId },
    select: { username: true, role: true }
  });
  if (!user) {
    throw new TTSError("账号不存在", "account_not_found", 404);
  }

  const cloneSource = opts.source ?? "desktop";
  const cloneDescription =
    cloneSource === "admin" ? "HX Translator admin voice clone" : "HX Translator desktop voice clone";

  const clone = await prisma.ttsVoiceClone.create({
    data: {
      tenantId: opts.tenantId,
      accountId: opts.userId,
      apiKeyId: apiKeyRow.id,
      voiceName,
      language: opts.language,
      status: "cloning",
      sampleCount: opts.samples.length,
      consentConfirmed: true
    }
  });

  const savedPaths: string[] = [];
  try {
    for (const sample of opts.samples) {
      const saved = saveSampleBuffer(sample.buffer, clone.id, sample.filename);
      savedPaths.push(saved.absPath);
    }

    const elevenlabsVoiceId = await createElevenLabsInstantClone(
      apiKey,
      voiceName,
      opts.samples,
      cloneDescription
    );
    const templateName =
      cloneSource === "admin" ? `${voiceName} · 录制专属` : `${voiceName} · 我的声音`;
    const remarkPrefix = cloneSource === "admin" ? "admin_voice_clone" : "desktop_voice_clone";
    const synth = ttsSynthesisProfile("voice_clone", opts.language as TtsLanguage);

    const result = await prisma.$transaction(async (tx) => {
      const template = await tx.ttsTemplate.create({
        data: {
          tenantId: opts.tenantId,
          templateName,
          provider: "elevenlabs",
          apiKeyId: apiKeyRow.id,
          modelId: TTS_DEFAULT_MODEL_ID,
          voiceId: elevenlabsVoiceId,
          voiceName,
          language: opts.language,
          stability: synth.stability,
          similarityBoost: synth.similarity_boost,
          style: synth.style,
          speed: synth.speed,
          outputFormat: TTS_DEFAULT_OUTPUT_FORMAT,
          enabled: false,
          isVoiceClone: true,
          ownerAccountId: opts.userId,
          remark: `${remarkPrefix}:${clone.id}`,
          createdBy: opts.userId
        }
      });

      await tx.ttsVoiceClone.update({
        where: { id: clone.id },
        data: {
          status: "ready",
          elevenlabsVoiceId,
          templateId: template.id,
          errorMessage: null
        }
      });

      return template;
    });

    deleteSampleFiles(savedPaths);

    return {
      clone_id: clone.id,
      template_id: result.id,
      template_name: result.templateName,
      voice_id: elevenlabsVoiceId,
      voice_name: voiceName,
      language: opts.language,
      no_chat_text_logged: true
    };
  } catch (err) {
    const message = err instanceof TTSError ? err.code : "clone_failed";
    await prisma.ttsVoiceClone.update({
      where: { id: clone.id },
      data: { status: "failed", errorMessage: message }
    }).catch(() => undefined);
    deleteSampleFiles(savedPaths);
    if (err instanceof TTSError) throw err;
    throw new TTSError("声音克隆失败", "clone_failed", 502);
  }
}
