import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  Input,
  Modal,
  PasswordInput,
  Select,
  Switch,
  Table,
  Tabs,
  Textarea,
} from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import { useAuth } from "../../auth/AuthContext";
import { can } from "../../auth/rbac";
import { ApiError } from "../../api/errors";
import {
  cleanupTtsTestAudio,
  createTtsApiKey,
  createTtsTemplate,
  deleteTtsApiKey,
  deleteTtsTemplate,
  listTtsApiKeys,
  listTtsApiKeysUsage,
  listTtsBindableAccounts,
  listTtsTemplateAccounts,
  listTtsTemplates,
  listTtsVoices,
  saveTtsTemplateAccounts,
  setTtsApiKeyStatus,
  setTtsTemplateStatus,
  testTtsTemplate,
  updateTtsApiKey,
  updateTtsTemplate,
  type TtsApiKey,
  type TtsApiKeyUsage,
  type TtsBindableAccount,
  type TtsLanguage,
  type TtsTemplate,
  type TtsTemplateInput,
  type TtsVoiceOption,
} from "../../api/ttsAdminApi";
import { TtsVoiceRecordModal } from "./TtsVoiceRecordModal";
import { t, useLocale } from "../../i18n";

const LANGUAGE_OPTS = [
  { value: "zh", label: "中文 (zh)" },
  { value: "en", label: "英文 (en)" },
];

const MODEL_OPTS = [
  { value: "eleven_multilingual_v2", label: "eleven_multilingual_v2" },
  { value: "eleven_turbo_v2_5", label: "eleven_turbo_v2_5" },
  { value: "eleven_flash_v2_5", label: "eleven_flash_v2_5" },
];

/**
 * 试听地址改写为走网关 /api（Vite 已代理 /api）。
 * 后端签发 /api/tts/preview/:ticket；旧 /media 链接在网关会被 SPA 劫持，不可用。
 */
function resolveAdminMediaUrl(audioUrl: string): string {
  try {
    const u = new URL(
      audioUrl,
      typeof window !== "undefined" ? window.location.origin : "http://localhost"
    );
    const m = u.pathname.match(/\/(?:api\/)?tts\/preview\/([^/]+)\/?$/);
    if (m) return `/api/tts/preview/${m[1]}`;
  } catch {
    /* ignore */
  }
  return audioUrl;
}

function formatAudioDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return "—";
  const s = Math.round(seconds);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}:${String(r).padStart(2, "0")}` : `0:${String(r).padStart(2, "0")}`;
}

const OUTPUT_OPTS = [
  { value: "mp3_44100_128", label: "mp3_44100_128 (默认)" },
  { value: "mp3_44100_192", label: "mp3_44100_192" },
  { value: "pcm_16000", label: "pcm_16000" },
];

interface TtsBundle {
  apiKeys: TtsApiKey[];
  templates: TtsTemplate[];
  accounts: TtsBindableAccount[];
}

type DeleteConfirmTarget =
  | { kind: "api-key"; id: string; name: string; masked: string }
  | { kind: "template"; id: string; name: string; isVoiceClone: boolean };

const EMPTY_TEMPLATE: TtsTemplateInput = {
  template_name: "",
  provider: "elevenlabs",
  api_key_id: "",
  model_id: "eleven_multilingual_v2",
  voice_id: "",
  voice_name: "",
  language: "zh",
  stability: 0.55,
  similarity_boost: 0.78,
  style: 0,
  speed: 1,
  output_format: "mp3_44100_128",
  enabled: true,
  remark: "",
};

function RangeField({
  label,
  value,
  min,
  max,
  step,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  disabled?: boolean;
  onChange: (v: number) => void;
}) {
  return (
    <label className="hx-tts-range">
      <span className="hx-tts-range__label">
        {label} <b>{value.toFixed(2)}</b>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

function fmtChars(value: number): string {
  return value.toLocaleString("zh-CN");
}

function usageBadgeTone(percent: number): "success" | "warning" | "danger" | "neutral" {
  if (percent >= 90) return "danger";
  if (percent >= 75) return "warning";
  if (percent > 0) return "success";
  return "neutral";
}

function platformUsageLabel(usage: TtsApiKeyUsage | undefined): string {
  if (!usage?.platform) {
    if (usage?.platform_error === "invalid_api_key") return "Key 无效";
    if (usage?.platform_error) return "未刷新";
    return "—";
  }
  const p = usage.platform;
  return `${fmtChars(p.character_count)} / ${fmtChars(p.character_limit)}`;
}

function canEnableTemplate(row: TtsTemplate): boolean {
  return Boolean(row.api_key_id && row.api_key_enabled);
}

function cloneTemplateStatus(row: TtsTemplate): {
  tone: "success" | "warning" | "neutral";
  label: string;
} {
  if (row.enabled) return { tone: "success", label: "启用" };
  if (row.is_voice_clone) return { tone: "warning", label: "待审核" };
  return { tone: "neutral", label: "禁用" };
}

export function TtsSettingsPage() {
  useLocale();
  const { user, matrix } = useAuth();
  const canRead = can(matrix, user?.role ?? null, "TTS_SETTINGS_READ");
  const canWrite = can(matrix, user?.role ?? null, "TTS_SETTINGS_WRITE");

  const { data, loading, error, reload } = useAsync<TtsBundle>(async () => {
    const [apiKeys, templates, accounts] = await Promise.all([
      listTtsApiKeys(),
      listTtsTemplates(),
      listTtsBindableAccounts(),
    ]);
    return {
      apiKeys,
      templates,
      accounts,
    };
  }, []);

  const [tab, setTab] = useState("templates");
  const [usageByKey, setUsageByKey] = useState<Record<string, TtsApiKeyUsage>>({});
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageRefreshing, setUsageRefreshing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // API Key 弹窗
  const [keyModalOpen, setKeyModalOpen] = useState(false);
  const [editingKey, setEditingKey] = useState<TtsApiKey | null>(null);
  const [keyName, setKeyName] = useState("");
  const [keyValue, setKeyValue] = useState("");
  const [keyRemark, setKeyRemark] = useState("");
  const [keyEnabled, setKeyEnabled] = useState(true);
  const [keySaving, setKeySaving] = useState(false);

  // 模板弹窗
  const [tplModalOpen, setTplModalOpen] = useState(false);
  const [editingTpl, setEditingTpl] = useState<TtsTemplate | null>(null);
  const [tplForm, setTplForm] = useState<TtsTemplateInput>(EMPTY_TEMPLATE);
  const [tplSaving, setTplSaving] = useState(false);
  const [testText, setTestText] = useState("您好，欢迎使用 HX 文字转语音服务。");
  const [testAudioUrl, setTestAudioUrl] = useState<string | null>(null);
  const [testDuration, setTestDuration] = useState<number | null>(null);
  const [testLoading, setTestLoading] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [voiceOptions, setVoiceOptions] = useState<TtsVoiceOption[]>([]);
  const [voicesLoading, setVoicesLoading] = useState(false);
  const [voicesError, setVoicesError] = useState<string | null>(null);

  // 账号绑定弹窗
  const [bindModalOpen, setBindModalOpen] = useState(false);
  const [bindTemplate, setBindTemplate] = useState<TtsTemplate | null>(null);
  const [bindSelected, setBindSelected] = useState<Set<string>>(new Set());
  const [bindSaving, setBindSaving] = useState(false);

  const [deleteConfirm, setDeleteConfirm] = useState<DeleteConfirmTarget | null>(null);
  const [deleteConfirming, setDeleteConfirming] = useState(false);

  const [voiceRecordOpen, setVoiceRecordOpen] = useState(false);

  const enabledApiKeys = useMemo(
    () => (data?.apiKeys ?? []).filter((k) => k.enabled),
    [data?.apiKeys]
  );

  const voiceSelectOptions = useMemo(() => {
    const opts = voiceOptions.map((v) => ({
      value: v.voice_id,
      label: `${v.voice_name}${v.category ? ` · ${v.category}` : ""}`,
    }));
    if (tplForm.voice_id && !voiceOptions.some((v) => v.voice_id === tplForm.voice_id)) {
      opts.unshift({
        value: tplForm.voice_id,
        label: `${tplForm.voice_name || tplForm.voice_id} (已保存)`,
      });
    }
    return opts;
  }, [voiceOptions, tplForm.voice_id, tplForm.voice_name]);

  async function runMutation(fn: () => Promise<unknown>) {
    setActionError(null);
    setActionSuccess(null);
    try {
      await fn();
      reload();
      if (tab === "api-keys") void loadUsage(false);
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "操作失败。");
    }
  }

  async function handleCleanupTestAudio() {
    setActionError(null);
    setActionSuccess(null);
    try {
      const result = await cleanupTtsTestAudio();
      const removed = typeof result?.removed === "number" ? result.removed : 0;
      if (removed > 0) {
        setActionSuccess(`清理成功：已删除 ${removed} 个超过 24 小时的测试音频文件。`);
      } else {
        setActionSuccess("暂无需要清理的内容（没有超过 24 小时的测试音频）。");
      }
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "清理测试音频失败。");
    }
  }

  function openDeleteApiKeyConfirm(row: TtsApiKey) {
    setActionError(null);
    setDeleteConfirm({
      kind: "api-key",
      id: row.id,
      name: row.name,
      masked: row.masked_api_key,
    });
  }

  function openDeleteTemplateConfirm(row: TtsTemplate) {
    setActionError(null);
    setDeleteConfirm({
      kind: "template",
      id: row.id,
      name: row.template_name,
      isVoiceClone: row.is_voice_clone,
    });
  }

  async function confirmDelete() {
    if (!deleteConfirm) return;
    setDeleteConfirming(true);
    setActionError(null);
    try {
      if (deleteConfirm.kind === "api-key") {
        await deleteTtsApiKey(deleteConfirm.id);
      } else {
        await deleteTtsTemplate(deleteConfirm.id);
      }
      setDeleteConfirm(null);
      reload();
      if (deleteConfirm.kind === "api-key") void loadUsage(false);
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "删除失败。");
    } finally {
      setDeleteConfirming(false);
    }
  }

  async function loadUsage(includePlatform: boolean) {
    if (!canRead) return;
    if (includePlatform) setUsageRefreshing(true);
    else setUsageLoading(true);
    try {
      const rows = await listTtsApiKeysUsage(includePlatform);
      setUsageByKey((prev) => {
        const next: Record<string, TtsApiKeyUsage> = {};
        for (const row of rows) {
          next[row.api_key_id] = includePlatform
            ? row
            : {
                ...row,
                platform: prev[row.api_key_id]?.platform ?? null,
                platform_error: prev[row.api_key_id]?.platform_error ?? null,
              };
        }
        return next;
      });
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "加载用量失败。");
    } finally {
      if (includePlatform) setUsageRefreshing(false);
      else setUsageLoading(false);
    }
  }

  function openCreateKey() {
    setEditingKey(null);
    setKeyName("");
    setKeyValue("");
    setKeyRemark("");
    setKeyEnabled(true);
    setKeyModalOpen(true);
  }

  function openEditKey(row: TtsApiKey) {
    setEditingKey(row);
    setKeyName(row.name);
    setKeyValue("");
    setKeyRemark(row.remark ?? "");
    setKeyEnabled(row.enabled);
    setKeyModalOpen(true);
  }

  async function saveKey() {
    setKeySaving(true);
    setActionError(null);
    try {
      if (editingKey) {
        await updateTtsApiKey(editingKey.id, {
          name: keyName,
          remark: keyRemark || null,
          enabled: keyEnabled,
          ...(keyValue.trim() ? { api_key: keyValue.trim() } : {}),
        });
      } else {
        if (!keyValue.trim()) {
          setActionError("请填写 API Key。");
          return;
        }
        await createTtsApiKey({
          name: keyName,
          api_key: keyValue.trim(),
          remark: keyRemark || null,
          enabled: keyEnabled,
        });
      }
      setKeyModalOpen(false);
      reload();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "保存失败。");
    } finally {
      setKeySaving(false);
    }
  }

  async function loadVoices(apiKeyId: string) {
    if (!apiKeyId) {
      setVoiceOptions([]);
      setVoicesError(null);
      return;
    }
    setVoicesLoading(true);
    setVoicesError(null);
    try {
      const voices = await listTtsVoices(apiKeyId);
      setVoiceOptions(voices);
      if (!voices.length) setVoicesError("未找到可用人声，请检查 API Key 权限。");
    } catch (e) {
      setVoiceOptions([]);
      setVoicesError(
        e instanceof ApiError
          ? `${e.message}${e.reasonCode ? ` (${e.reasonCode})` : ""}`
          : "加载人声列表失败。"
      );
    } finally {
      setVoicesLoading(false);
    }
  }

  function openCreateTemplate() {
    setEditingTpl(null);
    setTplForm({
      ...EMPTY_TEMPLATE,
      api_key_id: enabledApiKeys[0]?.id ?? "",
    });
    setTestAudioUrl(null);
    setTestError(null);
    setVoiceOptions([]);
    setVoicesError(null);
    setTplModalOpen(true);
  }

  function openEditTemplate(row: TtsTemplate) {
    setEditingTpl(row);
    setTplForm({
      template_name: row.template_name,
      provider: "elevenlabs",
      api_key_id: row.api_key_id,
      model_id: row.model_id,
      voice_id: row.voice_id,
      voice_name: row.voice_name,
      language: row.language,
      stability: row.stability,
      similarity_boost: row.similarity_boost,
      style: row.style,
      speed: row.speed,
      output_format: row.output_format,
      enabled: row.enabled,
      remark: row.remark ?? "",
    });
    setTestAudioUrl(null);
    setTestError(null);
    setVoiceOptions([]);
    setVoicesError(null);
    setTplModalOpen(true);
  }

  async function saveTemplate() {
    if (!tplForm.template_name.trim()) {
      setActionError("请填写模板名称。");
      return;
    }
    if (!tplForm.api_key_id) {
      setActionError("请选择关联 API Key。");
      return;
    }
    if (!editingTpl?.is_voice_clone && (!tplForm.voice_id.trim() || !tplForm.voice_name.trim())) {
      setActionError("请选择 ElevenLabs 人声（Voice ID 不能为空）。");
      return;
    }
    setTplSaving(true);
    setActionError(null);
    try {
      if (editingTpl) {
        const payload = editingTpl.is_voice_clone
          ? {
              template_name: tplForm.template_name,
              api_key_id: tplForm.api_key_id,
              model_id: tplForm.model_id,
              stability: tplForm.stability,
              similarity_boost: tplForm.similarity_boost,
              style: tplForm.style,
              speed: tplForm.speed,
              output_format: tplForm.output_format,
              remark: tplForm.remark,
            }
          : tplForm;
        await updateTtsTemplate(editingTpl.id, payload);
      } else {
        await createTtsTemplate(tplForm);
      }
      setTplModalOpen(false);
      reload();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "保存模板失败。");
    } finally {
      setTplSaving(false);
    }
  }

  async function runTest() {
    if (!editingTpl) {
      setTestError("请先保存模板后再试听。");
      return;
    }
    setTestLoading(true);
    setTestError(null);
    setTestAudioUrl(null);
    setTestDuration(null);
    try {
      const result = await testTtsTemplate(editingTpl.id, {
        text: testText,
        language: tplForm.language,
      });
      if (!result.audioUrl) {
        setTestError("生成成功但未返回音频地址。");
        return;
      }
      const playable = resolveAdminMediaUrl(result.audioUrl);
      setTestAudioUrl(playable);
      setTestDuration(typeof result.duration === "number" ? result.duration : null);
    } catch (e) {
      setTestError(
        e instanceof ApiError ? `${e.message} (${e.reasonCode ?? e.code})` : "试听失败。"
      );
    } finally {
      setTestLoading(false);
    }
  }

  async function openBindAccounts(row: TtsTemplate) {
    setBindTemplate(row);
    setBindSaving(false);
    setActionError(null);
    try {
      const bound = await listTtsTemplateAccounts(row.id);
      setBindSelected(new Set(bound.filter((b) => b.enabled).map((b) => b.account_id)));
      setBindModalOpen(true);
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "加载绑定账号失败。");
    }
  }

  async function toggleTemplateStatus(row: TtsTemplate) {
    if (!row.enabled && !canEnableTemplate(row)) {
      setActionError("未关联或未启用 API Key，无法启用该模板。");
      return;
    }
    await runMutation(() => setTtsTemplateStatus(row.id, !row.enabled));
  }

  async function saveBindAccounts() {
    if (!bindTemplate) return;
    if (bindTemplate.is_voice_clone && !bindTemplate.enabled) {
      setActionError("录制专属模板须审核启用后方可绑定账号。");
      return;
    }
    setBindSaving(true);
    setActionError(null);
    try {
      await saveTtsTemplateAccounts(
        bindTemplate.id,
        [...bindSelected].map((account_id) => ({ account_id, enabled: true }))
      );
      setBindModalOpen(false);
      reload();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "保存绑定失败。");
    } finally {
      setBindSaving(false);
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!canRead) setTab("templates");
  }, [canRead]);

  useEffect(() => {
    if (tab !== "api-keys" || !canRead) return;
    void loadUsage(false);
    // loadUsage 是内联 async 函数，每次渲染均新建，加入 deps 会导致无限循环，故意排除。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, canRead, data?.apiKeys.length]);

  useEffect(() => {
    if (!tplModalOpen || !tplForm.api_key_id || editingTpl?.is_voice_clone) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadVoices(tplForm.api_key_id);
  }, [tplModalOpen, tplForm.api_key_id, editingTpl?.is_voice_clone]);

  const keyCols: TableColumn<TtsApiKey>[] = [
    { key: "name", header: "名称" },
    { key: "provider", header: "服务商" },
    {
      key: "masked",
      header: "API Key",
      render: (r) => <code>{r.masked_api_key}</code>,
    },
    {
      key: "local_monthly",
      header: "本系统本月",
      render: (r) => {
        const usage = usageByKey[r.id];
        if (usageLoading && !usage) return <span className="hx-page-sub">加载中…</span>;
        return (
          <div className="hx-stack" style={{ gap: 2 }}>
            <span>{fmtChars(usage?.local.monthly_chars ?? 0)} 字符</span>
            <span className="hx-page-sub">{usage?.local.monthly_requests ?? 0} 次请求</span>
          </div>
        );
      },
    },
    {
      key: "platform_quota",
      header: "ElevenLabs 配额",
      render: (r) => {
        const usage = usageByKey[r.id];
        if (!usage?.platform) {
          return <span className="hx-page-sub">{platformUsageLabel(usage)}</span>;
        }
        return (
          <div className="hx-stack" style={{ gap: 2 }}>
            <span>{platformUsageLabel(usage)}</span>
            <Badge tone={usageBadgeTone(usage.platform.usage_percent)}>
              剩余 {fmtChars(usage.platform.characters_remaining)} (
              {100 - usage.platform.usage_percent}%)
            </Badge>
            {usage.platform.tier && (
              <span className="hx-page-sub">
                {usage.platform.tier}
                {usage.platform.next_reset_at
                  ? ` · 重置 ${new Date(usage.platform.next_reset_at).toLocaleDateString("zh-CN")}`
                  : ""}
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: "enabled",
      header: "状态",
      render: (r) => (
        <Badge tone={r.enabled ? "success" : "neutral"}>{r.enabled ? "启用" : "禁用"}</Badge>
      ),
    },
    {
      key: "ops",
      header: "操作",
      render: (r) =>
        canWrite ? (
          <div className="hx-row" style={{ gap: "var(--hx-space-1)", flexWrap: "wrap" }}>
            <Button variant="ghost" onClick={() => openEditKey(r)}>
              编辑
            </Button>
            <Button
              variant="ghost"
              onClick={() => void runMutation(() => setTtsApiKeyStatus(r.id, !r.enabled))}
            >
              {r.enabled ? "禁用" : "启用"}
            </Button>
            <Button variant="ghost" onClick={() => openDeleteApiKeyConfirm(r)}>
              删除
            </Button>
          </div>
        ) : (
          <span className="hx-page-sub">只读</span>
        ),
    },
  ];

  const tplCols: TableColumn<TtsTemplate>[] = [
    {
      key: "template_name",
      header: "模板名称",
      render: (r) => (
        <div className="hx-stack" style={{ gap: 4 }}>
          <span>{r.template_name}</span>
          {r.is_voice_clone && <Badge tone="info">录制专属</Badge>}
        </div>
      ),
    },
    {
      key: "voice",
      header: "人声",
      render: (r) => `${r.voice_name} (${r.voice_id.slice(0, 8)}…)`,
    },
    {
      key: "language",
      header: "语言",
      render: (r) => <Badge tone="info">{r.language === "zh" ? "中文" : "英文"}</Badge>,
    },
    { key: "model_id", header: "模型" },
    {
      key: "accounts",
      header: "绑定账号",
      render: (r) => String(r.bound_account_count ?? 0),
    },
    {
      key: "enabled",
      header: "状态",
      render: (r) => {
        const status = cloneTemplateStatus(r);
        return <Badge tone={status.tone}>{status.label}</Badge>;
      },
    },
    {
      key: "ops",
      header: "操作",
      render: (r) =>
        canWrite ? (
          <div className="hx-row" style={{ gap: "var(--hx-space-1)", flexWrap: "wrap" }}>
            {r.is_voice_clone ? (
              <>
                <Button variant="ghost" onClick={() => openEditTemplate(r)}>
                  编辑
                </Button>
                <Button
                  variant="ghost"
                  disabled={!r.enabled && !canEnableTemplate(r)}
                  title={!r.enabled && !canEnableTemplate(r) ? "请先配置并启用 API Key" : undefined}
                  onClick={() => void toggleTemplateStatus(r)}
                >
                  {r.enabled ? "禁用" : "审核启用"}
                </Button>
                <Button
                  variant="ghost"
                  disabled={!r.enabled}
                  title={!r.enabled ? "请先审核启用后再绑定账号" : undefined}
                  onClick={() => void openBindAccounts(r)}
                >
                  绑定账号
                </Button>
                <Button variant="ghost" onClick={() => openDeleteTemplateConfirm(r)}>
                  删除
                </Button>
              </>
            ) : (
              <>
                <Button variant="ghost" onClick={() => openEditTemplate(r)}>
                  编辑
                </Button>
                <Button variant="ghost" onClick={() => void openBindAccounts(r)}>
                  绑定账号
                </Button>
                <Button
                  variant="ghost"
                  disabled={!r.enabled && !canEnableTemplate(r)}
                  title={!r.enabled && !canEnableTemplate(r) ? "请先配置并启用 API Key" : undefined}
                  onClick={() => void toggleTemplateStatus(r)}
                >
                  {r.enabled ? "禁用" : "启用"}
                </Button>
                <Button variant="ghost" onClick={() => openDeleteTemplateConfirm(r)}>
                  删除
                </Button>
              </>
            )}
          </div>
        ) : (
          <div className="hx-row" style={{ gap: "var(--hx-space-1)" }}>
            <Button variant="ghost" onClick={() => openEditTemplate(r)}>
              {canWrite && r.is_voice_clone ? "编辑" : "查看"}
            </Button>
            <Button
              variant="ghost"
              disabled={r.is_voice_clone && !r.enabled}
              title={r.is_voice_clone && !r.enabled ? "请先审核启用后再查看绑定" : undefined}
              onClick={() => void openBindAccounts(r)}
            >
              查看绑定
            </Button>
          </div>
        ),
    },
  ];

  const accountCols: TableColumn<TtsBindableAccount>[] = [
    {
      key: "account_id",
      header: "账号 ID",
      render: (r) => <code>{r.account_id.slice(0, 10)}…</code>,
    },
    { key: "account_name", header: "账号名称" },
    {
      key: "account_role",
      header: "角色",
      render: (r) => <Badge tone="neutral">{r.account_role}</Badge>,
    },
    {
      key: "tts_enabled",
      header: "TTS",
      render: (r) => (
        <Badge tone={r.tts_enabled ? "success" : "neutral"}>
          {r.tts_enabled ? "已启用" : "未绑定"}
        </Badge>
      ),
    },
    {
      key: "bound_templates",
      header: "已绑定模板",
      render: (r) => r.bound_templates.map((t) => t.template_name).join("、") || "—",
    },
  ];

  if (!canRead) {
    return (
      <div>
        <div className="hx-page-title">{t("文字转语音")}</div>
        <Alert tone="warning">当前角色无权访问 TTS 管理。</Alert>
      </div>
    );
  }

  return (
    <div className="hx-tts-settings">
      <div className="hx-page-title">{t("文字转语音 (TTS)")}</div>
      <AsyncView loading={loading} error={error} data={data} onRetry={reload} isEmpty={() => false}>
        {(bundle) => (
          <div className="hx-stack hx-tts-settings">
            <Alert tone="info">
              配置 ElevenLabs API Key 与语音模板。密钥加密存储，页面仅显示脱敏格式。
              {canWrite ? "" : " 当前角色只读。"}
            </Alert>
            {actionError && <Alert tone="danger">{actionError}</Alert>}
            {actionSuccess && <Alert tone="success">{actionSuccess}</Alert>}

            <Tabs
              items={[
                { key: "templates", label: "语音模板" },
                { key: "api-keys", label: "API Key" },
                { key: "accounts", label: "账号绑定总览" },
              ]}
              value={tab}
              onChange={setTab}
            />

            {tab === "api-keys" && (
              <Card title="第三方 API Key">
                <div
                  className="hx-page-actions"
                  style={{
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: "var(--hx-space-2)",
                  }}
                >
                  <span className="hx-page-sub" style={{ flex: "1 1 280px" }}>
                    「本系统本月」统计 HX 内成功合成的字符数；「ElevenLabs 配额」来自官方
                    subscription API（含 Key 在其他地方的消耗）。
                  </span>
                  <div className="hx-row" style={{ gap: "var(--hx-space-1)" }}>
                    <Button
                      variant="secondary"
                      disabled={usageRefreshing || usageLoading}
                      onClick={() => void loadUsage(true)}
                    >
                      {usageRefreshing ? "刷新配额中…" : "刷新 ElevenLabs 配额"}
                    </Button>
                    {canWrite && (
                      <Button variant="primary" onClick={openCreateKey}>
                        新增 API Key
                      </Button>
                    )}
                  </div>
                </div>
                <Table columns={keyCols} rows={bundle.apiKeys} rowKey={(r) => r.id} />
                {bundle.apiKeys.length === 0 && (
                  <div className="hx-page-sub">暂无 API Key，请先新增。</div>
                )}
              </Card>
            )}

            {tab === "templates" && (
              <Card title="语音模板">
                {bundle.templates.some((t) => t.is_voice_clone && !t.enabled) && (
                  <Alert tone="warning">
                    有录制专属模板待审核。请先「审核启用」，再在「绑定账号」中为客服分配；录制阶段无需也不支持绑定。
                  </Alert>
                )}
                <div className="hx-page-actions">
                  {canWrite && (
                    <>
                      <Button
                        variant="primary"
                        onClick={openCreateTemplate}
                        disabled={enabledApiKeys.length === 0}
                      >
                        新增模板
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={() => setVoiceRecordOpen(true)}
                        disabled={enabledApiKeys.length === 0}
                      >
                        录制人声模板
                      </Button>
                      {enabledApiKeys.length === 0 && (
                        <span className="hx-page-sub">请先添加并启用 API Key</span>
                      )}
                    </>
                  )}
                  {canWrite && (
                    <Button variant="ghost" onClick={() => void handleCleanupTestAudio()}>
                      清理测试音频 (24h)
                    </Button>
                  )}
                </div>
                <Table columns={tplCols} rows={bundle.templates} rowKey={(r) => r.id} />
                {bundle.templates.length === 0 && <div className="hx-page-sub">暂无语音模板。</div>}
              </Card>
            )}

            {tab === "accounts" && (
              <Card title="账号 TTS 权限总览">
                <Table columns={accountCols} rows={bundle.accounts} rowKey={(r) => r.account_id} />
                {bundle.accounts.length === 0 && <div className="hx-page-sub">暂无子账号。</div>}
              </Card>
            )}
          </div>
        )}
      </AsyncView>

      <Modal
        open={keyModalOpen}
        title={editingKey ? "编辑 API Key" : "新增 API Key"}
        onClose={() => setKeyModalOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setKeyModalOpen(false)}>
              取消
            </Button>
            {canWrite && (
              <Button variant="primary" loading={keySaving} onClick={() => void saveKey()}>
                保存
              </Button>
            )}
          </>
        }
      >
        <div className="hx-stack">
          <Input
            label="名称"
            value={keyName}
            disabled={!canWrite}
            onChange={(e) => setKeyName(e.target.value)}
          />
          <PasswordInput
            label="API Key"
            placeholder={editingKey ? "留空则不修改" : "粘贴 ElevenLabs API Key"}
            value={keyValue}
            disabled={!canWrite}
            onChange={(e) => setKeyValue(e.target.value)}
            autoComplete="off"
          />
          <Input
            label="备注"
            value={keyRemark}
            disabled={!canWrite}
            onChange={(e) => setKeyRemark(e.target.value)}
          />
          <Switch checked={keyEnabled} disabled={!canWrite} onChange={setKeyEnabled} label="启用" />
        </div>
      </Modal>

      <Modal
        open={tplModalOpen}
        title={(() => {
          if (editingTpl?.is_voice_clone) return canWrite ? "编辑录制专属模板" : "查看录制专属模板";
          if (editingTpl) return canWrite ? "编辑语音模板" : "查看语音模板";
          return "新增语音模板";
        })()}
        onClose={() => setTplModalOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setTplModalOpen(false)}>
              取消
            </Button>
            {canWrite && (
              <Button variant="primary" loading={tplSaving} onClick={() => void saveTemplate()}>
                保存模板
              </Button>
            )}
          </>
        }
      >
        <div className="hx-stack">
          {editingTpl?.is_voice_clone && (
            <Alert tone="info">
              此模板由客户端录制创建，仅 {editingTpl.owner_account_name ?? "创建账号"} 可用。
              人声、语言与账号绑定不可修改；可调整 API
              Key、模型、合成参数与备注。启用/禁用请在列表操作。
            </Alert>
          )}
          <div className="hx-row" style={{ gap: "var(--hx-space-3)", flexWrap: "wrap" }}>
            <Input
              label="模板名称"
              value={tplForm.template_name}
              disabled={!canWrite}
              onChange={(e) => setTplForm({ ...tplForm, template_name: e.target.value })}
            />
            <Select
              label="关联 API Key"
              options={enabledApiKeys.map((k) => ({
                value: k.id,
                label: `${k.name} (${k.masked_api_key})`,
              }))}
              value={tplForm.api_key_id}
              disabled={!canWrite}
              onChange={(e) =>
                setTplForm({
                  ...tplForm,
                  api_key_id: e.target.value,
                  ...(editingTpl?.is_voice_clone ? {} : { voice_id: "", voice_name: "" }),
                })
              }
            />
            <Select
              label="语言"
              options={LANGUAGE_OPTS}
              value={tplForm.language}
              disabled={!canWrite || Boolean(editingTpl?.is_voice_clone)}
              onChange={(e) => setTplForm({ ...tplForm, language: e.target.value as TtsLanguage })}
            />
          </div>
          {!editingTpl?.is_voice_clone && (
            <>
              <div
                className="hx-row"
                style={{
                  gap: "var(--hx-space-3)",
                  flexWrap: "wrap",
                  alignItems: "flex-end",
                }}
              >
                <Select
                  label="ElevenLabs 人声"
                  options={[
                    { value: "", label: voicesLoading ? "加载中…" : "请选择人声" },
                    ...voiceSelectOptions.map((v) => {
                      const cat = voiceOptions.find((o) => o.voice_id === v.value)?.category;
                      return {
                        ...v,
                        label: `${v.label}${cat ? ` · ${cat}` : ""}${cat && cat !== "premade" ? " (付费/API受限)" : ""}`,
                      };
                    }),
                  ]}
                  value={tplForm.voice_id}
                  disabled={!canWrite || voicesLoading || !tplForm.api_key_id}
                  onChange={(e) => {
                    const picked = voiceOptions.find((v) => v.voice_id === e.target.value);
                    setTplForm({
                      ...tplForm,
                      voice_id: e.target.value,
                      voice_name: picked?.voice_name ?? "",
                    });
                  }}
                />
                {canWrite && (
                  <Button
                    variant="secondary"
                    loading={voicesLoading}
                    disabled={!tplForm.api_key_id}
                    onClick={() => void loadVoices(tplForm.api_key_id)}
                  >
                    刷新人声
                  </Button>
                )}
              </div>
              {voicesError && <Alert tone="warning">{voicesError}</Alert>}
            </>
          )}
          <div className="hx-row" style={{ gap: "var(--hx-space-3)", flexWrap: "wrap" }}>
            <Input label="Voice ID（只读）" value={tplForm.voice_id} disabled readOnly />
            <Input label="人声名称（只读）" value={tplForm.voice_name} disabled readOnly />
          </div>
          <div className="hx-row" style={{ gap: "var(--hx-space-3)", flexWrap: "wrap" }}>
            <Select
              label="模型 ID"
              options={MODEL_OPTS}
              value={tplForm.model_id}
              disabled={!canWrite}
              onChange={(e) => setTplForm({ ...tplForm, model_id: e.target.value })}
            />
            <Select
              label="输出格式"
              options={OUTPUT_OPTS}
              value={tplForm.output_format}
              disabled={!canWrite}
              onChange={(e) => setTplForm({ ...tplForm, output_format: e.target.value })}
            />
          </div>
          <div className="hx-tts-range-grid">
            <RangeField
              label="Stability"
              value={tplForm.stability ?? 0.5}
              min={0}
              max={1}
              step={0.05}
              disabled={!canWrite}
              onChange={(v) => setTplForm({ ...tplForm, stability: v })}
            />
            <RangeField
              label="Similarity Boost"
              value={tplForm.similarity_boost ?? 0.75}
              min={0}
              max={1}
              step={0.05}
              disabled={!canWrite}
              onChange={(v) => setTplForm({ ...tplForm, similarity_boost: v })}
            />
            <RangeField
              label="Style"
              value={tplForm.style ?? 0}
              min={0}
              max={1}
              step={0.05}
              disabled={!canWrite}
              onChange={(v) => setTplForm({ ...tplForm, style: v })}
            />
            <RangeField
              label="Speed"
              value={tplForm.speed ?? 1}
              min={0.5}
              max={2}
              step={0.05}
              disabled={!canWrite}
              onChange={(v) => setTplForm({ ...tplForm, speed: v })}
            />
          </div>
          <Input
            label="备注"
            value={tplForm.remark ?? ""}
            disabled={!canWrite}
            onChange={(e) => setTplForm({ ...tplForm, remark: e.target.value })}
          />
          {!editingTpl?.is_voice_clone && (
            <Switch
              checked={tplForm.enabled !== false}
              disabled={!canWrite}
              onChange={(checked) => setTplForm({ ...tplForm, enabled: checked })}
              label="启用模板"
            />
          )}

          {editingTpl && (
            <Card title="试听 / 测试生成">
              <div className="hx-stack">
                <Alert tone="info">
                  Admin
                  可对任意模板（含未启用、待审核声纹、他人专属）生成试听。试听仅在管理端生效，不会让桌面端使用该模板；桌面端仍需启用并完成账号绑定（或个人声纹归属）。
                </Alert>
                {!editingTpl.enabled && (
                  <Alert tone="warning">
                    当前模板未启用：可在此试听，但桌面端无法选用，直至启用（并按规则绑定账号）。
                  </Alert>
                )}
                <Textarea
                  label="测试文本"
                  value={testText}
                  disabled={!canWrite}
                  onChange={(e) => setTestText(e.target.value)}
                  rows={3}
                />
                {testError && <Alert tone="danger">{testError}</Alert>}
                {canWrite && (
                  <Button variant="secondary" loading={testLoading} onClick={() => void runTest()}>
                    生成并试听
                  </Button>
                )}
                {testAudioUrl && (
                  <div className="hx-stack">
                    <span className="hx-page-sub">
                      试听音频（时长 {formatAudioDuration(testDuration)}）
                    </span>
                    <audio
                      key={testAudioUrl}
                      controls
                      autoPlay
                      preload="metadata"
                      src={testAudioUrl}
                      className="hx-tts-audio"
                      onError={() =>
                        setTestError(
                          "音频无法播放：请确认后端已部署 /api/tts/preview 接口，或重新点击「生成并试听」。"
                        )
                      }
                    />
                  </div>
                )}
              </div>
            </Card>
          )}
        </div>
      </Modal>

      <Modal
        open={bindModalOpen}
        title={
          bindTemplate
            ? `绑定账号 · ${bindTemplate.template_name}`
            : "绑定账号"
        }
        onClose={() => setBindModalOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setBindModalOpen(false)}>
              取消
            </Button>
            {canWrite && !(bindTemplate?.is_voice_clone && !bindTemplate.enabled) && (
              <Button
                variant="primary"
                loading={bindSaving}
                onClick={() => void saveBindAccounts()}
              >
                保存绑定
              </Button>
            )}
          </>
        }
      >
        <div className="hx-stack">
          {bindTemplate?.is_voice_clone && !bindTemplate.enabled ? (
            <Alert tone="warning">
              该模板尚未审核启用，暂不可绑定客服账号。请先返回列表点击「审核启用」。
            </Alert>
          ) : bindTemplate?.is_voice_clone ? (
            <Alert tone="info">
              勾选允许使用该录制专属模板的客服账号（可多选）。未绑定的 Agent 在前端看不到此模板。
            </Alert>
          ) : (
            <Alert tone="info">
              勾选允许使用该模板的客服账号。未绑定的 Agent 账号在前端看不到此模板。
            </Alert>
          )}
          {(data?.accounts ?? []).map((acc) => (
            <label key={acc.account_id} className="hx-tts-bind-row">
              <input
                type="checkbox"
                checked={bindSelected.has(acc.account_id)}
                disabled={!canWrite || Boolean(bindTemplate?.is_voice_clone && !bindTemplate.enabled)}
                onChange={() => {
                  setBindSelected((prev) => {
                    const next = new Set(prev);
                    if (next.has(acc.account_id)) next.delete(acc.account_id);
                    else next.add(acc.account_id);
                    return next;
                  });
                }}
              />
              <span>
                <b>{acc.account_name}</b>
                <Badge tone="neutral">{acc.account_role}</Badge>
              </span>
            </label>
          ))}
        </div>
      </Modal>

      <Modal
        open={deleteConfirm !== null}
        title={deleteConfirm?.kind === "api-key" ? "删除 API Key" : "删除语音模板"}
        onClose={() => !deleteConfirming && setDeleteConfirm(null)}
        footer={
          <>
            <Button
              variant="ghost"
              disabled={deleteConfirming}
              onClick={() => setDeleteConfirm(null)}
            >
              取消
            </Button>
            <Button
              variant="danger"
              loading={deleteConfirming}
              onClick={() => void confirmDelete()}
            >
              确认删除
            </Button>
          </>
        }
      >
        <div className="hx-stack">
          {deleteConfirm?.kind === "api-key" && (
            <>
              <Alert tone="warning">
                删除后，关联该 Key 的语音模板将无法继续合成，此操作不可恢复。
              </Alert>
              <p>
                确定删除 API Key <b>{deleteConfirm.name}</b>（<code>{deleteConfirm.masked}</code>
                ）吗？
              </p>
            </>
          )}
          {deleteConfirm?.kind === "template" && (
            <>
              <Alert tone="warning">
                {deleteConfirm.isVoiceClone
                  ? "将删除录制专属模板及其绑定关系；ElevenLabs 上的克隆人声需自行在官方控制台清理。"
                  : "删除后，已绑定该模板的账号将无法继续使用，此操作不可恢复。"}
              </Alert>
              <p>
                确定删除语音模板
                <b>{deleteConfirm.name}</b> 吗？
              </p>
            </>
          )}
        </div>
      </Modal>

      <TtsVoiceRecordModal
        open={voiceRecordOpen}
        apiKeys={data?.apiKeys ?? []}
        onClose={() => setVoiceRecordOpen(false)}
        onCompleted={() => {
          setActionSuccess("录制已提交，待审核启用后方可绑定客服账号。");
          reload();
        }}
      />
    </div>
  );
}
