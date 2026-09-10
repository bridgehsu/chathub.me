import { t } from "../../i18n/t";
import { useEffect, useState } from "react";
import { Alert, Button, Modal, Select, Textarea } from "@hx/ui";
import { ApiError } from "../../api/errors";
import { generateTts, listTtsTemplates, type TtsLanguage, type TtsTemplateOption } from "../../api/ttsApi";
import { recordDesktopAudit } from "../../api/auditApi";
import { translateReceived } from "../../api/translationApi";
import {
  displayLang,
  langsEquivalent,
  looksLikeTargetLanguage,
  normalizeLangCode,
  ttsLanguageToTranslateTarget
} from "../../api/translationLang";
import { loadDesktopTranslationPolicy, resolveDesktopTranslationPolicy } from "../../api/translationPolicy";
import { apiClient } from "../../api/apiClient";

const LANGUAGE_OPTS = [
  { value: "zh", label: t("中文") },
  { value: "en", label: t("英文") }
];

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
const PHASE_LABELS: Record<ProgressPhase, string> = {
  idle: "",
  clearing: t("正在清空输入框…"),
  synthesizing: t("正在合成语音…"),
  downloading: t("正在下载音频…"),
  converting: t("正在转换语音格式…"),
  sending: t("正在发送…"),
  sending_fallback: t("正在自动发送音频…"),
  done: t("完成")
};

/** 英文模板：译文若含汉字则禁止合成发送。 */
function containsChineseChars(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(String(text || ""));
}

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
  const [step, setStep] = useState<Step>("compose");
  const [translating, setTranslating] = useState(false);
  const [translatedText, setTranslatedText] = useState("");
  const [sameLang, setSameLang] = useState(false);
  const [detectedLang, setDetectedLang] = useState<string | null>(null);
  const [didTranslateApi, setDidTranslateApi] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState<ProgressPhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  /** 发送/生成成功：停在结果页等用户点「完成」，避免 0.9s 闪关后立刻露出 TG */
  const [successDone, setSuccessDone] = useState(false);

  useEffect(() => {
    if (!open) return;
    setText(initialText);
    setError(null);
    setNotice(null);
    setPreviewUrl(null);
    setProgress(0);
    setPhase("idle");
    setStep("compose");
    setTranslatedText("");
    setSameLang(false);
    setDetectedLang(null);
    setDidTranslateApi(false);
    setTranslating(false);
    setSuccessDone(false);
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
        setError(e instanceof ApiError ? e.message : t("加载模板失败"));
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
  const isEnglishTemplate = normalizeLangCode(language) === "en";
  const translationHasChinese = isEnglishTemplate && containsChineseChars(translatedText);
  const translationBlockedReason = translationHasChinese
    ? t("英文模板的译文不能包含中文，请修改译文或返回修改原文后再次翻译。")
    : null;

  useEffect(() => {
    if (selectedTemplate) setLanguage(selectedTemplate.language);
  }, [selectedTemplate?.id]);

  const readFromWhatsApp = async () => {
    const bridge = window.hx?.wa;
    if (!bridge?.readComposeText) {
      setError(t("当前环境无法读取 WhatsApp 输入框"));
      return;
    }
    setError(null);
    const res = await bridge.readComposeText();
    if (!res.ok || !res.text) {
      setError(res.reason ?? res.error ?? t("WhatsApp 输入框为空或读取失败"));
      return;
    }
    setText(res.text);
  };

  const validateCompose = (source = text): string | null => {
    const trimmed = source.trim();
    if (!trimmed) return t("请输入要转换的文字");
    if (!templateId) return t("请选择语音模板");
    if (!backendOnline) return t("后端不可用，无法生成语音");
    if (selectedTemplate && language !== selectedTemplate.language) {
      return `语言需与模板一致（${selectedTemplate.language === "zh" ? t("中文") : t("英文")}）`;
    }
    return null;
  };

  /** 合成并发送：使用已确认文本（译文或原文） */
  const runSynthesizeAndSend = async (speechText: string) => {
    const trimmed = speechText.trim();
    if (!trimmed) {
      setError(t("没有可合成的文本"));
      return;
    }
    if (isEnglishTemplate && containsChineseChars(trimmed)) {
      setError(t("英文模板的译文不能包含中文，不允许转换语音发送。"));
      return;
    }

    // DLP：译文视作出站草稿 — 最近10数字 + 关键词/敏感规则
    try {
      const preflight = await window.hx?.tts?.preflightSpeechText?.({
        text: trimmed,
        platform
      });
      if (preflight?.blocked) {
        const reason = String(preflight.reason || preflight.error || "");
        if (reason === "recent10_send_blocked" || reason === "recent_session_locked") {
          setError(
            preflight.locked
              ? t("译文与最近聊天数字已超阈值，会话已锁定，不允许转换语音发送。")
              : t("译文与最近聊天数字已超阈值，已阻止语音发送。")
          );
        } else if (reason === "policy_level1_lock" || reason === "policy_session_locked") {
          setError(t("译文命中敏感规则，会话已锁定，不允许转换语音发送。"));
        } else if (reason === "policy_level2_block_tts" || reason === "builtin_sensitive_blocked") {
          setError(t("译文命中敏感规则（关键词/敏感类型），不允许转换语音发送。"));
        } else {
          setError(t("安全规则已拦截，不允许转换语音发送。"));
        }
        return;
      }
      if (preflight?.alerted) {
        setNotice(t("译文已触发三级报警（已放行合成）；请注意合规。"));
      }
    } catch {
      /* 预检失败不阻断合成，与译发路径「未就绪不拦」一致；主进程侧失败会返回 blocked */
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
        setError(t("语音生成失败：未返回音频地址"));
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
          translated_before_tts: true,
          did_translate_api: didTranslateApi,
          same_lang_skip: sameLang,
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
              ? t("语音已生成并自动发送到 Telegram（语音消息，可即时播放）。")
              : t("语音已生成并已发送到 Telegram（附件兜底；若未发出请在聊天窗口确认）。"))
            : (mode === "voice_note"
              ? t("语音已生成并自动发送到 WhatsApp（语音消息，可即时播放）。")
              : t("语音已生成并已发送到 WhatsApp（附件兜底；若未发出请在聊天窗口确认）。"))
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
            ? `语音已附加到 Telegram，但未能自动发送（${sendRes.reason ?? t("等待发送按钮")}）。请在聊天窗口确认发送。`
            : `语音已附加到 WhatsApp，但未能自动点击发送（${sendRes.reason ?? t("等待发送按钮")}）。请在聊天窗口确认发送音频，勿发送输入框文字。`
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
            ? t("语音已生成，但下载音频失败（请确认后端地址含端口，如 http://127.0.0.1:4000）。")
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
      const msg = e instanceof ApiError ? `${e.message}${e.reasonCode ? ` (${e.reasonCode})` : ""}` : t("生成失败");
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

  /**
   * 强制检定：同源语言跳过 API 直进确认页；异语先译再确认。
   * `fromConfirm`：确认页改原文后再次翻译。
   */
  const handleTranslatePreview = async (opts?: { fromConfirm?: boolean }) => {
    const sourceText = text;
    const invalid = validateCompose(sourceText);
    if (invalid) {
      setError(invalid);
      return;
    }
    const trimmed = sourceText.trim();
    setTranslating(true);
    setError(null);
    setNotice(null);
    if (!opts?.fromConfirm) {
      setTranslatedText("");
      setSameLang(false);
      setDetectedLang(null);
      setDidTranslateApi(false);
    }
    try {
      const loaded = await loadDesktopTranslationPolicy(apiClient);
      const policy = resolveDesktopTranslationPolicy(loaded.policy, {
        source_lang: "auto",
        target_lang: translateTarget
      });

      const alreadyTarget = looksLikeTargetLanguage(trimmed, translateTarget);
      if (!policy.translation_allowed && !alreadyTarget) {
        setError(policy.quota_exceeded ? t("翻译配额已用尽") : t("当前策略不允许翻译"));
        return;
      }

      // 同源：无需翻译，直接进入确认页（用户仍可改原文再译）
      if (alreadyTarget) {
        setSameLang(true);
        setTranslatedText(trimmed);
        setDetectedLang(translateTarget);
        setDidTranslateApi(false);
        setStep("confirm");
        setNotice(
          `正文已是${displayLang(translateTarget)}，与模板语言一致，已跳过翻译。可直接确认合成，或修改原文后再次翻译。`
        );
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
      const nextTranslated = same ? trimmed : result.translated_text;
      setSameLang(same);
      setDetectedLang(result.detected_source_lang);
      setTranslatedText(nextTranslated);
      setDidTranslateApi(!same);
      setStep("confirm");
      if (same) {
        setNotice(`检测为${displayLang(result.detected_source_lang || translateTarget)}，与模板语言一致，已跳过翻译。`);
      } else if (isEnglishTemplate && containsChineseChars(nextTranslated)) {
        setError(t("译文仍含中文，英文模板不允许转换语音发送。请修改原文或译文后再次翻译。"));
      } else if (opts?.fromConfirm) {
        setNotice(t("已按修改后的原文重新翻译，请确认译文后再合成。"));
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/UNSAFE|敏感|sensitive/i.test(msg)) {
        setError(t("内容含敏感信息，已拦截，不能翻译合成"));
      } else {
        setError(msg || t("翻译失败"));
      }
    } finally {
      setTranslating(false);
    }
  };

  const handlePrimary = () => {
    if (step === "confirm") {
      if (translationBlockedReason) {
        setError(translationBlockedReason);
        return;
      }
      void runSynthesizeAndSend(translatedText || text);
      return;
    }
    // 强制：先检定/翻译再确认，不可跳过
    void handleTranslatePreview();
  };

  const busy = generating || translating;
  /** 进行中或成功结果页：禁止 Esc/点遮罩/右上角关掉，避免闪一下就露出聊天（对齐 TG） */
  const dismissLocked = busy || successDone;
  const hasTemplates = templates.length > 0;
  const canSubmit = hasTemplates && backendOnline && !busy;
  const confirmReady =
    !!translatedText.trim() && !translationBlockedReason;

  const primaryLabel = (() => {
    if (successDone) return t("完成");
    if (step === "confirm") {
      if (generating) return waMode ? t("生成发送中…") : t("生成中…");
      return waMode ? t("确认生成并发送") : t("确认生成预览");
    }
    if (translating) return t("翻译中…");
    return t("翻译并确认");
  })();

  const modalTitle = successDone
    ? waMode
      ? t("发送完成")
      : t("生成完成")
    : step === "confirm"
      ? t("确认翻译后合成语音")
      : t("文字转语音");

  return (
    <Modal
      open={open}
      title={modalTitle}
      onClose={dismissLocked ? () => undefined : onClose}
      hideCloseButton={dismissLocked}
      footer={(
        successDone ? (
          <Button variant="primary" onClick={onClose}>
            {t("完成")}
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
                {t("返回修改")}
              </Button>
            ) : (
              <Button variant="ghost" onClick={onClose} disabled={busy}>{t("取消")}</Button>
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
                  <span>{PHASE_LABELS.done || t("完成")}</span>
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
                <span className="hx-page-sub">{t("生成预览")}</span>
                <audio controls src={previewUrl} className="hx-tts-audio" />
              </div>
            )}
            <Alert tone="info">{t("点击「完成」关闭后将返回聊天窗口。")}</Alert>
          </>
        ) : (
          <>
            {!backendOnline && <Alert tone="warning">{t("后端离线，无法生成语音。")}</Alert>}
            {!waMode && open && step === "compose" && (
              <Alert tone="info">当前为 mock 模式，仅可生成预览，不会发送到 {platform === "telegram" ? "Telegram" : "WhatsApp"}。</Alert>
            )}
            {waMode && step === "compose" && (
              <Alert tone="info">
                {platform === "telegram"
                  ? t("将强制检定并翻译为模板语言后，确认译文再合成并发送到 Telegram。")
                  : t("将强制检定并翻译为模板语言后，确认译文再合成并发送到 WhatsApp。")}
                {isEnglishTemplate
                  ? t(" 英文模板：译文不能含中文。")
                  : t(" 中文模板：译文语言不限。")}
                {t(" 同源语言可跳过翻译，直接确认合成。")}
              </Alert>
            )}
            {!loadingTemplates && !hasTemplates && (
              <Alert tone="warning">{t("暂无可用 TTS 模板。请联系管理员在后台配置并绑定您的账号。")}</Alert>
            )}

            {step === "compose" && (
              <>
                <Select
                  label={t("语音模板")}
                  options={templates.map((tpl) => ({
                    value: tpl.id,
                    label: `${tpl.template_name} · ${tpl.voice_name}${tpl.is_personal ? t("（专属）") : ""} (${tpl.language === "zh" ? t("中文") : t("英文")})`
                  }))}
                  value={templateId}
                  disabled={!hasTemplates || busy}
                  onChange={(e) => setTemplateId(e.target.value)}
                />

                <Select
                  label={t("语言")}
                  options={LANGUAGE_OPTS}
                  value={language}
                  disabled={!hasTemplates || busy || Boolean(selectedTemplate)}
                  onChange={(e) => setLanguage(e.target.value as TtsLanguage)}
                />

                <Textarea
                  label={t("待转换文本")}
                  value={text}
                  rows={4}
                  disabled={busy}
                  onChange={(e) => setText(e.target.value)}
                  placeholder={t("输入或从 WhatsApp 输入框读取文字…")}
                />

                {waMode && (
                  <Button variant="secondary" disabled={busy} onClick={() => void readFromWhatsApp()}>
                    {t("从 WhatsApp 输入框读取")}
                  </Button>
                )}
              </>
            )}

            {step === "confirm" && (
              <>
                <div className="hx-row" style={{ gap: "var(--hx-space-2)", flexWrap: "wrap" }}>
                  <span className="hx-lang-pill">模板语言：{displayLang(translateTarget)}</span>
                  {detectedLang ? <span className="hx-lang-pill">检测源语：{displayLang(detectedLang)}</span> : null}
                  {sameLang ? <span className="hx-lang-pill">{t("已是目标语言，跳过翻译")}</span> : null}
                </div>
                <Textarea
                  label={t("原文（可修改；修改后请点「再次翻译」）")}
                  value={text}
                  rows={3}
                  disabled={busy}
                  onChange={(e) => {
                    setText(e.target.value);
                    setError(null);
                  }}
                />
                <div className="hx-row" style={{ gap: "var(--hx-space-2)", flexWrap: "wrap" }}>
                  <Button
                    variant="secondary"
                    loading={translating}
                    disabled={busy || !text.trim()}
                    onClick={() => void handleTranslatePreview({ fromConfirm: true })}
                  >
                    {t("再次翻译")}
                  </Button>
                </div>
                <Textarea
                  label={
                    sameLang
                      ? t("将合成文本（原文）")
                      : `译文（目标：${displayLang(translateTarget)}）— 可微调后再确认`
                  }
                  value={translatedText}
                  rows={4}
                  disabled={busy}
                  onChange={(e) => {
                    setTranslatedText(e.target.value);
                    setError(null);
                  }}
                />
                {translationBlockedReason && (
                  <Alert tone="danger">{translationBlockedReason}</Alert>
                )}
                <Alert tone="info">
                  {isEnglishTemplate
                    ? t("英文模板：译文不得含中文，否则不允许转换语音发送。")
                    : t("中文/其他语言模板：译文语言不限。")}
                  {t(" 确认后会按出站规则检定译文（最近10条数字、关键词等），再调用语音合成")}
                  {waMode ? `并发送到 ${platform === "telegram" ? "Telegram" : "WhatsApp"}` : ""}
                  ；敏感内容会被拦截。
                </Alert>
              </>
            )}

            {(generating || phase === "done") && progress > 0 && (
              <div className="hx-tts-progress" aria-live="polite">
                <div className="hx-tts-progress__label">
                  <span>{PHASE_LABELS[phase] || t("处理中…")}</span>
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
                <span className="hx-page-sub">{t("生成预览")}</span>
                <audio controls src={previewUrl} className="hx-tts-audio" />
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
