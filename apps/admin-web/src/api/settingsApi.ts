import { apiClient, type ApiClient } from "./apiClient.js";
import type {
  AiProvider,
  IntegrationSettings,
  MultiAgentConfig,
  TranslationAiConfig,
} from "./types.js";

export interface IntegrationSettingsPatch {
  translation?: {
    google?: {
      api_key?: string;
      clear_api_key?: boolean;
    };
    ai_translator?: Partial<TranslationAiConfig>;
  };
  ai?: {
    active_provider?: AiProvider;
    providers?: Partial<
      Record<
        AiProvider,
        {
          api_key?: string;
          clear_api_key?: boolean;
          model?: string;
          base_url?: string | null;
          command?: string | null;
        }
      >
    >;
    multi_agent?: Partial<MultiAgentConfig>;
  };
}

export function getIntegrationSettings(
  client: ApiClient = apiClient
): Promise<IntegrationSettings> {
  return client.get<IntegrationSettings>("/settings/integrations");
}

export function updateIntegrationSettings(
  input: IntegrationSettingsPatch,
  client: ApiClient = apiClient
): Promise<IntegrationSettings> {
  return client.patch<IntegrationSettings>("/settings/integrations", input);
}
