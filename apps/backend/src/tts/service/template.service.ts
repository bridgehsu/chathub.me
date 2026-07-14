import type { PrismaClient, TtsTemplate } from "@prisma/client";
import { ttsSynthesisProfile, type TtsLanguage } from "../utils/constants.js";

export function templateDto(
  row: TtsTemplate & { apiKey?: { maskedApiKey: string; enabled: boolean; name: string } | null; _count?: { accounts: number } },
  ownerAccountName?: string | null
) {
  return {
    id: row.id,
    template_name: row.templateName,
    provider: row.provider,
    api_key_id: row.apiKeyId,
    api_key_masked: row.apiKey?.maskedApiKey ?? null,
    api_key_enabled: row.apiKey?.enabled ?? null,
    api_key_name: row.apiKey?.name ?? null,
    model_id: row.modelId,
    voice_id: row.voiceId,
    voice_name: row.voiceName,
    language: row.language,
    stability: row.stability,
    similarity_boost: row.similarityBoost,
    style: row.style,
    speed: row.speed,
    output_format: row.outputFormat,
    enabled: row.enabled,
    is_voice_clone: row.isVoiceClone,
    owner_account_id: row.ownerAccountId,
    owner_account_name: ownerAccountName ?? null,
    binding_locked: row.isVoiceClone,
    remark: row.remark,
    bound_account_count: row._count?.accounts ?? 0,
    created_by: row.createdBy,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString()
  };
}

async function ownerNameMap(prisma: PrismaClient, tenantId: string, ownerIds: string[]) {
  if (!ownerIds.length) return new Map<string, string>();
  const users = await prisma.user.findMany({
    where: { tenantId, id: { in: ownerIds } },
    select: { id: true, username: true }
  });
  return new Map(users.map((u) => [u.id, u.username]));
}

function mapTemplatesWithOwners(
  prisma: PrismaClient,
  tenantId: string,
  rows: Array<TtsTemplate & { apiKey?: { maskedApiKey: string; enabled: boolean; name: string } | null; _count?: { accounts: number } }>
) {
  const ownerIds = [...new Set(rows.map((r) => r.ownerAccountId).filter((id): id is string => Boolean(id)))];
  return ownerNameMap(prisma, tenantId, ownerIds).then((map) =>
    rows.map((row) => templateDto(row, row.ownerAccountId ? map.get(row.ownerAccountId) ?? row.ownerAccountId : null))
  );
}

export class VoiceCloneTemplateError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "VoiceCloneTemplateError";
  }
}

const templateInclude = {
  apiKey: { select: { maskedApiKey: true, enabled: true, name: true } },
  _count: { select: { accounts: true } }
} as const;

type TemplateUpdateInput = Partial<{
  template_name: string;
  api_key_id: string;
  model_id: string;
  voice_id: string;
  voice_name: string;
  language: string;
  stability: number;
  similarity_boost: number;
  style: number;
  speed: number;
  output_format: string;
  enabled: boolean;
  remark: string | null;
}>;

function assertVoiceCloneFieldLocks(existing: TtsTemplate, input: TemplateUpdateInput) {
  if (input.voice_id !== undefined && input.voice_id.trim() !== existing.voiceId) {
    throw new VoiceCloneTemplateError("voice_clone_field_locked", "录制专属模板不允许修改人声");
  }
  if (input.voice_name !== undefined && input.voice_name.trim() !== existing.voiceName) {
    throw new VoiceCloneTemplateError("voice_clone_field_locked", "录制专属模板不允许修改人声");
  }
  if (input.language !== undefined && input.language !== existing.language) {
    throw new VoiceCloneTemplateError("voice_clone_field_locked", "录制专属模板不允许修改语言");
  }
}

function templateDtoWithOwner(
  prisma: PrismaClient,
  tenantId: string,
  row: TtsTemplate & { apiKey?: { maskedApiKey: string; enabled: boolean; name: string } | null; _count?: { accounts: number } }
) {
  if (!row.ownerAccountId) return Promise.resolve(templateDto(row));
  return ownerNameMap(prisma, tenantId, [row.ownerAccountId]).then((map) =>
    templateDto(row, map.get(row.ownerAccountId!) ?? row.ownerAccountId)
  );
}

export async function listTemplates(prisma: PrismaClient, tenantId: string) {
  const rows = await prisma.ttsTemplate.findMany({
    where: { tenantId },
    include: templateInclude,
    orderBy: { createdAt: "desc" }
  });
  return mapTemplatesWithOwners(prisma, tenantId, rows);
}

export async function getTemplate(prisma: PrismaClient, tenantId: string, id: string) {
  const row = await prisma.ttsTemplate.findFirst({
    where: { id, tenantId },
    include: templateInclude
  });
  if (!row) return null;
  const ownerMap = row.ownerAccountId
    ? await ownerNameMap(prisma, tenantId, [row.ownerAccountId])
    : new Map<string, string>();
  return templateDto(row, row.ownerAccountId ? ownerMap.get(row.ownerAccountId) ?? row.ownerAccountId : null);
}

export async function createTemplate(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  input: {
    template_name: string;
    provider: string;
    api_key_id: string;
    model_id: string;
    voice_id: string;
    voice_name: string;
    language: string;
    stability?: number;
    similarity_boost?: number;
    style?: number;
    speed?: number;
    output_format?: string;
    enabled?: boolean;
    remark?: string | null;
  }
) {
  const apiKey = await prisma.ttsApiKey.findFirst({ where: { id: input.api_key_id, tenantId } });
  if (!apiKey) throw new Error("api_key_not_found");
  const lang: TtsLanguage = input.language === "en" ? "en" : "zh";
  const synth = ttsSynthesisProfile("premade", lang);
  const row = await prisma.ttsTemplate.create({
    data: {
      tenantId,
      templateName: input.template_name.trim(),
      provider: input.provider,
      apiKeyId: input.api_key_id,
      modelId: input.model_id.trim(),
      voiceId: input.voice_id.trim(),
      voiceName: input.voice_name.trim(),
      language: input.language,
      stability: input.stability ?? synth.stability,
      similarityBoost: input.similarity_boost ?? synth.similarity_boost,
      style: input.style ?? synth.style,
      speed: input.speed ?? synth.speed,
      outputFormat: input.output_format ?? "mp3_44100_128",
      enabled: input.enabled !== false,
      remark: input.remark?.trim() || null,
      createdBy: userId
    },
    include: templateInclude
  });
  return templateDto(row);
}

export async function updateTemplate(
  prisma: PrismaClient,
  tenantId: string,
  id: string,
  input: TemplateUpdateInput
) {
  const existing = await prisma.ttsTemplate.findFirst({ where: { id, tenantId } });
  if (!existing) return null;
  if (existing.isVoiceClone) {
    assertVoiceCloneFieldLocks(existing, input);
  }
  if (input.api_key_id) {
    const apiKey = await prisma.ttsApiKey.findFirst({ where: { id: input.api_key_id, tenantId } });
    if (!apiKey) throw new Error("api_key_not_found");
  }
  const row = await prisma.ttsTemplate.update({
    where: { id },
    data: {
      ...(input.template_name !== undefined ? { templateName: input.template_name.trim() } : {}),
      ...(input.api_key_id !== undefined ? { apiKeyId: input.api_key_id } : {}),
      ...(input.model_id !== undefined ? { modelId: input.model_id.trim() } : {}),
      ...(!existing.isVoiceClone && input.voice_id !== undefined ? { voiceId: input.voice_id.trim() } : {}),
      ...(!existing.isVoiceClone && input.voice_name !== undefined ? { voiceName: input.voice_name.trim() } : {}),
      ...(!existing.isVoiceClone && input.language !== undefined ? { language: input.language } : {}),
      ...(input.stability !== undefined ? { stability: input.stability } : {}),
      ...(input.similarity_boost !== undefined ? { similarityBoost: input.similarity_boost } : {}),
      ...(input.style !== undefined ? { style: input.style } : {}),
      ...(input.speed !== undefined ? { speed: input.speed } : {}),
      ...(input.output_format !== undefined ? { outputFormat: input.output_format } : {}),
      ...(input.enabled !== undefined && !existing.isVoiceClone ? { enabled: input.enabled } : {}),
      ...(input.remark !== undefined ? { remark: input.remark?.trim() || null } : {})
    },
    include: templateInclude
  });
  return templateDtoWithOwner(prisma, tenantId, row);
}

export async function deleteTemplate(prisma: PrismaClient, tenantId: string, id: string): Promise<boolean> {
  const existing = await prisma.ttsTemplate.findFirst({ where: { id, tenantId } });
  if (!existing) return false;
  await prisma.$transaction([
    prisma.ttsGenerateLog.deleteMany({ where: { templateId: id } }),
    prisma.ttsTemplate.delete({ where: { id } })
  ]);
  return true;
}

export async function setTemplateStatus(prisma: PrismaClient, tenantId: string, id: string, enabled: boolean) {
  const existing = await prisma.ttsTemplate.findFirst({
    where: { id, tenantId },
    include: { apiKey: true }
  });
  if (!existing) return null;

  if (enabled) {
    if (!existing.apiKeyId || !existing.apiKey) {
      throw new VoiceCloneTemplateError("api_key_not_found", "未关联 API Key，无法启用模板");
    }
    if (!existing.apiKey.enabled) {
      throw new VoiceCloneTemplateError("api_key_disabled", "关联的 API Key 未启用，无法启用模板");
    }
  }

  const row = await prisma.ttsTemplate.update({
    where: { id },
    data: { enabled },
    include: templateInclude
  });
  const ownerMap = row.ownerAccountId
    ? await ownerNameMap(prisma, tenantId, [row.ownerAccountId])
    : new Map<string, string>();
  return templateDto(row, row.ownerAccountId ? ownerMap.get(row.ownerAccountId) ?? row.ownerAccountId : null);
}

export async function listTemplateAccounts(prisma: PrismaClient, tenantId: string, templateId: string) {
  const template = await prisma.ttsTemplate.findFirst({ where: { id: templateId, tenantId } });
  if (!template) return null;
  const rows = await prisma.ttsTemplateAccount.findMany({
    where: { templateId },
    orderBy: { createdAt: "desc" }
  });
  const userIds = rows.map((r) => r.accountId);
  const users = await prisma.user.findMany({
    where: { id: { in: userIds }, tenantId },
    include: {
      assignedEnvs: { select: { id: true, name: true, platform: true, status: true } },
      ownedEnvs: { select: { id: true, name: true, platform: true, status: true } }
    }
  });
  const userMap = new Map(users.map((u) => [u.id, u]));
  return rows.map((row) => {
    const user = userMap.get(row.accountId);
    const whatsappEnvs = [...(user?.assignedEnvs ?? []), ...(user?.ownedEnvs ?? [])].filter((e) => e.platform === "whatsapp");
    return {
      id: row.id,
      account_id: row.accountId,
      account_name: user?.username ?? row.accountId,
      account_role: row.accountRole,
      enabled: row.enabled,
      tts_enabled: row.enabled,
      bound_template_id: templateId,
      whatsapp_accounts: whatsappEnvs,
      created_at: row.createdAt.toISOString()
    };
  });
}

export async function saveTemplateAccounts(
  prisma: PrismaClient,
  tenantId: string,
  templateId: string,
  accounts: Array<{ account_id: string; enabled?: boolean }>
) {
  const template = await prisma.ttsTemplate.findFirst({ where: { id: templateId, tenantId } });
  if (!template) return null;
  if (template.isVoiceClone) {
    throw new VoiceCloneTemplateError("voice_clone_template_locked", "录制专属模板不允许修改账号绑定");
  }
  const userIds = accounts.map((a) => a.account_id);
  const users = await prisma.user.findMany({ where: { id: { in: userIds }, tenantId } });
  const userMap = new Map(users.map((u) => [u.id, u]));
  await prisma.$transaction([
    prisma.ttsTemplateAccount.deleteMany({ where: { templateId } }),
    ...accounts
      .filter((a) => userMap.has(a.account_id))
      .map((a) =>
        prisma.ttsTemplateAccount.create({
          data: {
            templateId,
            accountId: a.account_id,
            accountRole: userMap.get(a.account_id)!.role,
            enabled: a.enabled !== false
          }
        })
      )
  ]);
  return listTemplateAccounts(prisma, tenantId, templateId);
}

export async function removeTemplateAccount(prisma: PrismaClient, tenantId: string, templateId: string, accountId: string) {
  const template = await prisma.ttsTemplate.findFirst({ where: { id: templateId, tenantId } });
  if (!template) return false;
  if (template.isVoiceClone) {
    throw new VoiceCloneTemplateError("voice_clone_template_locked", "录制专属模板不允许修改账号绑定");
  }
  await prisma.ttsTemplateAccount.deleteMany({ where: { templateId, accountId } });
  return true;
}

export async function listBindableAccounts(prisma: PrismaClient, tenantId: string) {
  const users = await prisma.user.findMany({
    where: { tenantId, status: "active" },
    include: {
      assignedEnvs: { select: { id: true, name: true, platform: true, status: true } },
      ownedEnvs: { select: { id: true, name: true, platform: true, status: true } }
    },
    orderBy: { username: "asc" }
  });
  const bindings = await prisma.ttsTemplateAccount.findMany({
    where: { template: { tenantId } },
    include: { template: { select: { id: true, templateName: true, enabled: true } } }
  });
  const byUser = new Map<string, typeof bindings>();
  for (const b of bindings) {
    const list = byUser.get(b.accountId) ?? [];
    list.push(b);
    byUser.set(b.accountId, list);
  }
  return users.map((user) => {
    const whatsappEnvs = [...user.assignedEnvs, ...user.ownedEnvs].filter((e) => e.platform === "whatsapp");
    const bound = (byUser.get(user.id) ?? []).filter((b) => b.enabled).map((b) => ({
      template_id: b.templateId,
      template_name: b.template.templateName,
      template_enabled: b.template.enabled
    }));
    return {
      account_id: user.id,
      account_name: user.username,
      account_role: user.role,
      whatsapp_accounts: whatsappEnvs,
      tts_enabled: bound.some((b) => b.template_enabled),
      bound_templates: bound
    };
  });
}

/** 当前用户可用模板（模板启用 + API Key 启用 + 账号绑定启用）。Admin 未绑定时默认可用全部启用模板。 */
export async function listAvailableTemplatesForUser(prisma: PrismaClient, tenantId: string, userId: string, role: string) {
  const templates = await prisma.ttsTemplate.findMany({
    where: { tenantId, enabled: true, apiKey: { enabled: true } },
    include: {
      apiKey: { select: { enabled: true } },
      accounts: { where: { accountId: userId, enabled: true } }
    },
    orderBy: { templateName: "asc" }
  });
  const filtered = templates.filter((t) => {
    if (t.ownerAccountId) return t.ownerAccountId === userId;
    if (role === "Admin") return true;
    return t.accounts.length > 0;
  });
  return filtered.map((t) => ({
    id: t.id,
    template_name: t.templateName,
    provider: t.provider,
    model_id: t.modelId,
    voice_id: t.voiceId,
    voice_name: t.voiceName,
    language: t.language,
    stability: t.stability,
    similarity_boost: t.similarityBoost,
    style: t.style,
    speed: t.speed,
    output_format: t.outputFormat,
    is_voice_clone: t.isVoiceClone,
    is_personal: Boolean(t.ownerAccountId)
  }));
}

export async function assertTemplateUsable(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  role: string,
  templateId: string,
  opts?: {
    /**
     * Admin 管理端试听：可预览任意模板（含未启用 / 他人专属声纹），
     * 不视为桌面端可用；桌面 /tts/generate 不得传此选项。
     */
    adminPreview?: boolean;
  }
) {
  const adminPreview = opts?.adminPreview === true && role === "Admin";
  const template = await prisma.ttsTemplate.findFirst({
    where: { id: templateId, tenantId },
    include: {
      apiKey: true,
      accounts: { where: { accountId: userId, enabled: true } }
    }
  });
  if (!template) return { ok: false as const, code: "template_not_found" };
  if (!template.enabled && !adminPreview) return { ok: false as const, code: "template_disabled" };
  if (!template.apiKey.enabled) return { ok: false as const, code: "api_key_disabled" };
  if (template.ownerAccountId && template.ownerAccountId !== userId && !adminPreview) {
    return { ok: false as const, code: "template_not_owned" };
  }
  if (role !== "Admin" && !template.ownerAccountId && template.accounts.length === 0) {
    return { ok: false as const, code: "template_not_bound" };
  }
  return { ok: true as const, template };
}
