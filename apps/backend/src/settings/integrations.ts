import type { PrismaClient } from "@prisma/client";
import { decryptJson, encryptJson } from "../common/utils/encryption.js";

export const INTEGRATION_SETTINGS_KEY = "integrations.translation_ai";

export const AI_PROVIDERS = ["openai", "claude_code", "anthropic", "custom"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];
export type MultiAgentStrategy = "sequential" | "parallel" | "supervisor";

export interface AiProviderSetting {
  api_key?: string;
  model: string;
  base_url?: string | null;
  command?: string | null;
}

export interface TranslationAiSetting {
  enabled: boolean;
  provider: AiProvider;
  model: string;
  model_version: string;
}

export interface MultiAgentConfig {
  enabled: boolean;
  strategy: MultiAgentStrategy;
  agents: Array<{
    id: string;
    name: string;
    provider: AiProvider;
    model: string;
    role: string;
    enabled: boolean;
  }>;
}

export interface IntegrationSettings {
  translation: {
    provider: "google";
    google: {
      api_key?: string;
      updated_at?: string | null;
    };
    ai_translator: TranslationAiSetting;
  };
  ai: {
    active_provider: AiProvider;
    providers: Record<AiProvider, AiProviderSetting>;
    multi_agent: MultiAgentConfig;
  };
}

export interface IntegrationSettingsDto {
  translation: {
    provider: "google";
    google: {
      configured: boolean;
      effective_configured: boolean;
      env_fallback_configured: boolean;
      updated_at: string | null;
    };
    ai_translator: TranslationAiSetting;
  };
  ai: {
    active_provider: AiProvider;
    providers: Record<AiProvider, {
      configured: boolean;
      model: string;
      base_url?: string | null;
      command?: string | null;
    }>;
    multi_agent: MultiAgentConfig;
  };
  safety: {
    no_key_plaintext_returned: true;
    encrypted_at_rest: true;
  };
}

export interface IntegrationSettingsPatch {
  translation?: {
    google?: {
      api_key?: string;
      clear_api_key?: boolean;
    };
    ai_translator?: Partial<TranslationAiSetting>;
  };
  ai?: {
    active_provider?: AiProvider;
    providers?: Partial<Record<AiProvider, {
      api_key?: string;
      clear_api_key?: boolean;
      model?: string;
      base_url?: string | null;
      command?: string | null;
    }>>;
    multi_agent?: Partial<MultiAgentConfig>;
  };
}

function defaultIntegrationSettings(): IntegrationSettings {
  return {
    translation: {
      provider: "google",
      google: {
        updated_at: null
      },
      ai_translator: {
        enabled: false,
        provider: "openai",
        model: "gpt-4.1-mini",
        model_version: "stable"
      }
    },
    ai: {
      active_provider: "openai",
      providers: {
        openai: { model: "gpt-4.1-mini" },
        claude_code: { model: "claude-code", command: "claude" },
        anthropic: { model: "claude-3-5-sonnet-latest" },
        custom: { model: "custom-model", base_url: null }
      },
      multi_agent: {
        enabled: false,
        strategy: "supervisor",
        agents: [
          { id: "agent-router", name: "Router", provider: "openai", model: "gpt-4.1-mini", role: "route_and_check", enabled: true },
          { id: "agent-translator", name: "Translator", provider: "openai", model: "gpt-4.1-mini", role: "translate_redacted_text", enabled: true },
          { id: "agent-safety", name: "Safety", provider: "claude_code", model: "claude-code", role: "metadata_only_safety_review", enabled: true }
        ]
      }
    }
  };
}

function normalizeOptional(value: string | null | undefined): string | null | undefined {
  if (value === null) return null;
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function mergeProvider(current: AiProviderSetting, patch: NonNullable<NonNullable<IntegrationSettingsPatch["ai"]>["providers"]>[AiProvider] | undefined): AiProviderSetting {
  if (!patch) return current;
  const next: AiProviderSetting = { ...current };
  if (patch.model !== undefined) next.model = patch.model.trim() || current.model;
  if (patch.base_url !== undefined) next.base_url = normalizeOptional(patch.base_url) ?? null;
  if (patch.command !== undefined) next.command = normalizeOptional(patch.command) ?? null;
  if (patch.clear_api_key) delete next.api_key;
  if (patch.api_key !== undefined && patch.api_key.trim()) next.api_key = patch.api_key.trim();
  return next;
}

function normalizeAgents(agents: MultiAgentConfig["agents"]): MultiAgentConfig["agents"] {
  return agents.map((agent, index) => ({
    id: agent.id.trim() || `agent-${index + 1}`,
    name: agent.name.trim() || `Agent ${index + 1}`,
    provider: agent.provider,
    model: agent.model.trim() || "default",
    role: agent.role.trim() || "worker",
    enabled: agent.enabled !== false
  }));
}

export function mergeIntegrationSettings(current: IntegrationSettings, patch: IntegrationSettingsPatch): IntegrationSettings {
  const next: IntegrationSettings = {
    translation: {
      provider: "google",
      google: { ...current.translation.google },
      ai_translator: { ...current.translation.ai_translator }
    },
    ai: {
      active_provider: current.ai.active_provider,
      providers: {
        openai: { ...current.ai.providers.openai },
        claude_code: { ...current.ai.providers.claude_code },
        anthropic: { ...current.ai.providers.anthropic },
        custom: { ...current.ai.providers.custom }
      },
      multi_agent: {
        enabled: current.ai.multi_agent.enabled,
        strategy: current.ai.multi_agent.strategy,
        agents: current.ai.multi_agent.agents.map((agent) => ({ ...agent }))
      }
    }
  };

  const google = patch.translation?.google;
  if (google) {
    if (google.clear_api_key) delete next.translation.google.api_key;
    if (google.api_key !== undefined && google.api_key.trim()) next.translation.google.api_key = google.api_key.trim();
    next.translation.google.updated_at = new Date().toISOString();
  }
  const aiTranslator = patch.translation?.ai_translator;
  if (aiTranslator) {
    if (typeof aiTranslator.enabled === "boolean") next.translation.ai_translator.enabled = aiTranslator.enabled;
    if (aiTranslator.provider && AI_PROVIDERS.includes(aiTranslator.provider)) next.translation.ai_translator.provider = aiTranslator.provider;
    if (aiTranslator.model !== undefined) next.translation.ai_translator.model = aiTranslator.model.trim() || next.translation.ai_translator.model;
    if (aiTranslator.model_version !== undefined) next.translation.ai_translator.model_version = aiTranslator.model_version.trim() || next.translation.ai_translator.model_version;
  }

  if (patch.ai?.active_provider) next.ai.active_provider = patch.ai.active_provider;
  const providers = patch.ai?.providers;
  if (providers) {
    for (const provider of AI_PROVIDERS) next.ai.providers[provider] = mergeProvider(next.ai.providers[provider], providers[provider]);
  }
  const multi = patch.ai?.multi_agent;
  if (multi) {
    if (typeof multi.enabled === "boolean") next.ai.multi_agent.enabled = multi.enabled;
    if (multi.strategy) next.ai.multi_agent.strategy = multi.strategy;
    if (Array.isArray(multi.agents)) next.ai.multi_agent.agents = normalizeAgents(multi.agents);
  }

  return next;
}

function coerceSettings(value: unknown): IntegrationSettings {
  const defaults = defaultIntegrationSettings();
  if (!value || typeof value !== "object") return defaults;
  const raw = value as Partial<IntegrationSettings>;
  return mergeIntegrationSettings(defaults, {
    translation: {
      google: {
        api_key: raw.translation?.google?.api_key
      },
      ai_translator: raw.translation?.ai_translator
    },
    ai: {
      active_provider: raw.ai?.active_provider && AI_PROVIDERS.includes(raw.ai.active_provider) ? raw.ai.active_provider : defaults.ai.active_provider,
      providers: raw.ai?.providers,
      multi_agent: raw.ai?.multi_agent
    }
  });
}

export async function readIntegrationSettings(prisma: PrismaClient, tenantId: string): Promise<IntegrationSettings> {
  const row = await prisma.systemSetting.findUnique({ where: { tenantId_key: { tenantId, key: INTEGRATION_SETTINGS_KEY } } });
  if (!row) return defaultIntegrationSettings();
  return coerceSettings(decryptJson<unknown>(row.valueEncrypted));
}

export async function saveIntegrationSettings(prisma: PrismaClient, tenantId: string, userId: string, settings: IntegrationSettings): Promise<void> {
  await prisma.systemSetting.upsert({
    where: { tenantId_key: { tenantId, key: INTEGRATION_SETTINGS_KEY } },
    update: { valueEncrypted: encryptJson(settings), updatedBy: userId },
    create: { tenantId, key: INTEGRATION_SETTINGS_KEY, valueEncrypted: encryptJson(settings), updatedBy: userId }
  });
}

export function integrationSettingsDto(settings: IntegrationSettings): IntegrationSettingsDto {
  const envFallbackConfigured = Boolean(process.env.GOOGLE_TRANSLATE_API_KEY);
  const providers = Object.fromEntries(
    AI_PROVIDERS.map((provider) => {
      const p = settings.ai.providers[provider];
      return [provider, {
        configured: Boolean(p.api_key),
        model: p.model,
        ...(p.base_url !== undefined ? { base_url: p.base_url } : {}),
        ...(p.command !== undefined ? { command: p.command } : {})
      }];
    })
  ) as IntegrationSettingsDto["ai"]["providers"];
  return {
    translation: {
      provider: "google",
      google: {
        configured: Boolean(settings.translation.google.api_key),
        effective_configured: Boolean(settings.translation.google.api_key || envFallbackConfigured),
        env_fallback_configured: envFallbackConfigured,
        updated_at: settings.translation.google.updated_at ?? null
      },
      ai_translator: { ...settings.translation.ai_translator }
    },
    ai: {
      active_provider: settings.ai.active_provider,
      providers,
      multi_agent: {
        enabled: settings.ai.multi_agent.enabled,
        strategy: settings.ai.multi_agent.strategy,
        agents: settings.ai.multi_agent.agents.map((agent) => ({ ...agent }))
      }
    },
    safety: {
      no_key_plaintext_returned: true,
      encrypted_at_rest: true
    }
  };
}

export async function getEffectiveGoogleTranslateApiKey(prisma: PrismaClient, tenantId: string): Promise<string | null> {
  const settings = await readIntegrationSettings(prisma, tenantId);
  return settings.translation.google.api_key || process.env.GOOGLE_TRANSLATE_API_KEY || null;
}
