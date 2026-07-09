import { getPrisma } from "../src/db.js";
import { decryptJson } from "../src/crypto/encryption.js";
import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";

async function main() {
  const prisma = getPrisma();
  const tpl = await prisma.ttsTemplate.findFirst({
    orderBy: { createdAt: "desc" },
    include: { apiKey: true }
  });
  if (!tpl) {
    console.log("no template");
    return;
  }
  const apiKey = decryptJson<{ api_key: string }>(tpl.apiKey.encryptedApiKey).api_key;
  console.log("template:", tpl.templateName);
  console.log("voice:", tpl.voiceId, "model:", tpl.modelId, "output:", tpl.outputFormat);

  const client = new ElevenLabsClient({ apiKey });
  try {
    const sub = await client.user.subscription.get();
    console.log("subscription tier:", sub.tier, "character_count:", sub.characterCount, "limit:", sub.characterLimit);
  } catch {
    /* ignore */
  }
  try {
    const voices = await client.voices.getAll({ showLegacy: true });
    const current = voices.voices?.find((v) => v.voiceId === tpl.voiceId);
    if (current) console.log("current voice category:", current.category, "name:", current.name);
    const premade = (voices.voices ?? []).filter((v) => v.category === "premade").slice(0, 5);
    console.log("premade samples:", premade.map((v) => `${v.name} (${v.voiceId})`).join(", "));
  } catch {
    /* ignore */
  }
  const attempts: Array<{ label: string; opts: Record<string, unknown> }> = [
    {
      label: "with languageCode zh",
      opts: {
        text: "你好，测试。",
        modelId: tpl.modelId,
        outputFormat: tpl.outputFormat,
        voiceSettings: {
          stability: tpl.stability,
          similarityBoost: tpl.similarityBoost,
          style: tpl.style,
          useSpeakerBoost: true
        },
        languageCode: "zh"
      }
    },
    {
      label: "without languageCode",
      opts: {
        text: "Hello test.",
        modelId: tpl.modelId,
        outputFormat: tpl.outputFormat,
        voiceSettings: {
          stability: tpl.stability,
          similarityBoost: tpl.similarityBoost,
          style: tpl.style,
          useSpeakerBoost: true
        }
      }
    }
  ];

  for (const a of attempts) {
    try {
      const response = await client.textToSpeech.convert(tpl.voiceId, a.opts);
      const stream = await response;
      const reader = stream.getReader();
      let bytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value?.length ?? 0;
      }
      console.log(a.label, "SUCCESS bytes", bytes);
    } catch (e: unknown) {
      const err = e as { message?: string; statusCode?: number; body?: unknown };
      console.log(a.label, "FAIL");
      console.log("  message:", err.message ?? String(e));
      console.log("  statusCode:", err.statusCode);
      if (err.body) console.log("  body:", JSON.stringify(err.body).slice(0, 800));
    }
  }

  // 对比：ElevenLabs premade 人声（免费层 API 通常可用）
  for (const [label, voiceId] of [
    ["Sarah premade", "EXAVITQu4vr4xnSDxMaL"],
    ["legacy Rachel", "21m00Tcm4TlvDq8ikWAM"]
  ] as const) {
    try {
      const response = await client.textToSpeech.convert(voiceId, {
        text: "Hello, this is a voice test.",
        modelId: "eleven_multilingual_v2",
        outputFormat: "mp3_44100_128"
      });
      const stream = await response;
      const reader = stream.getReader();
      let bytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value?.length ?? 0;
      }
      console.log(label, "SUCCESS bytes", bytes);
    } catch (e: unknown) {
      const err = e as { message?: string; statusCode?: number; body?: unknown };
      console.log(label, "FAIL", err.statusCode, JSON.stringify(err.body).slice(0, 300));
    }
  }

  const logs = await prisma.ttsGenerateLog.findMany({ orderBy: { createdAt: "desc" }, take: 5 });
  console.log(
    "recent logs:",
    logs.map((l) => ({ status: l.status, error: l.errorMessage, voice: l.voiceId, model: l.modelId }))
  );
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
