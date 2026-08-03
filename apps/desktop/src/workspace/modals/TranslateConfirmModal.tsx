import { useEffect, useState } from "react";
import { Modal, Button, SafetyNotice, Alert } from "@hx/ui";
import { translateReceived } from "../../api/translationApi";
import { displayLang, langsEquivalent, looksLikeTargetLanguage } from "../../api/translationLang";
import { readGlobalLanguageSettings } from "../../api/translationSettings";
import { loadDesktopTranslationPolicy, resolveDesktopTranslationPolicy } from "../../api/translationPolicy";
import { apiClient } from "../../api/apiClient";
import { gateTranslatedText, prepareForTranslate } from "../../translation/qualityGate";
import { invalidateRulesCache } from "../../translation/glossaryRules";

export interface TranslateConfirmModalProps {
  open: boolean;
  original: string;
  accountEnvId: string;
  /** 当前平台：决定译发 API 与写回哪一侧 WebContentsView */
  platform?: "whatsapp" | "telegram";
  onCancel: () => void;
  /** 确认发送前调用：用于先露出 IM 视图 */
  onBeforeSend?: () => void;
  onSent: () => void;
}

/**
 * 发送翻译预览：先译后确认发送。
 * 同源语言跳过翻译直接可发原文；敏感内容由后端/本地拒绝且不发送。
 * 黑名单词命中：标记低质量、上报统计，且不可插入输入框/发送译文。
 */
export function TranslateConfirmModal({
  open,
  original,
  accountEnvId,
  platform = "whatsapp",
  onCancel,
  onBeforeSend,
  onSent
}: TranslateConfirmModalProps) {
  const langs = readGlobalLanguageSettings();
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qualityWarning, setQualityWarning] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [translated, setTranslated] = useState("");
  const [sameLang, setSameLang] = useState(false);
  const [detected, setDetected] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setQualityWarning(null);
    setBlocked(false);
    setTranslated("");
    setSameLang(false);
    setDetected(null);

    void (async () => {
      const text = original.trim();
      if (!text) {
        setError("输入框为空，请先输入要发送的内容");
        setLoading(false);
        return;
      }
      try {
        const loaded = await loadDesktopTranslationPolicy(apiClient);
        const policy = resolveDesktopTranslationPolicy(loaded.policy, {
          source_lang: langs.source_lang,
          target_lang: langs.send_target_lang
        });
        if (!policy.translation_allowed && !looksLikeTargetLanguage(text, langs.send_target_lang) && !langsEquivalent(langs.source_lang, langs.send_target_lang)) {
          setError(policy.quota_exceeded ? "翻译配额已用尽" : "当前策略不允许翻译");
          setLoading(false);
          return;
        }

        if (langsEquivalent(langs.source_lang, langs.send_target_lang) || looksLikeTargetLanguage(text, langs.send_target_lang)) {
          if (cancelled) return;
          setSameLang(true);
          setTranslated(text);
          setDetected(langs.source_lang !== "auto" ? langs.source_lang : langs.send_target_lang);
          setLoading(false);
          return;
        }

        invalidateRulesCache();
        const prep = await prepareForTranslate({
          redactedText: text,
          targetLang: langs.send_target_lang,
          sourceLang: langs.source_lang
        });
        const result = await translateReceived({
          redacted_text: prep.textToTranslate,
          target_lang: langs.send_target_lang,
          source_lang: langs.source_lang,
          fallback_provider: policy.fallback_provider,
          retry_count_limit: policy.retry_limit,
          direction: "outbound_preview",
          platform,
          account_env_id: accountEnvId
        });
        if (cancelled) return;
        const same = langsEquivalent(result.detected_source_lang, langs.send_target_lang);
        setSameLang(same);
        setDetected(result.detected_source_lang);
        if (same) {
          setTranslated(text);
          setLoading(false);
          return;
        }

        const gated = await gateTranslatedText({
          translatedText: result.translated_text,
          targetLang: langs.send_target_lang,
          sourceLang: langs.source_lang,
          originalCharCount: text.length,
          direction: "outbound_preview",
          provider: "google",
          placeholders: prep.placeholders,
          expectedProtectedTerms: prep.expectedProtectedTerms
        });
        if (cancelled) return;
        setTranslated(gated.restoredText || result.translated_text);
        setBlocked(gated.blocked || !gated.canAutoInsert);
        setQualityWarning(gated.displayResult.warningMessage);
        if (gated.blocked) {
          setError(gated.displayResult.warningMessage || "翻译结果含有黑名单词，不可插入输入框");
        }
      } catch (e) {
        if (cancelled) return;
        const msg = e instanceof Error ? e.message : String(e);
        if (/UNSAFE|敏感|sensitive/i.test(msg)) {
          setError("内容含敏感信息，已拦截，不能翻译发送");
        } else {
          setError(msg || "翻译失败");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, original, accountEnvId, langs.source_lang, langs.send_target_lang]);

  async function handleConfirm() {
    if (blocked) {
      setError(qualityWarning || "翻译结果含有黑名单词，不可插入输入框");
      return;
    }
    const payload = (translated || original).trim();
    if (!payload || error) return;
    setSending(true);
    setError(null);
    try {
      onBeforeSend?.();
      // 等 React 露出对应平台 WebContentsView
      await new Promise((r) => setTimeout(r, 180));
      const sender =
        platform === "telegram"
          ? window.hx?.tg?.sendTranslatedText
          : window.hx?.wa?.sendTranslatedText;
      const res = await sender?.({ text: payload, original_text: original.trim() || undefined });
      if (!res || (res as { ok?: boolean }).ok === false) {
        const failed = res as { error?: string; reason?: string } | undefined;
        setError(failed?.error || failed?.reason || "发送失败");
        return;
      }
      onSent();
    } catch (e) {
      setError(e instanceof Error ? e.message : "发送失败");
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal
      open={open}
      title="确认发送翻译内容"
      onClose={onCancel}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={sending}>
            取消
          </Button>
          <Button
            variant="primary"
            onClick={() => void handleConfirm()}
            disabled={loading || sending || blocked || !!error || !translated.trim()}
          >
            {sending ? "发送中…" : sameLang ? "直接发送原文" : blocked ? "含黑名单不可发送" : "确认发送"}
          </Button>
        </>
      }
    >
      <div className="hx-stack">
        <div className="hx-row" style={{ gap: "var(--hx-space-2)", flexWrap: "wrap" }}>
          <span className="hx-lang-pill">发送目标：{displayLang(langs.send_target_lang)}</span>
          {detected ? <span className="hx-lang-pill">检测源语：{displayLang(detected)}</span> : null}
          {sameLang ? <span className="hx-lang-pill">同源跳过翻译</span> : null}
          {blocked ? <span className="hx-lang-pill">黑名单命中 · 低质量</span> : null}
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        {!error && qualityWarning && <Alert tone="warning">{qualityWarning}</Alert>}
        <div>
          <div className="hx-field-label">原文</div>
          <div style={{ background: "var(--hx-bg-space-700)", borderRadius: "var(--hx-radius-md)", padding: "var(--hx-space-2) var(--hx-space-3)", whiteSpace: "pre-wrap" }}>
            {original.trim() || "（无内容）"}
          </div>
        </div>
        <div>
          <div className="hx-field-label">{sameLang ? "将发送（原文）" : `译文（${displayLang(langs.send_target_lang)}）`}</div>
          <div
            style={{
              background: "var(--hx-bg-space-700)",
              borderRadius: "var(--hx-radius-md)",
              padding: "var(--hx-space-2) var(--hx-space-3)",
              color: blocked ? "var(--hx-danger, #f87171)" : sameLang ? "var(--hx-text-secondary)" : "var(--hx-accent-green-400)",
              whiteSpace: "pre-wrap",
              minHeight: 40
            }}
          >
            {loading ? "翻译中…" : translated.trim() || "—"}
          </div>
        </div>
        <SafetyNotice>
          确认前不会发送。敏感内容会被拦截；黑名单词命中不会插入输入框；同源语言不会调用翻译以节约用量。
        </SafetyNotice>
      </div>
    </Modal>
  );
}
