import { useEffect, useRef, useState } from "react";
import { Modal, Button, Textarea, IconButton, SafetyNotice, Alert, IconTranslate } from "@hx/ui";
import { translateReceived } from "../../api/translationApi";
import { displayLang, langsEquivalent, looksLikeTargetLanguage } from "../../api/translationLang";
import { readGlobalLanguageSettings } from "../../api/translationSettings";
import { clampSendTargetLang, assertSendTextMatchesAllowedLanguages } from "../../api/sendLanguages";
import { loadDesktopTranslationPolicy, resolveDesktopTranslationPolicy } from "../../api/translationPolicy";
import { apiClient } from "../../api/apiClient";
import { gateTranslatedText, prepareForTranslate } from "../../translation/qualityGate";
import { invalidateRulesCache } from "../../translation/glossaryRules";
import { useAuth } from "../../auth/AuthContext";
import {
  applyNextHop,
  defaultOutboundSourceLang,
  hopLabel,
  langForChainRole,
  makeEmptyHop,
  makeOriginalHop,
  oppositeChainRole,
  resolveConfirmSendText,
  type TranslateChainHop
} from "./translateConfirmChain";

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
  /** 发送失败或取消进行中状态时通知壳层（用于恢复译发预览抑制） */
  onSendSettled?: () => void;
}

/**
 * 发送翻译预览：先展示原文，再展示译文。
 * 发送语 ↔ 源语可反复互译；仅发送语可发送。三个框（含原文）均可编辑后再译下一跳。
 */
export function TranslateConfirmModal({
  open,
  original,
  accountEnvId,
  platform = "whatsapp",
  onCancel,
  onBeforeSend,
  onSent,
  onSendSettled
}: TranslateConfirmModalProps) {
  const { user } = useAuth();
  const langs = readGlobalLanguageSettings();
  const sendLang = clampSendTargetLang(langs.send_target_lang, user?.allowed_send_languages);
  const [hops, setHops] = useState<TranslateChainHop[]>([]);
  const [sending, setSending] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const hopsRef = useRef<TranslateChainHop[]>([]);
  const textareaRefs = useRef<Array<HTMLTextAreaElement | null>>([]);
  const editedHopIdsRef = useRef<Set<string>>(new Set());
  const sourceLangRef = useRef(defaultOutboundSourceLang(langs.source_lang));
  /** 弹窗打开世代：effect 重跑时递增，用于作废进行中的自动翻译链。 */
  const openGenRef = useRef(0);
  /** 发送进行中：避免 original 抖动时重置翻译链 */
  const sendingRef = useRef(false);
  /** 本次打开是否已自动触发「发送语 → 原文语」第三跳。 */
  const autoThirdHopDoneRef = useRef(false);

  const resolvedSourceLang = (): string =>
    sourceLangRef.current || defaultOutboundSourceLang(langs.source_lang);

  function isOpenGenerationStale(gen: number): boolean {
    return gen !== openGenRef.current;
  }

  function patchHops(updater: (prev: TranslateChainHop[]) => TranslateChainHop[]) {
    setHops((prev) => {
      const next = updater(prev);
      hopsRef.current = next;
      return next;
    });
  }

  function applyNextHopKeepEdited(
    prev: TranslateChainHop[],
    fromIndex: number,
    next: TranslateChainHop
  ): TranslateChainHop[] {
    const existing = prev[fromIndex + 1];
    if (existing && editedHopIdsRef.current.has(existing.id) && existing.text.trim()) {
      return applyNextHop(prev, fromIndex, { ...next, text: existing.text, blocked: false, qualityWarning: null, error: null });
    }
    return applyNextHop(prev, fromIndex, next);
  }

  async function translateHop(fromIndex: number, gen = openGenRef.current): Promise<void> {
    const from = hopsRef.current[fromIndex];
    if (!from) return;
    const text = from.text.trim();
    if (!text) {
      setBannerError("请先输入要翻译的内容");
      return;
    }

    const nextRole = oppositeChainRole(from.role);
    let sourceLang = resolvedSourceLang();
    const nextLang = langForChainRole(nextRole, sourceLang || langs.source_lang, sendLang);
    const placeholder = makeEmptyHop(nextRole, nextLang);
    patchHops((prev) =>
      applyNextHop(prev, fromIndex, { ...placeholder, loading: true, text: prev[fromIndex + 1]?.text || "" })
    );
    setBannerError(null);

    try {
      const loaded = await loadDesktopTranslationPolicy(apiClient);
      if (isOpenGenerationStale(gen)) return;
      const policy = resolveDesktopTranslationPolicy(loaded.policy, {
        source_lang: sourceLang || langs.source_lang,
        target_lang: nextLang
      });
      if (
        !policy.translation_allowed &&
        !looksLikeTargetLanguage(text, nextLang) &&
        !langsEquivalent(from.lang || sourceLang, nextLang)
      ) {
        throw new Error(policy.quota_exceeded ? "翻译配额已用尽" : "当前策略不允许翻译");
      }

      const skipApi =
        langsEquivalent(from.lang || sourceLang, nextLang) || looksLikeTargetLanguage(text, nextLang);
      if (skipApi) {
        if (isOpenGenerationStale(gen)) return;
        patchHops((prev) => applyNextHopKeepEdited(prev, fromIndex, { ...placeholder, loading: false, text, lang: nextLang }));
        return;
      }

      invalidateRulesCache();
      const prep = await prepareForTranslate({
        redactedText: text,
        targetLang: nextLang,
        sourceLang: from.lang || sourceLang || langs.source_lang
      });
      if (isOpenGenerationStale(gen)) return;
      const result = await translateReceived({
        redacted_text: prep.textToTranslate,
        target_lang: nextLang,
        source_lang: from.lang || sourceLang || langs.source_lang,
        fallback_provider: policy.fallback_provider,
        retry_count_limit: policy.retry_limit,
        direction: "outbound_preview",
        platform,
        account_env_id: accountEnvId
      });
      if (isOpenGenerationStale(gen)) return;

      if (!sourceLangRef.current && result.detected_source_lang) {
        sourceLangRef.current = result.detected_source_lang;
        sourceLang = result.detected_source_lang;
      }

      if (langsEquivalent(result.detected_source_lang, nextLang)) {
        patchHops((prev) => applyNextHopKeepEdited(prev, fromIndex, { ...placeholder, loading: false, text, lang: nextLang }));
        return;
      }

      const gated = await gateTranslatedText({
        translatedText: result.translated_text,
        targetLang: nextLang,
        sourceLang: from.lang || sourceLang || langs.source_lang,
        originalCharCount: text.length,
        direction: "outbound_preview",
        provider: "google",
        placeholders: prep.placeholders,
        expectedProtectedTerms: prep.expectedProtectedTerms
      });
      if (isOpenGenerationStale(gen)) return;
      const st = gated.displayResult.status;
      const sendBlocked = st === "unsafe_sensitive_in_result" || st === "empty_translation";
      const qualityWarning =
        st === "blocked_term_detected"
          ? gated.matchedBlockedTerms.length
            ? `翻译结果含有黑名单词（${gated.matchedBlockedTerms.join("、")}），请确认后仍可发送`
            : "翻译结果含有黑名单词，请确认后仍可发送"
          : gated.displayResult.warningMessage;
      const outText = gated.restoredText || result.translated_text || "";
      patchHops((prev) =>
        applyNextHopKeepEdited(prev, fromIndex, {
          ...placeholder,
          loading: false,
          text: outText,
          lang: nextLang,
          blocked: sendBlocked,
          qualityWarning,
          error: sendBlocked ? qualityWarning || "翻译结果不可用，请重试" : null
        })
      );
    } catch (e) {
      if (isOpenGenerationStale(gen)) return;
      const msg = e instanceof Error ? e.message : String(e);
      const friendly = /UNSAFE|敏感|sensitive/i.test(msg) ? "内容含敏感信息，已拦截，不能翻译发送" : msg || "翻译失败";
      patchHops((prev) =>
        applyNextHop(prev, fromIndex, {
          ...placeholder,
          loading: false,
          text: prev[fromIndex + 1]?.text || "",
          error: friendly
        })
      );
      setBannerError(friendly);
    }
  }

  useEffect(() => {
    if (!open) {
      hopsRef.current = [];
      return;
    }
    if (sendingRef.current) return;
    // 多跳过程中 original 抖动（Send Guard 再次上报）不得重建链路
    if (hopsRef.current.length > 1) return;
    const gen = ++openGenRef.current;
    autoThirdHopDoneRef.current = false;
    editedHopIdsRef.current = new Set();
    textareaRefs.current = [];
    const initialSource = defaultOutboundSourceLang(langs.source_lang);
    sourceLangRef.current = initialSource;
    const text = original.trim();
    const first = makeOriginalHop(text, initialSource);
    hopsRef.current = [first];
    setHops([first]);
    setSending(false);
    setBannerError(text ? null : "输入框为空，请先输入要发送的内容");
    if (!text) return;
    void translateHop(0, gen);
    // 打开/原文变化时重建链路；translateHop 读 hopsRef，勿放入依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, original, accountEnvId, langs.source_lang, sendLang, platform]);

  /** 第二跳（发送语）翻译完成后，自动触发第三跳（原文语回译）。 */
  useEffect(() => {
    if (!open || autoThirdHopDoneRef.current || hops.length !== 2) return;
    const sendHop = hops[1];
    if (!sendHop || sendHop.role !== "send" || sendHop.loading || sendHop.error || !sendHop.text.trim()) return;
    autoThirdHopDoneRef.current = true;
    void translateHop(1, openGenRef.current);
  }, [open, hops]);

  async function handleSend(index: number) {
    const hop = hopsRef.current[index];
    const payload = resolveConfirmSendText({
      textareaValue: textareaRefs.current[index]?.value,
      hopText: hop?.text
    });
    const text = payload.trim();
    if (!text) {
      setBannerError("发送内容为空");
      return;
    }
    const langGate = assertSendTextMatchesAllowedLanguages(text, user?.allowed_send_languages);
    if (!langGate.ok) {
      setBannerError(langGate.message);
      return;
    }
    setSending(true);
    sendingRef.current = true;
    setBannerError(null);
    let sentOk = false;
    try {
      onBeforeSend?.();
      await new Promise((r) => setTimeout(r, 180));
      const sender =
        platform === "telegram" ? window.hx?.tg?.sendTranslatedText : window.hx?.wa?.sendTranslatedText;
      const editedOriginal = resolveConfirmSendText({
        textareaValue: textareaRefs.current[0]?.value,
        hopText: hopsRef.current[0]?.text || original
      }).trim();
      const res = await sender?.({ text, original_text: editedOriginal || undefined });
      if (!res || (res as { ok?: boolean }).ok === false) {
        const failed = res as { error?: string; reason?: string; locked?: boolean } | undefined;
        const code = String(failed?.reason || failed?.error || "");
        if (code === "recent10_send_blocked") {
          setBannerError(
            failed?.locked
              ? "最近10条长数字规则已触发：该条已阻止发送，会话已锁定"
              : "最近10条长数字规则已触发：该条已阻止发送"
          );
        } else {
          setBannerError(failed?.error || failed?.reason || "发送失败");
        }
        return;
      }
      sentOk = true;
      onSent();
    } catch (e) {
      setBannerError(e instanceof Error ? e.message : "发送失败");
    } finally {
      sendingRef.current = false;
      setSending(false);
      if (!sentOk) onSendSettled?.();
    }
  }

  function updateHopText(index: number, text: string) {
    const hop = hopsRef.current[index];
    if (hop) editedHopIdsRef.current.add(hop.id);
    patchHops((prev) =>
      prev.map((item, i) =>
        i === index ? { ...item, text, error: null, blocked: false, qualityWarning: null } : item
      )
    );
  }

  function toggleCollapsed(index: number) {
    patchHops((prev) => prev.map((hop, i) => (i === index ? { ...hop, collapsed: !hop.collapsed } : hop)));
  }

  return (
    <Modal
      open={open}
      title="确认发送翻译内容"
      onClose={onCancel}
      style={{ width: "min(640px, calc(100vw - 32px))" }}
      footer={
        <Button variant="ghost" onClick={onCancel} disabled={sending}>
          取消
        </Button>
      }
    >
      <div className="hx-stack">
        <div className="hx-row" style={{ gap: "var(--hx-space-2)", flexWrap: "wrap" }}>
          <span className="hx-lang-pill">发送目标：{displayLang(sendLang)}</span>
          <span className="hx-lang-pill">源语：{displayLang(resolvedSourceLang())}</span>
        </div>
        {bannerError ? <Alert tone="danger">{bannerError}</Alert> : null}
        <div className="hx-translate-chain">
          {hops.map((hop, index) => {
            const nextRole = oppositeChainRole(hop.role);
            const nextLang = langForChainRole(nextRole, resolvedSourceLang() || langs.source_lang, sendLang);
            const canSend = hop.role === "send" && !hop.blocked && !!hop.text.trim();
            return (
              <div key={hop.id}>
                {index > 0 ? (
                  <div className="hx-translate-chain__link" aria-hidden>
                    ↓
                  </div>
                ) : null}
                <section className="hx-translate-hop">
                  <div className="hx-translate-hop__head">
                    <IconButton label={hop.collapsed ? "展开" : "收起"} onClick={() => toggleCollapsed(index)}>
                      <span
                        className={
                          hop.collapsed
                            ? "hx-translate-hop__arrow"
                            : "hx-translate-hop__arrow hx-translate-hop__arrow--open"
                        }
                      >
                        ▶
                      </span>
                    </IconButton>
                    <div className="hx-translate-hop__title">
                      {index === 0 ? "原文" : hopLabel(hop.role)}
                      <span className="hx-lang-pill">
                        {displayLang(hop.lang || (hop.role === "send" ? sendLang : langs.source_lang))}
                      </span>
                      {hop.qualityWarning?.includes("黑名单") ? (
                        <span className="hx-lang-pill">黑名单命中</span>
                      ) : null}
                    </div>
                    {hop.role === "send" ? (
                      <Button
                        variant="primary"
                        disabled={sending || hop.loading || !canSend}
                        onClick={() => void handleSend(index)}
                      >
                        {sending ? "发送中…" : "发送"}
                      </Button>
                    ) : null}
                  </div>
                  {hop.collapsed ? (
                    <div className="hx-translate-hop__preview">
                      {hop.text.trim() || (hop.loading ? "翻译中…" : "（空）")}
                    </div>
                  ) : (
                    <div className="hx-translate-hop__body">
                      <div
                        ref={(el) => {
                          textareaRefs.current[index] = el?.querySelector("textarea") ?? null;
                        }}
                      >
                        <Textarea
                          value={hop.text}
                          disabled={hop.loading || sending}
                          onChange={(e) => updateHopText(index, e.target.value)}
                          onInput={(e) => updateHopText(index, e.currentTarget.value)}
                          onCompositionEnd={(e) => updateHopText(index, e.currentTarget.value)}
                          rows={3}
                        />
                      </div>
                      {hop.error ? <Alert tone="danger">{hop.error}</Alert> : null}
                      {!hop.error && hop.qualityWarning ? <Alert tone="warning">{hop.qualityWarning}</Alert> : null}
                      <div className="hx-translate-hop__actions">
                        <Button
                          variant="secondary"
                          loading={hop.loading}
                          disabled={sending || hop.loading || !hop.text.trim()}
                          onClick={() => void translateHop(index)}
                        >
                          <span className="hx-translate-hop__btn-inner">
                            <IconTranslate size={16} />
                            {hop.loading ? "翻译中…" : `翻译为${displayLang(nextLang)}`}
                          </span>
                        </Button>
                      </div>
                    </div>
                  )}
                </section>
              </div>
            );
          })}
        </div>
        <SafetyNotice>
          原文、发送语、回译框均可编辑；改完后点翻译，下一跳会更新。任意「发送语」均可发送；发送时仍会检测最近10条长数字规则（命中则拦发并锁定）。命中翻译黑名单时会提示确认，敏感信息（手机号/地址等）仍会被拦截。
        </SafetyNotice>
      </div>
    </Modal>
  );
}
