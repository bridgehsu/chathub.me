import { useEffect, useState } from "react";
import { Alert, Button, Modal, Select, Tabs, Textarea } from "@hx/ui";
import { ApiError } from "../../api/errors";
import { generateTts, listTtsTemplates, type TtsLanguage, type TtsTemplateOption } from "../../api/ttsApi";
import { recordDesktopAudit } from "../../api/auditApi";
import { translateReceived } from "../../api/translationApi";
import {
  displayLang,
  langsEquivalent,
  looksLikeTargetLanguage,
  ttsLanguageToTranslateTarget
} from "../../api/translationLang";
import { loadDesktopTranslationPolicy, resolveDesktopTranslationPolicy } from "../../api/translationPolicy";
import { apiClient } from "../../api/apiClient";
import { TtsVoiceSampleSection } from "./TtsVoiceSampleSection";

const LANGUAGE_OPTS = [
  { value: "zh", label: "中文" },
  { value: "en", label: "英文" }
];

const TTS_TRANSLATE_PREF_KEY = "hx_tts_translate_to_template";

function readTranslatePref(): boolean {
  try {
    const v = localStorage.getItem(TTS_TRANSLATE_PREF_KEY);
    if (v === null) return true;
    return v === "1";
  } catch {
    return true;
  }
}

function saveTranslatePref(on: boolean): void {
  try {
    localStorage.setItem(TTS_TRANSLATE_PREF_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
}

type ProgressPhase =
  | "idle"
  | "clearing"
  | "synthesizing"
  | "downloading"
  | "converting"
  | "sending"
  | "sending_fallback"
  | "done";

type Step = "compose" | "confirm";
type ComposeTab = "speak" | "record";

const PHASE_LABELS: Record<ProgressPhase, string> = {
  idle: "",
  clearing: "正在清空输入框…",
  synthesizing: "正在合成语音…",
  downloading: "正在下载音频…",
  converting: "正在转换语音格式…",
  sending: "正在发送…",
  sending_fallback: "正在自动发送音频…",
  done: "完成"
};

function resolveTtsPreviewUrl(audioUrl: string): string {
  try {
    const apiBase = (typeof import.meta !== "undefined" ? import.meta.env?.VITE_API_BASE_URL : undefined) as
      | string
      | undefined;
    const base = (apiBase && apiBase.length > 0 ? apiBase : "http://127.0.0.1:4000/api").replace(/\/+$/, "");
    const target = new URL(audioUrl, base.startsWith("/") ? "http://localhost" : `${base}/`);
    const preview = target.pathname.match(/\/(?:api\/)?tts\/preview\/([^/]+)\/?$/);
    if (preview) {
      return base.startsWith("/")
        ? `/api/tts/preview/${preview[1]}`
        : `${base}/tts/preview/${preview[1]}`;
    }
    const backend = new URL(base.startsWith("/") ? "http://localhost/" : `${base}/`);
    const sameHost = target.hostname === backend.hostname
      || (target.hostname === "localhost" && backend.hostname === "127.0.0.1")
      || (target.hostname === "127.0.0.1" && backend.hostname === "localhost");
    if (sameHost && target.pathname.startsWith("/media/") && !target.port && backend.port) {
      target.port = backend.port;
      return target.toString();
    }
  } catch {
    /* ignore */
  }
  return audioUrl;
}

export interface TtsGenerateModalProps {
  open: boolean;
  accountEnvId: string;
  waMode: boolean;
  platform?: "whatsapp" | "telegram";
  backendOnline: boolean;
  initialText?: string;
  presetTemplateId?: string;
  onClose: () => void;
}

export function TtsGenerateModal({
  open,
  accountEnvId,
  waMode,
  platform = "whatsapp",
  backendOnline,
  initialText = "",
  presetTemplateId,
  onClose
}: TtsGenerateModalProps) {
  const [templates, setTemplates] = useState<TtsTemplateOption[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [templateId, setTemplateId] = useState("");
  const [language, setLanguage] = useState<TtsLanguage>("zh");
  const [text, setText] = useState(initialText);
  const [translateToTemplate, setTranslateToTemplate] = useState(readTranslatePref);
  const [step, setStep] = useState<Step>("compose");
  const [composeTab, setComposeTab] = useState<ComposeTab>("speak");
  const [translating, setTranslating] = useState(false);
  const [translatedText, setTranslatedText] = useState("");
  const [sameLang, setSameLang] = useState(false);
  const [detectedLang, setDetectedLang] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState<ProgressPhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  /** 发送/生成成功：停在结果页等用户点「完成」，避免 0.9s 闪关后立刻露出 TG */
  const [successDone, setSuccessDone] = useState(false);

  const reloadTemplates = async (preferredId?: string) => {
    setLoadingTemplates(true);
    try {
      const items = await listTtsTemplates();
      setTemplates(items);
      const preferred =
        preferredId && items.some((t) => t.id === preferredId)
          ? preferredId
          : templateId && items.some((t) => t.id === templateId)
            ? templateId
            : items[0]?.id;
      if (preferred) {
        const picked = items.find((t) => t.id === preferred)!;
        setTemplateId(picked.id);
        setLanguage(picked.language);
      } else {
        setTemplateId("");
      }
    } catch (e) {
      setTemplates([]);
      setError(e instanceof ApiError ? e.message : "加载模板失败");
    } finally {
      setLoadingTemplates(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setText(initialText);
    setError(null);
    setNotice(null);
    setPreviewUrl(null);
    setProgress(0);
    setPhase("idle");
    setStep("compose");
    setComposeTab("speak");
    setTranslatedText("");
    setSameLang(false);
    setDetectedLang(null);
    setTranslating(false);
    setSuccessDone(false);
    setTranslateToTemplate(readTranslatePref());
    setLoadingTemplates(true);
    void listTtsTemplates()
      .then((items) => {
        setTemplates(items);
        const preferred = presetTemplateId && items.some((t) => t.id === presetTemplateId)
          ? presetTemplateId
          : items[0]?.id;
        if (preferred) {
          const picked = items.find((t) => t.id === preferred)!;
          setTemplateId(picked.id);
          setLanguage(picked.language);
        } else {
          setTemplateId("");
        }
      })
      .catch((e) => {
        setTemplates([]);
        setError(e instanceof ApiError ? e.message : "加载模板失败");
      })
      .finally(() => setLoadingTemplates(false));
  }, [open, initialText, presetTemplateId]);

  useEffect(() => {
    if (!open || !generating) return;
    const unsub = window.hx?.tts?.onProgress?.((p) => {
      if (typeof p.percent === "number") setProgress(Math.max(0, Math.min(100, p.percent)));
      if (p.phase && p.phase in PHASE_LABELS) setPhase(p.phase as ProgressPhase);
    });
    return () => { unsub?.(); };
  }, [open, generating]);

  const selectedTemplate = templates.find((t) => t.id === templateId) ?? null;
  const translateTarget = ttsLanguageToTranslateTarget(language);

  useEffect(() => {
    if (selectedTemplate) setLanguage(selectedTemplate.language);
  }, [selectedTemplate?.id]);

  const readFromWhatsApp = async () => {
    const bridge = window.hx?.wa;
    if (!bridge?.readComposeText) {
      setError("当前环境无法读取 WhatsApp 输入框");
      return;
    }
    setError(null);
    const res = await bridge.readComposeText();
    if (!res.ok || !res.text) {
      setError(res.reason ?? res.error ?? "WhatsApp 输入框为空或读取失败");
      return;
    }
    setText(res.text);
  };

  const validateCompose = (): string | null => {
    const trimmed = text.trim();
    if (!trimmed) return "请输入要转换的文字";
    if (!templateId) return "请选择语音模板";
    if (!backendOnline) return "后端不可用，无法生成语音";
    if (selectedTemplate && language !== selectedTemplate.language) {
      return `语言需与模板一致（${selectedTemplate.language === "zh" ? "中文" : "英文"}）`;
    }
    return null;
  };

  /** 合成并发送：使用已确认文本（译文或原文） */
  const runSynthesizeAndSend = async (speechText: string) => {
    const trimmed = speechText.trim();
    if (!trimmed) {
      setError("没有可合成的文本");
      return;
    }

    setGenerating(true);
    setError(null);
    setNotice(null);
    setPreviewUrl(null);
    setProgress(5);
    setPhase(waMode ? "clearing" : "synthesizing");
    try {
      if (waMode && window.hx?.wa?.clearComposeText) {
        await window.hx.wa.clearComposeText();
        setProgress(12);
      }

      setPhase("synthesizing");
      setProgress(20);
      const result = await generateTts({
        templateId,
        language,
        text: trimmed,
        chatId: accountEnvId,
        autoSend: true
      });

      if (!result.audioUrl) {
        setError("语音生成失败：未返回音频地址");
        return;
      }

      const preview = resolveTtsPreviewUrl(result.audioUrl);
      setPreviewUrl(preview);
      setProgress(50);
      await recordDesktopAudit({
        action_type: "TTS_GENERATE_SUCCESS",
        metadata: {
          account_env_id: accountEnvId,
          template_id: templateId,
          language,
          duration: result.duration,
          file_size: result.size,
          translated_before_tts: translateToTemplate,
          no_chat_text_logged: true
        }
      });

      const platformLabel = platform === "telegram" ? "Telegram" : "WhatsApp";
      if (!waMode) {
        setProgress(100);
        setPhase("done");
        setNotice(`语音已生成（mock 模式不发送到 ${platformLabel}）。`);
        setSuccessDone(true);
        return;
      }

      const ttsBridge = window.hx?.tts;
      const sendAudio =
        platform === "telegram" ? ttsBridge?.sendAudioToTelegram : ttsBridge?.sendAudioToWhatsApp;
      if (!sendAudio) {
        setNotice(`语音已生成，但当前环境无法发送到 ${platformLabel}。`);
        setSuccessDone(true);
        return;
      }

      setPhase("sending");
      setProgress(55);
      const sendRes = await sendAudio({
        audio_url: preview,
        account_env_id: accountEnvId,
        clear_compose: true
      });

      if (sendRes.sent) {
        setProgress(100);
        setPhase("done");
        const mode = sendRes.send_mode ?? "voice_note";
        setNotice(
          platform === "telegram"
            ? (mode === "voice_note"
              ? "语音已生成并自动发送到 Telegram（语音消息，可即时播放）。"
              : "语音已生成并已发送到 Telegram（附件兜底；若未发出请在聊天窗口确认）。")
            : (mode === "voice_note"
              ? "语音已生成并自动发送到 WhatsApp（语音消息，可即时播放）。"
              : "语音已生成并已发送到 WhatsApp（附件兜底；若未发出请在聊天窗口确认）。")
        );
        setSuccessDone(true);
        await recordDesktopAudit({
          action_type: "TTS_AUDIO_SENT",
          metadata: {
            account_env_id: accountEnvId,
            template_id: templateId,
            sent_to_platform: true,
            send_mode: mode,
            platform,
            no_chat_text_logged: true
          }
        });
      } else if (sendRes.attached) {
        setProgress(95);
        setError(
          platform === "telegram"
            ? `语音已附加到 Telegram，但未能自动发送（${sendRes.reason ?? "等待发送按钮"}）。请在聊天窗口确认发送。`
            : `语音已附加到 WhatsApp，但未能自动点击发送（${sendRes.reason ?? "等待发送按钮"}）。请在聊天窗口确认发送音频，勿发送输入框文字。`
        );
        await recordDesktopAudit({
          action_type: "TTS_SEND_FAILED",
          metadata: {
            account_env_id: accountEnvId,
            template_id: templateId,
            error_code: "attach_only",
            no_chat_text_logged: true
          }
        });
      } else {
        setError(
          sendRes.error === "audio_download_failed"
            ? "语音已生成，但下载音频失败（请确认后端地址含端口，如 http://127.0.0.1:4000）。"
            : (sendRes.error ?? sendRes.reason ?? `语音已生成，但发送到 ${platformLabel} 失败`)
        );
        await recordDesktopAudit({
          action_type: "TTS_SEND_FAILED",
          metadata: {
            account_env_id: accountEnvId,
            template_id: templateId,
            error_code: sendRes.error ?? sendRes.reason ?? "send_failed",
            no_chat_text_logged: true
          }
        });
      }
    } catch (e) {
      const msg = e instanceof ApiError ? `${e.message}${e.reasonCode ? ` (${e.reasonCode})` : ""}` : "生成失败";
      setError(msg);
      await recordDesktopAudit({
        action_type: "TTS_GENERATE_FAILED",
        metadata: {
          account_env_id: accountEnvId,
          template_id: templateId,
          error_code: e instanceof ApiError ? (e.reasonCode ?? e.code) : "unknown",
          no_chat_text_logged: true
        }
      });
    } finally {
      setGenerating(false);
    }
  };

  const handleTranslatePreview = async () => {
    const invalid = validateCompose();
    if (invalid) {
      setError(invalid);
      return;
    }
    const trimmed = text.trim();
    setTranslating(true);
    setError(null);
    setNotice(null);
    setTranslatedText("");
    setSameLang(false);
    setDetectedLang(null);
    try {
      const loaded = await loadDesktopTranslationPolicy(apiClient);
      // TTS 按「正文 → 模板语言」翻译，源语始终 auto 检测，不沿用全局源语设置（否则源语=目标语时会误跳过）
      const policy = resolveDesktopTranslationPolicy(loaded.policy, {
        source_lang: "auto",
        target_lang: translateTarget
      });

      const alreadyTarget = looksLikeTargetLanguage(trimmed, translateTarget);
      if (!policy.translation_allowed && !alreadyTarget) {
        setError(policy.quota_exceeded ? "翻译配额已用尽" : "当前策略不允许翻译");
        return;
      }

      // 仅当正文本身已像模板语言时跳过；不以全局 source_lang 为准
      if (alreadyTarget) {
        setSameLang(true);
        setTranslatedText(trimmed);
        setDetectedLang(translateTarget);
        setStep("confirm");
        setNotice(`正文已是${displayLang(translateTarget)}，与模板语言一致，无需翻译。若要译成该语言再合成，请输入其它语言的原文。`);
        return;
      }

      const result = await translateReceived({
        redacted_text: trimmed,
        target_lang: translateTarget,
        source_lang: "auto",
        fallback_provider: policy.fallback_provider,
        retry_count_limit: policy.retry_limit,
        direction: "outbound_preview",
        platform: "whatsapp",
        account_env_id: accountEnvId
      });
      const same = langsEquivalent(result.detected_source_lang, translateTarget);
      setSameLang(same);
      setDetectedLang(result.detected_source_lang);
      setTranslatedText(same ? trimmed : result.translated_text);
      setStep("confirm");
      if (same) {
        setNotice(`检测为${displayLang(result.detected_source_lang || translateTarget)}，与模板语言一致，已跳过翻译。`);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/UNSAFE|敏感|sensitive/i.test(msg)) {
        setError("内容含敏感信息，已拦截，不能翻译合成");
      } else {
        setError(msg || "翻译失败");
      }
    } finally {
      setTranslating(false);
    }
  };

  const handlePrimary = () => {
    if (step === "confirm") {
      void runSynthesizeAndSend(translatedText || text);
      return;
    }
    if (translateToTemplate) {
      void handleTranslatePreview();
      return;
    }
    void runSynthesizeAndSend(text);
  };

  const busy = generating || translating;
  /** 进行中或成功结果页：禁止 Esc/点遮罩/右上角关掉，避免闪一下就露出聊天（对齐 TG） */
  const dismissLocked = busy || successDone;
  const hasTemplates = templates.length > 0;
  const canSubmit = hasTemplates && backendOnline && !busy;
  const confirmReady = !!translatedText.trim() && !error;

  const primaryLabel = (() => {
    if (successDone) return "完成";
    if (step === "confirm") {
      if (generating) return waMode ? "生成发送中…" : "生成中…";
      return waMode ? "确认生成并发送" : "确认生成预览";
    }
    if (translating) return "翻译中…";
    if (translateToTemplate) return "翻译并预览";
    return waMode ? "生成并发送" : "生成预览";
  })();

  const modalTitle = successDone
    ? waMode
      ? "发送完成"
      : "生成完成"
    : step === "confirm"
      ? "确认翻译后合成语音"
      : "文字转语音";

  return (
    <Modal
      open={open}
      title={modalTitle}
      onClose={dismissLocked ? () => undefined : onClose}
      hideCloseButton={dismissLocked}
      footer={(
        successDone ? (
          <Button variant="primary" onClick={onClose}>
            完成
          </Button>
        ) : (
          <>
            {step === "confirm" ? (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setStep("compose");
                  setError(null);
                  setNotice(null);
                }}
              >
                返回修改
              </Button>
            ) : (
              <Button variant="ghost" onClick={onClose} disabled={busy}>取消</Button>
            )}
            <Button
              variant="primary"
              loading={busy}
              disabled={step === "confirm" ? !canSubmit || !confirmReady : !canSubmit}
              onClick={handlePrimary}
            >
              {primaryLabel}
            </Button>
          </>
        )
      )}
    >
      <div className="hx-stack">
        {successDone ? (
          <>
            {(phase === "done" || progress > 0) && (
              <div className="hx-tts-progress" aria-live="polite">
                <div className="hx-tts-progress__label">
                  <span>{PHASE_LABELS.done || "完成"}</span>
                  <span>100%</span>
                </div>
                <div className="hx-tts-progress__track">
                  <div className="hx-tts-progress__bar" style={{ width: "100%" }} />
                </div>
              </div>
            )}
            {notice && <Alert tone="info">{notice}</Alert>}
            {previewUrl && !waMode && (
              <div className="hx-stack">
                <span className="hx-page-sub">生成预览</span>
                <audio controls src={previewUrl} className="hx-tts-audio" />
              </div>
            )}
            <Alert tone="info">点击「完成」关闭后将返回聊天窗口。</Alert>
          </>
        ) : (
          <>
            {!backendOnline && <Alert tone="warning">后端离线，无法生成语音。</Alert>}
            {!waMode && open && step === "compose" && (
              <Alert tone="info">当前为 mock 模式，仅可生成预览，不会发送到 {platform === "telegram" ? "Telegram" : "WhatsApp"}。</Alert>
            )}
            {waMode && step === "compose" && (
              <Alert tone="info">
                {platform === "telegram"
                  ? "将生成语音并自动发送为 Telegram 语音消息（可即时播放）。开启「先翻译」时，须确认译文后才会合成发送。"
                  : "将生成语音并自动发送为 WhatsApp 语音消息。开启「先翻译」时，须确认译文后才会合成发送。"}
              </Alert>
            )}
            {!loadingTemplates && !hasTemplates && (
              <Alert tone="warning">暂无可用 TTS 模板。请联系管理员在后台配置并绑定您的账号。</Alert>
            )}

            {step === "compose" && (
              <>
                <Tabs
                  items={[
                    { key: "speak", label: "合成语音" },
                    { key: "record", label: "录制我的声音" }
                  ]}
                  value={composeTab}
                  onChange={(key) => setComposeTab(key as ComposeTab)}
                />

                {composeTab === "record" ? (
                  <TtsVoiceSampleSection
                    accountEnvId={accountEnvId}
                    backendOnline={backendOnline}
                    onCompleted={(templateIdCreated) => {
                      void reloadTemplates(templateIdCreated);
                      setComposeTab("speak");
                    }}
                  />
                ) : (
                  <>
                <Select
                  label="语音模板"
                  options={templates.map((t) => ({
                    value: t.id,
                    label: `${t.template_name} · ${t.voice_name}${t.is_personal ? "（专属）" : ""} (${t.language === "zh" ? "中文" : "英文"})`
                  }))}
                  value={templateId}
                  disabled={!hasTemplates || busy}
                  onChange={(e) => setTemplateId(e.target.value)}
                />

                <Select
                  label="语言"
                  options={LANGUAGE_OPTS}
                  value={language}
                  disabled={!hasTemplates || busy || Boolean(selectedTemplate)}
                  onChange={(e) => setLanguage(e.target.value as TtsLanguage)}
                />

                <label className="hx-tts-consent">
                  <input
                    type="checkbox"
                    checked={translateToTemplate}
                    disabled={busy}
                    onChange={(e) => {
                      const on = e.target.checked;
                      setTranslateToTemplate(on);
                      saveTranslatePref(on);
                    }}
                  />
                  <span>
                    先翻译为模板语言（{language === "zh" ? "中文" : "英文"}）再合成；须确认译文后才能生成/发送
                  </span>
                </label>

                <Textarea
                  label="待转换文本"
                  value={text}
                  rows={4}
                  disabled={busy}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="输入或从 WhatsApp 输入框读取文字…"
                />

                {waMode && (
                  <Button variant="secondary" disabled={busy} onClick={() => void readFromWhatsApp()}>
                    从 WhatsApp 输入框读取
                  </Button>
                )}
                  </>
                )}
              </>
            )}

            {step === "confirm" && (
              <>
                <div className="hx-row" style={{ gap: "var(--hx-space-2)", flexWrap: "wrap" }}>
                  <span className="hx-lang-pill">模板语言：{displayLang(translateTarget)}</span>
                  {detectedLang ? <span className="hx-lang-pill">检测源语：{displayLang(detectedLang)}</span> : null}
                  {sameLang ? <span className="hx-lang-pill">已是目标语言，跳过翻译</span> : null}
                </div>
                <div>
                  <div className="hx-field-label">原文</div>
                  <div className="hx-tts-preview-box">{text.trim() || "（无内容）"}</div>
                </div>
                <Textarea
                  label={sameLang ? "将合成文本（原文）" : `译文（${displayLang(translateTarget)}）— 可微调后再确认`}
                  value={translatedText}
                  rows={4}
                  disabled={busy}
                  onChange={(e) => setTranslatedText(e.target.value)}
                />
                <Alert tone="info">
                  确认后才会调用语音合成{waMode ? `并发送到 ${platform === "telegram" ? "Telegram" : "WhatsApp"}` : ""}；敏感内容会被拦截。
                </Alert>
              </>
            )}

            {(generating || phase === "done") && progress > 0 && (
              <div className="hx-tts-progress" aria-live="polite">
                <div className="hx-tts-progress__label">
                  <span>{PHASE_LABELS[phase] || "处理中…"}</span>
                  <span>{Math.round(progress)}%</span>
                </div>
                <div className="hx-tts-progress__track">
                  <div className="hx-tts-progress__bar" style={{ width: `${Math.max(4, progress)}%` }} />
                </div>
              </div>
            )}

            {error && <Alert tone="danger">{error}</Alert>}
            {notice && <Alert tone="info">{notice}</Alert>}
            {previewUrl && !waMode && (
              <div className="hx-stack">
                <span className="hx-page-sub">生成预览</span>
                <audio controls src={previewUrl} className="hx-tts-audio" />
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
