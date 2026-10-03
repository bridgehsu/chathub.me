import { useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, PasswordInput, Select, Switch } from "@hx/ui";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import { useAuth } from "../../auth/AuthContext";
import { can } from "../../auth/rbac";
import { ApiError } from "../../api/errors";
import { getIntegrationSettings, updateIntegrationSettings } from "../../api/settingsApi";
import {
  ackTranslationQuotaAlert,
  getTranslationQuotaAlerts,
  getTranslationSettings,
  getTranslationStats,
  getTranslationUsage,
  updateTranslationSettings,
} from "../../api/translationAdminApi";
import type {
  AiProvider,
  IntegrationSettings,
  TranslationAdminSettings,
  TranslationAiConfig,
  TranslationSettingsPatch,
} from "../../api/types";
import { t, useLocale } from "../../i18n";

const PROVIDERS: Array<{ value: AiProvider; label: string }> = [
  { value: "openai", label: "OpenAI" },
  { value: "claude_code", label: "Claude Code" },
  { value: "anthropic", label: "Anthropic" },
  { value: "custom", label: "Custom" },
];

const MODEL_OPTIONS: Record<AiProvider, Array<{ value: string; label: string }>> = {
  openai: [
    { value: "gpt-4.1-mini", label: "GPT-4.1 mini" },
    { value: "gpt-4.1", label: "GPT-4.1" },
    { value: "gpt-4o-mini", label: "GPT-4o mini" },
  ],
  claude_code: [
    { value: "claude-code", label: "Claude Code" },
    { value: "claude-sonnet", label: "Claude Sonnet" },
  ],
  anthropic: [
    { value: "claude-3-5-sonnet-latest", label: "Claude 3.5 Sonnet" },
    { value: "claude-3-5-haiku-latest", label: "Claude 3.5 Haiku" },
  ],
  custom: [
    { value: "custom-model", label: "Custom model" },
    { value: "translation-model", label: "Translation model" },
  ],
};

const VERSION_OPTIONS = [
  { value: "stable", label: "Stable" },
  { value: "latest", label: "Latest" },
  { value: "quality", label: "Quality" },
  { value: "fast", label: "Fast" },
];

function normalizeTranslator(settings: IntegrationSettings): TranslationAiConfig {
  return { ...settings.translation.ai_translator };
}

function normalizePolicy(settings: TranslationAdminSettings): TranslationSettingsPatch {
  return {
    provider: settings.provider,
    enabled: settings.enabled,
    default_source_lang: settings.default_source_lang,
    default_target_lang: settings.default_target_lang,
    fallback_provider: settings.fallback_provider,
    fallback_enabled: settings.fallback_enabled,
    timeout_ms: settings.timeout_ms,
    retry_limit: settings.retry_limit,
    rate_limit_per_minute: settings.rate_limit_per_minute ?? 60,
    daily_quota_chars: settings.daily_quota_chars ?? 0,
    monthly_quota_chars: settings.monthly_quota_chars ?? 0,
    alert_threshold_percent: settings.alert_threshold_percent ?? 80,
    media_ocr_enabled: settings.media?.image_ocr.enabled ?? false,
    media_ocr_provider: settings.media?.image_ocr.provider ?? "none",
    media_speech_enabled: settings.media?.speech_to_text.enabled ?? false,
    media_speech_provider: settings.media?.speech_to_text.provider ?? "none",
  };
}

export function TranslationSettingsPage() {
  useLocale();
  const { user, matrix } = useAuth();
  const canUpdate = can(matrix, user?.role ?? null, "SETTINGS_UPDATE");
  const { data, loading, error, reload } = useAsync(() => getIntegrationSettings(), []);
  const {
    data: adminData,
    loading: adminLoading,
    error: adminError,
    reload: reloadAdminData,
  } = useAsync(async () => {
    const [settings, stats, usage, alerts] = await Promise.all([
      getTranslationSettings(),
      getTranslationStats(),
      getTranslationUsage(),
      getTranslationQuotaAlerts().catch(() => []),
    ]);
    return {
      settings,
      stats,
      usage: usage.data ?? [],
      alerts,
    };
  }, []);
  const [googleKey, setGoogleKey] = useState("");
  const [clearGoogleKey, setClearGoogleKey] = useState(false);
  const [translator, setTranslator] = useState<TranslationAiConfig | null>(null);
  const [policy, setPolicy] = useState<TranslationSettingsPatch | null>(null);
  const [saving, setSaving] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!data) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setGoogleKey("");

    setClearGoogleKey(false);

    setTranslator(normalizeTranslator(data));
  }, [data]);

  useEffect(() => {
    if (!adminData?.settings) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPolicy(normalizePolicy(adminData.settings));
  }, [adminData?.settings]);

  const currentModelOptions = useMemo(
    () => MODEL_OPTIONS[translator?.provider ?? "openai"],
    [translator?.provider]
  );

  function configuredBadge(configured: boolean) {
    return (
      <Badge tone={configured ? "success" : "neutral"}>
        {configured ? t("已配置") : t("未配置")}
      </Badge>
    );
  }

  function updateTranslator(patch: Partial<TranslationAiConfig>) {
    setTranslator((current) => (current ? { ...current, ...patch } : current));
  }

  function updateProvider(provider: AiProvider) {
    const firstModel = MODEL_OPTIONS[provider][0]?.value ?? "default";
    updateTranslator({ provider, model: firstModel });
  }

  function updatePolicy(patch: TranslationSettingsPatch) {
    setPolicy((current) => (current ? { ...current, ...patch } : current));
  }

  async function save() {
    if (!translator) return;
    setSaving(true);
    setSaveError(null);
    setSaved(false);
    try {
      const next = await updateIntegrationSettings({
        translation: {
          google: {
            ...(googleKey.trim() ? { api_key: googleKey.trim() } : {}),
            ...(clearGoogleKey ? { clear_api_key: true } : {}),
          },
          ai_translator: translator,
        },
      });
      setGoogleKey("");
      setClearGoogleKey(false);
      setTranslator(normalizeTranslator(next));
      setSaved(true);
      reload();
    } catch (e) {
      setSaveError(e instanceof ApiError ? e.message : t("保存失败。"));
    } finally {
      setSaving(false);
    }
  }

  async function savePolicy() {
    if (!policy) return;
    setSavingPolicy(true);
    setSaveError(null);
    setSaved(false);
    try {
      const next = await updateTranslationSettings(policy);
      setPolicy(normalizePolicy(next));
      setSaved(true);
      reloadAdminData();
    } catch (e) {
      setSaveError(e instanceof ApiError ? e.message : t("保存失败。"));
    } finally {
      setSavingPolicy(false);
    }
  }

  async function ackAlert(id: string) {
    setSaveError(null);
    try {
      await ackTranslationQuotaAlert(id);
      reloadAdminData();
    } catch (e) {
      setSaveError(e instanceof ApiError ? e.message : t("确认报警失败。"));
    }
  }

  return (
    <div>
      <div className="hx-page-title">{t("翻译设置")}</div>
      <AsyncView loading={loading} error={error} data={data} onRetry={reload} isEmpty={() => false}>
        {(settings) => {
          if (!translator) return null;
          return (
            <div className="hx-stack" style={{ maxWidth: 820 }}>
              <Alert tone="info">
                {t(
                  "后台配置租户级翻译供应商、默认语言、用量和配额策略；客户端会话设置不能放宽这里的安全策略。"
                )}
                {canUpdate ? "" : t(" 当前角色只读。")}
              </Alert>
              {saved && <Alert tone="success">{t("翻译设置已保存。")}</Alert>}
              {saveError && <Alert tone="danger">{saveError}</Alert>}

              <Card title="Google Translation API">
                <div className="hx-stack">
                  <div className="hx-panel-row">
                    <span>Google Cloud Translation</span>
                    <span
                      className="hx-row"
                      style={{ gap: "var(--hx-space-2)", alignItems: "center" }}
                    >
                      {configuredBadge(settings.translation.google.effective_configured)}
                      {settings.translation.google.env_fallback_configured && (
                        <Badge tone="info">env fallback</Badge>
                      )}
                    </span>
                  </div>
                  <PasswordInput
                    label="Google API Key"
                    placeholder={
                      settings.translation.google.configured
                        ? t("已配置，留空不修改")
                        : t("粘贴新的 API key")
                    }
                    value={googleKey}
                    disabled={!canUpdate || clearGoogleKey}
                    onChange={(e) => setGoogleKey(e.target.value)}
                    autoComplete="off"
                  />
                  <div className="hx-panel-row">
                    <span>{t("清除已保存的 Google key")}</span>
                    <Switch
                      checked={clearGoogleKey}
                      disabled={!canUpdate}
                      onChange={setClearGoogleKey}
                      label={t("清除 Google key")}
                    />
                  </div>
                </div>
              </Card>

              <AsyncView
                loading={adminLoading}
                error={adminError}
                data={adminData}
                onRetry={reloadAdminData}
                isEmpty={() => false}
              >
                {(admin) => (
                  <div className="hx-stack">
                    <Card title="Provider Policy">
                      <div className="hx-stack">
                        <div
                          className="hx-row"
                          style={{ gap: "var(--hx-space-3)", flexWrap: "wrap" }}
                        >
                          <Select
                            label="Provider"
                            options={[
                              { value: "google", label: "Google" },
                              { value: "mock", label: "Mock" },
                            ]}
                            value={policy?.provider ?? admin.settings.provider}
                            disabled={!canUpdate}
                            onChange={(e) =>
                              updatePolicy({ provider: e.target.value as "google" | "mock" })
                            }
                          />
                          <Select
                            label="Default source"
                            options={[
                              { value: "auto", label: "Auto" },
                              { value: "en", label: "English" },
                              { value: "zh-cn", label: "Chinese" },
                              { value: "ms", label: "Malay" },
                              { value: "id", label: "Indonesian" },
                            ]}
                            value={
                              policy?.default_source_lang ?? admin.settings.default_source_lang
                            }
                            disabled={!canUpdate}
                            onChange={(e) => updatePolicy({ default_source_lang: e.target.value })}
                          />
                          <Select
                            label="Default target"
                            options={[
                              { value: "zh-cn", label: "Chinese" },
                              { value: "en", label: "English" },
                              { value: "ms", label: "Malay" },
                              { value: "id", label: "Indonesian" },
                            ]}
                            value={
                              policy?.default_target_lang ?? admin.settings.default_target_lang
                            }
                            disabled={!canUpdate}
                            onChange={(e) => updatePolicy({ default_target_lang: e.target.value })}
                          />
                        </div>
                        <div className="hx-panel-row">
                          <span>Provider enabled</span>
                          <Switch
                            checked={policy?.enabled ?? admin.settings.enabled}
                            disabled={!canUpdate}
                            onChange={(checked) => updatePolicy({ enabled: checked })}
                            label="Provider enabled"
                          />
                        </div>
                        <div className="hx-panel-row">
                          <span>Fallback to mock</span>
                          <Switch
                            checked={policy?.fallback_enabled ?? admin.settings.fallback_enabled}
                            disabled={!canUpdate}
                            onChange={(checked) =>
                              updatePolicy({
                                fallback_enabled: checked,
                                fallback_provider: checked ? "mock" : "none",
                              })
                            }
                            label="Fallback to mock"
                          />
                        </div>
                        <div
                          className="hx-row"
                          style={{ gap: "var(--hx-space-3)", flexWrap: "wrap" }}
                        >
                          <label className="hx-field">
                            <span>Timeout ms</span>
                            <input
                              className="hx-input"
                              type="number"
                              min={1000}
                              max={30000}
                              disabled={!canUpdate}
                              value={policy?.timeout_ms ?? admin.settings.timeout_ms}
                              onChange={(e) => updatePolicy({ timeout_ms: Number(e.target.value) })}
                            />
                          </label>
                          <label className="hx-field">
                            <span>Retry limit</span>
                            <input
                              className="hx-input"
                              type="number"
                              min={0}
                              max={2}
                              disabled={!canUpdate}
                              value={policy?.retry_limit ?? admin.settings.retry_limit}
                              onChange={(e) =>
                                updatePolicy({ retry_limit: Number(e.target.value) })
                              }
                            />
                          </label>
                          <label className="hx-field">
                            <span>Rate/min</span>
                            <input
                              className="hx-input"
                              type="number"
                              min={1}
                              disabled={!canUpdate}
                              value={
                                policy?.rate_limit_per_minute ??
                                admin.settings.rate_limit_per_minute ??
                                60
                              }
                              onChange={(e) =>
                                updatePolicy({ rate_limit_per_minute: Number(e.target.value) })
                              }
                            />
                          </label>
                        </div>
                        <div
                          className="hx-row"
                          style={{ gap: "var(--hx-space-3)", flexWrap: "wrap" }}
                        >
                          <label className="hx-field">
                            <span>Daily chars</span>
                            <input
                              className="hx-input"
                              type="number"
                              min={0}
                              disabled={!canUpdate}
                              value={
                                policy?.daily_quota_chars ?? admin.settings.daily_quota_chars ?? 0
                              }
                              onChange={(e) =>
                                updatePolicy({ daily_quota_chars: Number(e.target.value) })
                              }
                            />
                          </label>
                          <label className="hx-field">
                            <span>Monthly chars</span>
                            <input
                              className="hx-input"
                              type="number"
                              min={0}
                              disabled={!canUpdate}
                              value={
                                policy?.monthly_quota_chars ??
                                admin.settings.monthly_quota_chars ??
                                0
                              }
                              onChange={(e) =>
                                updatePolicy({ monthly_quota_chars: Number(e.target.value) })
                              }
                            />
                          </label>
                          <label className="hx-field">
                            <span>Alert %</span>
                            <input
                              className="hx-input"
                              type="number"
                              min={1}
                              max={100}
                              disabled={!canUpdate}
                              value={
                                policy?.alert_threshold_percent ??
                                admin.settings.alert_threshold_percent ??
                                80
                              }
                              onChange={(e) =>
                                updatePolicy({ alert_threshold_percent: Number(e.target.value) })
                              }
                            />
                          </label>
                        </div>
                        <div
                          className="hx-row"
                          style={{ gap: "var(--hx-space-2)", flexWrap: "wrap" }}
                        >
                          <Badge tone={admin.settings.quota.quota_exceeded ? "danger" : "success"}>
                            {admin.settings.quota.quota_exceeded ? "Quota blocked" : "Quota ok"}
                          </Badge>
                          <Badge tone="neutral">
                            Daily used {admin.settings.quota.daily_used_chars ?? 0}
                          </Badge>
                          <Badge tone="neutral">
                            Monthly used {admin.settings.quota.monthly_used_chars ?? 0}
                          </Badge>
                          <Badge
                            tone={
                              admin.settings.safety.no_key_plaintext_returned ? "success" : "danger"
                            }
                          >
                            No key plaintext
                          </Badge>
                        </div>
                        {canUpdate && (
                          <Button
                            variant="primary"
                            loading={savingPolicy}
                            onClick={() => void savePolicy()}
                          >
                            {t("保存 Provider Policy")}
                          </Button>
                        )}
                      </div>
                    </Card>

                    <Card title={t("图片与语音翻译")}>
                      <div className="hx-stack">
                        <Alert tone="info">
                          {t(
                            "图片 OCR / 语音转写使用管理端已保存的 Google API Key（与翻译同一套）。桌面端本地抽取媒体后上传识别，自动翻译并同时展示「识别文本」与「译文」。请启用下方开关并选择 Google Vision / Google Speech。"
                          )}
                        </Alert>
                        <div className="hx-panel-row">
                          <span>{t("图片 OCR")}</span>
                          <Switch
                            checked={
                              policy?.media_ocr_enabled ??
                              admin.settings.media?.image_ocr.enabled ??
                              false
                            }
                            disabled={!canUpdate}
                            onChange={(checked) => {
                              const existingOcrProvider = policy?.media_ocr_provider;
                              const defaultOcr =
                                existingOcrProvider === "none" || !existingOcrProvider
                                  ? "google_vision"
                                  : existingOcrProvider;
                              const ocrProvider = checked ? defaultOcr : "none";
                              updatePolicy({
                                media_ocr_enabled: checked,
                                media_ocr_provider: ocrProvider,
                              });
                            }}
                            label={t("启用图片 OCR")}
                          />
                        </div>
                        <div
                          className="hx-row"
                          style={{ gap: "var(--hx-space-3)", flexWrap: "wrap" }}
                        >
                          <Select
                            label="OCR Provider"
                            options={[
                              { value: "none", label: "None" },
                              { value: "google_vision", label: "Google Vision" },
                              { value: "openai_vision", label: "OpenAI Vision" },
                            ]}
                            value={
                              policy?.media_ocr_provider ??
                              admin.settings.media?.image_ocr.provider ??
                              "none"
                            }
                            disabled={
                              !canUpdate ||
                              !(
                                policy?.media_ocr_enabled ??
                                admin.settings.media?.image_ocr.enabled ??
                                false
                              )
                            }
                            onChange={(e) =>
                              updatePolicy({
                                media_ocr_provider: e.target.value as
                                  "none" | "google_vision" | "openai_vision",
                              })
                            }
                          />
                          <Badge
                            tone={
                              admin.settings.media?.no_media_payload_uploaded ? "success" : "danger"
                            }
                          >
                            No media payload
                          </Badge>
                          <Badge
                            tone={
                              admin.settings.media?.no_screenshot_uploaded ? "success" : "danger"
                            }
                          >
                            No screenshot
                          </Badge>
                        </div>
                        <div className="hx-panel-row">
                          <span>{t("语音转文字")}</span>
                          <Switch
                            checked={
                              policy?.media_speech_enabled ??
                              admin.settings.media?.speech_to_text.enabled ??
                              false
                            }
                            disabled={!canUpdate}
                            onChange={(checked) => {
                              const existingSpeechProvider = policy?.media_speech_provider;
                              const defaultSpeech =
                                existingSpeechProvider === "none" || !existingSpeechProvider
                                  ? "google_speech"
                                  : existingSpeechProvider;
                              const speechProvider = checked ? defaultSpeech : "none";
                              updatePolicy({
                                media_speech_enabled: checked,
                                media_speech_provider: speechProvider,
                              });
                            }}
                            label={t("启用语音转文字")}
                          />
                        </div>
                        <div
                          className="hx-row"
                          style={{ gap: "var(--hx-space-3)", flexWrap: "wrap" }}
                        >
                          <Select
                            label="Speech Provider"
                            options={[
                              { value: "none", label: "None" },
                              { value: "google_speech", label: "Google Speech-to-Text" },
                              { value: "openai_audio", label: "OpenAI Audio" },
                            ]}
                            value={
                              policy?.media_speech_provider ??
                              admin.settings.media?.speech_to_text.provider ??
                              "none"
                            }
                            disabled={
                              !canUpdate ||
                              !(
                                policy?.media_speech_enabled ??
                                admin.settings.media?.speech_to_text.enabled ??
                                false
                              )
                            }
                            onChange={(e) =>
                              updatePolicy({
                                media_speech_provider: e.target.value as
                                  "none" | "google_speech" | "openai_audio",
                              })
                            }
                          />
                          <Badge tone="neutral">Metadata-only preflight</Badge>
                        </div>
                        {canUpdate && (
                          <Button
                            variant="secondary"
                            loading={savingPolicy}
                            onClick={() => void savePolicy()}
                          >
                            {t("保存媒体翻译配置")}
                          </Button>
                        )}
                      </div>
                    </Card>

                    <Card title="Usage Metering">
                      <div className="hx-stack">
                        <div
                          className="hx-row"
                          style={{ gap: "var(--hx-space-2)", flexWrap: "wrap" }}
                        >
                          <Badge tone="info">Requests {admin.stats.request_count}</Badge>
                          <Badge tone="neutral">Chars {admin.stats.total_chars}</Badge>
                          <Badge tone="success">Success {admin.stats.success_count}</Badge>
                          <Badge tone={admin.stats.failed_count > 0 ? "warning" : "neutral"}>
                            Failed {admin.stats.failed_count}
                          </Badge>
                          <Badge tone="neutral">Cache hit {admin.stats.cache_hit_count}</Badge>
                        </div>
                        <div className="hx-table">
                          {admin.usage.slice(0, 5).map((row) => (
                            <div className="hx-table-row" key={row.id}>
                              <span>{row.provider}</span>
                              <span>{row.direction}</span>
                              <span>{row.char_count} chars</span>
                              <span>{row.status}</span>
                              <span>{row.cache_hit ? "cache" : "provider"}</span>
                            </div>
                          ))}
                          {admin.usage.length === 0 && (
                            <div className="hx-muted">{t("暂无用量记录")}</div>
                          )}
                        </div>
                      </div>
                    </Card>

                    <Card title="Quota Alerts">
                      <div className="hx-stack">
                        {admin.alerts.map((alert) => (
                          <div className="hx-panel-row" key={alert.id}>
                            <span>
                              {alert.provider} · {alert.quota_type} · {alert.used_chars}/
                              {alert.quota_chars} · {alert.status}
                            </span>
                            {canUpdate && alert.status === "open" && (
                              <Button variant="secondary" onClick={() => void ackAlert(alert.id)}>
                                Ack
                              </Button>
                            )}
                          </div>
                        ))}
                        {admin.alerts.length === 0 && (
                          <div className="hx-muted">{t("暂无 quota alert")}</div>
                        )}
                      </div>
                    </Card>
                  </div>
                )}
              </AsyncView>

              <Card title={t("AI 翻译")}>
                <div className="hx-stack">
                  <div className="hx-panel-row">
                    <span>{t("启用 AI 翻译配置")}</span>
                    <Switch
                      checked={translator.enabled}
                      disabled={!canUpdate}
                      onChange={(checked) => updateTranslator({ enabled: checked })}
                      label={t("启用 AI 翻译配置")}
                    />
                  </div>
                  <div className="hx-row" style={{ gap: "var(--hx-space-3)", flexWrap: "wrap" }}>
                    <Select
                      label={t("模型供应商")}
                      options={PROVIDERS}
                      value={translator.provider}
                      disabled={!canUpdate}
                      onChange={(e) => updateProvider(e.target.value as AiProvider)}
                    />
                    <Select
                      label={t("模型")}
                      options={currentModelOptions}
                      value={translator.model}
                      disabled={!canUpdate}
                      onChange={(e) => updateTranslator({ model: e.target.value })}
                    />
                    <Select
                      label={t("模型版本")}
                      options={VERSION_OPTIONS}
                      value={translator.model_version}
                      disabled={!canUpdate}
                      onChange={(e) => updateTranslator({ model_version: e.target.value })}
                    />
                  </div>
                  <Alert tone="info">
                    {t("AI 翻译只处理已脱敏文本；不会恢复或上传原始敏感值。")}
                  </Alert>
                </div>
              </Card>

              <Card title={t("安全")}>
                <div className="hx-stack">
                  <div className="hx-panel-row">
                    <span>{t("密钥明文返回")}</span>
                    <Badge tone={settings.safety.no_key_plaintext_returned ? "success" : "danger"}>
                      {settings.safety.no_key_plaintext_returned ? t("否") : t("是")}
                    </Badge>
                  </div>
                  <div className="hx-panel-row">
                    <span>{t("静态加密存储")}</span>
                    <Badge tone={settings.safety.encrypted_at_rest ? "success" : "danger"}>
                      {settings.safety.encrypted_at_rest ? t("开启") : t("关闭")}
                    </Badge>
                  </div>
                </div>
              </Card>

              {canUpdate && (
                <div className="hx-row" style={{ justifyContent: "flex-end" }}>
                  <Button variant="primary" loading={saving} onClick={() => void save()}>
                    {t("保存翻译设置")}
                  </Button>
                </div>
              )}
            </div>
          );
        }}
      </AsyncView>
    </div>
  );
}
