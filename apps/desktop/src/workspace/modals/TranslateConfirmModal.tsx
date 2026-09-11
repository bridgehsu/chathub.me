import { t } from "../../i18n/t";
import { useEffect, useRef, useState, type RefObject } from "react";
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
  langForChainRole,
  makeEmptyHop,
  makeSendHop,
  oppositeChainRole,
  resolveConfirmSendText,
  type TranslateChainHop
} from "./translateConfirmChain";

export interface TranslateConfirmModalProps {
  open: boolean;
  original: string;
  accountEnvId: string;
  platform?: "whatsapp" | "telegram";
  /** IM 列容器：用于计算浮层 bounds（悬浮在输入框上方） */
  anchorRef?: RefObject<HTMLElement | null>;
  onCancel: () => void;
  onBeforeSend?: () => void;
  onSent: () => void;
  onSendSettled?: () => void;
}

type OverlaySnap = {
  send: {
    text: string;
    lang_label: string;
    loading: boolean;
    error: string | null;
    can_send?: boolean;
    sending?: boolean;
  };
  verify: {
    text: string;
    lang_label: string;
    loading: boolean;
    error: string | null;
  };
  banner_error?: string | null;
};

/**
 * 译发确认：仅两框（发送语 ↔ 回译），原文留在原生输入框。
 * 浮层由独立 WebContentsView 叠在 IM 上，不压缩聊天区、无遮罩。
 */
export function TranslateConfirmModal({
  open,
  original,
  accountEnvId,
  platform = "whatsapp",
  anchorRef,
  onCancel,
  onBeforeSend,
  onSent,
  onSendSettled
}: TranslateConfirmModalProps) {
  const { user } = useAuth();
  const langs = readGlobalLanguageSettings();
  const sendLang = clampSendTargetLang(langs.send_target_lang, user?.allowed_send_languages);
  const [, setHops] = useState<TranslateChainHop[]>([]);
  const [, setSending] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const hopsRef = useRef<TranslateChainHop[]>([]);
  const sourceLangRef = useRef(defaultOutboundSourceLang(langs.source_lang));
  const openGenRef = useRef(0);
  const sendingRef = useRef(false);
  const autoVerifyDoneRef = useRef(false);
  const originalRef = useRef(original);
  originalRef.current = original;
  const overlayReadyRef = useRef(false);
  const syncOverlayGenRef = useRef(0);

  const resolvedSourceLang = (): string =>
    sourceLangRef.current || defaultOutboundSourceLang(langs.source_lang);

  function isStale(gen: number): boolean {
    return gen !== openGenRef.current;
  }

  function patchHops(updater: (prev: TranslateChainHop[]) => TranslateChainHop[]) {
    setHops((prev) => {
      const next = updater(prev);
      hopsRef.current = next;
      return next;
    });
  }

  function buildSnap(nextHops = hopsRef.current, nextSending = sendingRef.current, nextBanner = bannerError): OverlaySnap {
    const send = nextHops.find((h) => h.role === "send");
    const verify = nextHops.find((h) => h.role === "verify");
    return {
      send: {
        text: send?.text || "",
        lang_label: displayLang(send?.lang || sendLang),
        loading: !!send?.loading,
        error: send?.error || null,
        can_send: !!send && !send.blocked && !!send.text.trim(),
        sending: nextSending
      },
      verify: {
        text: verify?.text || "",
        lang_label: displayLang(verify?.lang || resolvedSourceLang()),
        loading: !!verify?.loading,
        error: verify?.error || null
      },
      banner_error: nextBanner
    };
  }

  function measureBoundsFallback(): { x: number; y: number; width: number; height: number } {
    const el = anchorRef?.current;
    const r = el?.getBoundingClientRect();
    const width = Math.max(320, Math.round((r?.width || window.innerWidth) - 24));
    const height = 220;
    const x = Math.round((r?.left || 0) + 12);
    const bottomGap = 64;
    const y = Math.round((r?.bottom || window.innerHeight) - bottomGap - height);
    return { x, y: Math.max(48, y), width, height };
  }

  /** 与 WA/TG 原生输入栏同宽、贴在输入框上方（坐标来自主进程测量）。 */
  async function measureBounds(): Promise<{ x: number; y: number; width: number; height: number }> {
    const height = 220;
    const gap = 8;
    try {
      const bridge = platform === "telegram" ? window.hx?.tg : window.hx?.wa;
      const a = await bridge?.measureComposeAnchor?.();
      if (
        a?.ok &&
        typeof a.width === "number" &&
        a.width > 40 &&
        typeof a.window_x === "number" &&
        typeof a.window_y === "number"
      ) {
        const width = Math.max(280, Math.round(a.width));
        const x = Math.round(a.window_x);
        // window_y = 输入栏顶；优先用 window_bottom - 栏高 更稳（Windows DPI）
        const composeTop =
          typeof a.window_bottom === "number" && typeof a.height === "number" && a.height > 8
            ? Math.round(a.window_bottom - a.height)
            : Math.round(a.window_y);
        const y = Math.round(composeTop - height - gap);
        return { x, y: Math.max(48, y), width, height };
      }
    } catch {
      /* fallback */
    }
    return measureBoundsFallback();
  }

  async function syncOverlay(snap?: OverlaySnap) {
    const my = ++syncOverlayGenRef.current;
    const payload = snap || buildSnap();
    const bounds = await measureBounds();
    // 测量较慢时可能已有更新的 sync；丢弃过期结果，避免乱序 open
    if (my !== syncOverlayGenRef.current) return;
    // 统一走 open：主进程若已有浮层会 reuse，避免 open/update 竞态 destroy
    const opened = await window.hx?.ui?.openOutboundConfirm?.({
      bounds,
      snap: payload,
      platform: platform === "telegram" ? "telegram" : "whatsapp"
    });
    if (my !== syncOverlayGenRef.current) return;
    overlayReadyRef.current = !(opened && (opened as { ok?: boolean }).ok === false);
  }

  async function translateText(opts: {
    text: string;
    fromLang: string;
    toLang: string;
    gen: number;
  }): Promise<{ text: string; detected?: string } | { error: string }> {
    const text = opts.text.trim();
    if (!text) return { error: t("请先输入要翻译的内容") };
    try {
      const loaded = await loadDesktopTranslationPolicy(apiClient);
      if (isStale(opts.gen)) return { error: "stale" };
      const policy = resolveDesktopTranslationPolicy(loaded.policy, {
        source_lang: opts.fromLang,
        target_lang: opts.toLang
      });
      if (
        !policy.translation_allowed &&
        !looksLikeTargetLanguage(text, opts.toLang) &&
        !langsEquivalent(opts.fromLang, opts.toLang)
      ) {
        return { error: policy.quota_exceeded ? t("翻译配额已用尽") : t("当前策略不允许翻译") };
      }
      if (langsEquivalent(opts.fromLang, opts.toLang) || looksLikeTargetLanguage(text, opts.toLang)) {
        return { text };
      }
      invalidateRulesCache();
      const prep = await prepareForTranslate({
        redactedText: text,
        targetLang: opts.toLang,
        sourceLang: opts.fromLang
      });
      if (isStale(opts.gen)) return { error: "stale" };
      const result = await translateReceived({
        redacted_text: prep.textToTranslate,
        target_lang: opts.toLang,
        source_lang: opts.fromLang,
        fallback_provider: policy.fallback_provider,
        retry_count_limit: policy.retry_limit,
        direction: "outbound_preview",
        platform,
        account_env_id: accountEnvId
      });
      if (isStale(opts.gen)) return { error: "stale" };
      if (result.detected_source_lang && !sourceLangRef.current) {
        sourceLangRef.current = result.detected_source_lang;
      }
      if (langsEquivalent(result.detected_source_lang, opts.toLang)) {
        return { text, detected: result.detected_source_lang ?? undefined };
      }
      const gated = await gateTranslatedText({
        translatedText: result.translated_text,
        targetLang: opts.toLang,
        sourceLang: opts.fromLang,
        originalCharCount: text.length,
        direction: "outbound_preview",
        provider: "google",
        placeholders: prep.placeholders,
        expectedProtectedTerms: prep.expectedProtectedTerms
      });
      if (isStale(opts.gen)) return { error: "stale" };
      const st = gated.displayResult.status;
      if (st === "unsafe_sensitive_in_result" || st === "empty_translation") {
        return { error: gated.displayResult.warningMessage || t("翻译结果不可用，请重试") };
      }
      return {
        text: gated.restoredText || result.translated_text || "",
        detected: result.detected_source_lang ?? undefined
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { error: /UNSAFE|敏感|sensitive/i.test(msg) ? t("内容含敏感信息，已拦截，不能翻译发送") : msg || t("翻译失败") };
    }
  }

  async function runInitialChain(src: string, gen: number) {
    const sourceLang = resolvedSourceLang();
    const sendPlaceholder = { ...makeEmptyHop("send", sendLang), loading: true };
    hopsRef.current = [sendPlaceholder];
    setHops([sendPlaceholder]);
    setBannerError(null);
    void syncOverlay(buildSnap([sendPlaceholder], false, null));

    const sendRes = await translateText({ text: src, fromLang: sourceLang, toLang: sendLang, gen });
    if (isStale(gen)) return;
    if ("error" in sendRes) {
      const failed = { ...sendPlaceholder, loading: false, error: sendRes.error === "stale" ? null : sendRes.error };
      hopsRef.current = [failed];
      setHops([failed]);
      if (sendRes.error !== "stale") setBannerError(sendRes.error);
      void syncOverlay(buildSnap([failed], false, sendRes.error === "stale" ? null : sendRes.error));
      return;
    }
    const sendHop = makeSendHop(sendRes.text, sendLang);
    const verifyPlaceholder = { ...makeEmptyHop("verify", sourceLang), loading: true };
    const mid = [sendHop, verifyPlaceholder];
    hopsRef.current = mid;
    setHops(mid);
    void syncOverlay(buildSnap(mid, false, null));

    const verifyRes = await translateText({
      text: sendRes.text,
      fromLang: sendLang,
      toLang: sourceLangRef.current || sourceLang,
      gen
    });
    if (isStale(gen)) return;
    autoVerifyDoneRef.current = true;
    if ("error" in verifyRes) {
      const verifyFailed = {
        ...verifyPlaceholder,
        loading: false,
        error: verifyRes.error === "stale" ? null : verifyRes.error
      };
      const out = [sendHop, verifyFailed];
      hopsRef.current = out;
      setHops(out);
      void syncOverlay(buildSnap(out, false, null));
      return;
    }
    const verifyHop: TranslateChainHop = {
      ...verifyPlaceholder,
      loading: false,
      text: verifyRes.text,
      lang: sourceLangRef.current || sourceLang
    };
    const out = [sendHop, verifyHop];
    hopsRef.current = out;
    setHops(out);
    void syncOverlay(buildSnap(out, false, null));
  }

  async function translateHop(fromRole: "send" | "verify", liveText?: string) {
    const gen = openGenRef.current;
    const fromIndex = hopsRef.current.findIndex((h) => h.role === fromRole);
    const from = hopsRef.current[fromIndex];
    if (!from) return;
    const text = resolveConfirmSendText({ textareaValue: liveText, hopText: from.text }).trim();
    if (!text) {
      setBannerError(t("请先输入要翻译的内容"));
      void syncOverlay(buildSnap(hopsRef.current, sendingRef.current, t("请先输入要翻译的内容")));
      return;
    }
    const nextRole = oppositeChainRole(from.role);
    const sourceLang = resolvedSourceLang();
    const nextLang = langForChainRole(nextRole, sourceLang, sendLang);
    const placeholder = { ...makeEmptyHop(nextRole, nextLang), loading: true, text: hopsRef.current[fromIndex + 1]?.text || "" };
    // 更新 from 文本 + 写入下一框，且不超过 2 框
    const withFrom = hopsRef.current.map((h, i) => (i === fromIndex ? { ...h, text, error: null } : h));
    const nextHops = applyNextHop(withFrom, fromIndex === -1 ? 0 : fromIndex, placeholder).slice(0, 2);
    // 若 from 是 verify（右→左），下一跳是 send，应替换 hops[0]
    let working = nextHops;
    if (fromRole === "verify") {
      working = [
        { ...placeholder, role: "send", lang: sendLang },
        { ...from, text, role: "verify" }
      ];
    }
    hopsRef.current = working;
    setHops(working);
    setBannerError(null);
    void syncOverlay(buildSnap(working, false, null));

    const fromLang = fromRole === "send" ? sendLang : sourceLang;
    const toLang = fromRole === "send" ? sourceLang : sendLang;
    const res = await translateText({ text, fromLang, toLang, gen });
    if (isStale(gen)) return;
    if ("error" in res) {
      const errHop = {
        ...(fromRole === "send" ? working[1] : working[0]),
        loading: false,
        error: res.error === "stale" ? null : res.error,
        text: fromRole === "send" ? working[1]?.text || "" : working[0]?.text || ""
      } as TranslateChainHop;
      const out =
        fromRole === "send"
          ? [working[0]!, { ...errHop, role: "verify" as const, lang: sourceLang }]
          : [{ ...errHop, role: "send" as const, lang: sendLang }, working[1]!];
      hopsRef.current = out;
      setHops(out);
      void syncOverlay(buildSnap(out, false, null));
      return;
    }
    const filled: TranslateChainHop = {
      id: (fromRole === "send" ? working[1]?.id : working[0]?.id) || makeEmptyHop(nextRole, nextLang).id,
      role: fromRole === "send" ? "verify" : "send",
      lang: toLang,
      text: res.text,
      collapsed: false,
      loading: false,
      error: null,
      blocked: false,
      qualityWarning: null
    };
    const out =
      fromRole === "send"
        ? [{ ...working[0]!, text, loading: false }, filled]
        : [filled, { ...working[1]!, text, loading: false }];
    hopsRef.current = out;
    setHops(out);
    void syncOverlay(buildSnap(out, false, null));
  }

  async function handleSend(liveText?: string) {
    const sendHop = hopsRef.current.find((h) => h.role === "send");
    const text = resolveConfirmSendText({ textareaValue: liveText, hopText: sendHop?.text }).trim();
    if (!text) {
      setBannerError(t("发送内容为空"));
      void syncOverlay(buildSnap(hopsRef.current, false, t("发送内容为空")));
      return;
    }
    const langGate = assertSendTextMatchesAllowedLanguages(text, user?.allowed_send_languages);
    if (!langGate.ok) {
      setBannerError(langGate.message);
      void syncOverlay(buildSnap(hopsRef.current, false, langGate.message));
      return;
    }
    setSending(true);
    sendingRef.current = true;
    setBannerError(null);
    void syncOverlay(buildSnap(hopsRef.current, true, null));
    let sentOk = false;
    try {
      onBeforeSend?.();
      await new Promise((r) => setTimeout(r, 120));
      const sender =
        platform === "telegram" ? window.hx?.tg?.sendTranslatedText : window.hx?.wa?.sendTranslatedText;
      const res = await sender?.({ text, original_text: originalRef.current || undefined });
      if (!res || (res as { ok?: boolean }).ok === false) {
        const failed = res as { error?: string; reason?: string; locked?: boolean } | undefined;
        const code = String(failed?.reason || failed?.error || "");
        // AI 判断期间主进程已关窗清草稿；锁定/未完成时直接收尾，不再把错误画回已关浮层
        if (failed?.locked || code === "recent10_send_blocked" || code === "ai_review_incomplete") {
          onSent();
          return;
        }
        const msg =
          code === "recent10_send_blocked"
            ? failed?.locked
              ? t("最近10条长数字规则已触发：该条已阻止发送，会话已锁定")
              : t("最近10条长数字规则已触发：该条已阻止发送")
            : failed?.error || failed?.reason || t("发送失败");
        setBannerError(msg);
        void syncOverlay(buildSnap(hopsRef.current, false, msg));
        return;
      }
      sentOk = true;
      onSent();
    } catch (e) {
      const msg = e instanceof Error ? e.message : t("发送失败");
      setBannerError(msg);
      void syncOverlay(buildSnap(hopsRef.current, false, msg));
    } finally {
      sendingRef.current = false;
      setSending(false);
      if (!sentOk) onSendSettled?.();
    }
  }

  // 打开 / 原文变化：重建两框（不继续延伸）
  useEffect(() => {
    if (!open) {
      hopsRef.current = [];
      setHops([]);
      void window.hx?.ui?.closeOutboundConfirm?.();
      return;
    }
    if (sendingRef.current) return;
    const gen = ++openGenRef.current;
    autoVerifyDoneRef.current = false;
    sourceLangRef.current = defaultOutboundSourceLang(langs.source_lang);
    setSending(false);
    const text = original.trim();
    if (!text) {
      setBannerError(t("输入框为空，请先输入要发送的内容"));
      const empty = [
        { ...makeEmptyHop("send", sendLang), loading: false, text: "" },
        { ...makeEmptyHop("verify", resolvedSourceLang()), loading: false, text: "" }
      ];
      hopsRef.current = empty;
      setHops(empty);
      void syncOverlay(buildSnap(empty, false, t("输入框为空，请先输入要发送的内容")));
      return;
    }
    void runInitialChain(text, gen);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, original, accountEnvId, langs.source_lang, sendLang, platform]);

  // 浮层动作
  useEffect(() => {
    if (!open) return;
    return window.hx?.ui?.onOutboundConfirmAction?.((p) => {
      const type = String(p?.type || "");
      const text = typeof p?.text === "string" ? p.text : undefined;
      if (type === "send") void handleSend(text);
      else if (type === "to-verify") void translateHop("send", text);
      else if (type === "to-send") void translateHop("verify", text);
      else if (type === "edit-send") {
        patchHops((prev) => prev.map((h) => (h.role === "send" ? { ...h, text: text || "", error: null } : h)));
      } else if (type === "edit-verify") {
        patchHops((prev) => prev.map((h) => (h.role === "verify" ? { ...h, text: text || "", error: null } : h)));
      }
    });
  }, [open, platform, accountEnvId, sendLang]);

  // 会话：仅透明点按层；浮层创建/刷新统一由 syncOverlay→open（主进程 reuse）完成，避免双重 open 竞态
  useEffect(() => {
    if (!open) {
      overlayReadyRef.current = false;
      void window.hx?.wa?.setOutboundConfirmSession?.({ enabled: false });
      void window.hx?.tg?.setOutboundConfirmSession?.({ enabled: false });
      void window.hx?.ui?.closeOutboundConfirm?.();
      return;
    }
    const bridge = platform === "telegram" ? window.hx?.tg : window.hx?.wa;
    void bridge?.setOutboundConfirmSession?.({ enabled: true });
    return () => {
      overlayReadyRef.current = false;
      void bridge?.setOutboundConfirmSession?.({ enabled: false });
      void window.hx?.ui?.closeOutboundConfirm?.();
    };
  }, [open, platform]);

  // 点击 HX 壳层「IM 列」外（侧栏 / 顶栏 / 工具栏等）关闭译发确认
  useEffect(() => {
    if (!open) return;
    const onPtr = (e: PointerEvent) => {
      if (sendingRef.current) return;
      const root = anchorRef?.current;
      const t = e.target;
      if (!(t instanceof Node)) return;
      if (root && root.contains(t)) return;
      onCancel();
    };
    document.addEventListener("pointerdown", onPtr, true);
    return () => document.removeEventListener("pointerdown", onPtr, true);
  }, [open, anchorRef, onCancel]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !sendingRef.current) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onCancel]);

  // UI 在独立 WebContentsView 浮层；本组件只负责会话逻辑与 syncOverlay
  return null;
}
