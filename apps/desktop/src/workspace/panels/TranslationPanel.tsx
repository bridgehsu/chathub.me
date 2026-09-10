import { t } from "../../i18n/t";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Switch, Select, Badge, Alert, Button } from "@hx/ui";
import { defaultTranslationSettings } from "@hx/mock-data";
import { useAuth } from "../../auth/AuthContext";
import { desktopCapabilities } from "../../auth/rbac";
import { apiClient } from "../../api/apiClient";
import { recordDesktopAudit } from "../../api/auditApi";
import { getMe } from "../../api/authApi";
import { ApiError } from "../../api/errors";
import {
  clearAllTranslationCache,
  cancelVisibleRetranslateQueue,
  clearLocalTranslationCache,
  getTranslationReliabilityStats,
  invalidateCurrentConversationTranslationCache,
  probeTranslationLatency,
  retranslateVisibleTargets
} from "../../api/translationApi";
import {
  readGlobalLanguageSettings,
  saveConversationLanguageSettings,
  saveGlobalLanguageSettings,
  readTranslationToggles,
  saveTranslationToggles
} from "../../api/translationSettings";
import {
  clampSendTargetLang,
  DEFAULT_ALLOWED_SEND_LANGUAGES,
  normalizeAllowedSendLanguages,
  SEND_LANG_OPTIONS,
  type SendLangCode
} from "../../api/sendLanguages";
import { notifyTranslationSettingsChanged } from "../TranslationSettingsBadge";
import {
  buildTranslationPolicyAuditMetadata,
  getCachedDesktopTranslationPolicy,
  getDefaultSafeTranslationPolicy,
  loadDesktopTranslationPolicy,
  resolveDesktopTranslationPolicy,
  type TranslationPolicyLoadSource
} from "../../api/translationPolicy";

export function TranslationPanel({
  accountEnvId,
  platform = "whatsapp"
}: {
  accountEnvId: string;
  platform?: "whatsapp" | "telegram";
}) {
  const ts = defaultTranslationSettings;
  const { user, reportPermissionDenied } = useAuth();
  const caps = desktopCapabilities(user?.role ?? "Agent");
  const initialLang = readGlobalLanguageSettings();
  const initialToggles = readTranslationToggles();
  const [recvOn, setRecvOn] = useState(ts.recvOn && initialToggles.recv_on);
  const [autoDetect, setAutoDetect] = useState(ts.autoDetect);
  const [targetLang, setTargetLang] = useState(initialLang.target_lang);
  // 未拉到后端权限前默认仅英语（失败关闭），避免短暂露出全部语言
  const [allowedSendLanguages, setAllowedSendLanguages] = useState<SendLangCode[]>(() =>
    normalizeAllowedSendLanguages(user?.allowed_send_languages ?? DEFAULT_ALLOWED_SEND_LANGUAGES)
  );
  const allowedSendKey = allowedSendLanguages.join(",");
  const sendLangOptions = useMemo(() => {
    const allow = new Set(allowedSendLanguages);
    return SEND_LANG_OPTIONS.filter((opt) => allow.has(opt.value)).map((opt) => ({
      value: opt.value,
      label: t(opt.label)
    }));
  }, [allowedSendKey, allowedSendLanguages]);
  const [sendTargetLang, setSendTargetLang] = useState<string>(() =>
    clampSendTargetLang(initialLang.send_target_lang, allowedSendLanguages)
  );
  const [sourceLang, setSourceLang] = useState(initialLang.source_lang);
  const [policyState, setPolicyState] = useState<{
    policy: ReturnType<typeof getDefaultSafeTranslationPolicy>;
    source: TranslationPolicyLoadSource;
    backend_online: boolean;
  }>(() => ({
    policy: getCachedDesktopTranslationPolicy() ?? getDefaultSafeTranslationPolicy(),
    source: getCachedDesktopTranslationPolicy() ? "cache" : "default_safe",
    backend_online: false
  }));
  const [policyRefreshing, setPolicyRefreshing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [working, setWorking] = useState(false);
  const [checkResult, setCheckResult] = useState<{ tone: "success" | "warning" | "danger"; text: string } | null>(null);
  const [reliability, setReliability] = useState(getTranslationReliabilityStats());
  const [operationResult, setOperationResult] = useState<string | null>(null);
  const skipNextAutoTranslateRef = useRef(false);
  const autoTranslationRunningRef = useRef(false);
  const refreshReliability = useCallback(() => setReliability(getTranslationReliabilityStats()), []);
  const resolvedPolicy = useMemo(
    () => resolveDesktopTranslationPolicy(policyState.policy, { source_lang: sourceLang, target_lang: targetLang }),
    [policyState.policy, sourceLang, targetLang]
  );

  const refreshPolicy = useCallback(async () => {
    setPolicyRefreshing(true);
    try {
      const loaded = await loadDesktopTranslationPolicy(apiClient);
      setPolicyState(loaded);
      const storedLanguage = (() => {
        try {
          return localStorage.getItem("hx_translation_language_settings");
        } catch {
          return null;
        }
      })();
      if (!storedLanguage && loaded.source === "backend") {
        setSourceLang(loaded.policy.default_source_lang);
        setTargetLang(loaded.policy.default_target_lang);
      }
      return loaded;
    } finally {
      setPolicyRefreshing(false);
    }
  }, []);

  const runBackendTranslationCheck = async () => {
    setChecking(true);
    setCheckResult(null);
    try {
      const loaded = await refreshPolicy();
      const policy = resolveDesktopTranslationPolicy(loaded.policy, { source_lang: sourceLang, target_lang: targetLang });
      if (!policy.translation_allowed) {
        setCheckResult({ tone: "warning", text: t("后台策略暂不允许翻译请求。") });
        return;
      }
      const latencyMs = await probeTranslationLatency({ accountEnvId, targetLang });
      setCheckResult({
        tone: "success",
        text: `${policy.provider === "google" ? "Google" : "Mock"} 翻译通道可用 · ${latencyMs}ms`
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) {
        setCheckResult({ tone: "warning", text: t("后端尚未配置 Google 翻译 key，翻译通道未启用。") });
      } else if (err instanceof ApiError && err.reasonCode === "SENSITIVE_TRANSLATION_INPUT") {
        setCheckResult({ tone: "danger", text: t("翻译输入被安全策略拒绝。") });
      } else {
        setCheckResult({ tone: "danger", text: err instanceof Error ? err.message : t("翻译检查失败。") });
      }
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void refreshPolicy();
  }, [refreshPolicy]);

  // 打开面板 / 登录用户变化时，强制从 /auth/me 刷新允许发送语言
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let next = normalizeAllowedSendLanguages(user?.allowed_send_languages ?? DEFAULT_ALLOWED_SEND_LANGUAGES);
      try {
        const me = await getMe();
        if (!cancelled) {
          next = normalizeAllowedSendLanguages(me.allowed_send_languages);
        }
      } catch {
        /* 失败时沿用 auth 上下文或默认英语 */
      }
      if (cancelled) return;
      setAllowedSendLanguages(next);
      setSendTargetLang((prev) => clampSendTargetLang(prev, next));
    })();
    return () => {
      cancelled = true;
    };
    // permission_version / user_id 变化时刷新；语言列表用序列化值避免数组引用抖动
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.user_id, user?.permission_version, (user?.allowed_send_languages ?? []).join(",")]);

  useEffect(() => {
    const clamped = clampSendTargetLang(sendTargetLang, allowedSendLanguages);
    if (clamped !== sendTargetLang) setSendTargetLang(clamped);
  }, [allowedSendKey, allowedSendLanguages, sendTargetLang]);

  useEffect(() => {
    saveGlobalLanguageSettings({ source_lang: sourceLang, target_lang: targetLang, send_target_lang: sendTargetLang });
    notifyTranslationSettingsChanged();
  }, [sendTargetLang, sourceLang, targetLang]);

  useEffect(() => {
    saveTranslationToggles({ recv_on: recvOn });
    notifyTranslationSettingsChanged();
  }, [recvOn]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        // Send Guard 敏感拦截；翻译权限开启时发送拦截弹译发确认
        const outboundEnabled = user?.translation_enabled !== false;
        if (platform === "telegram") {
          await window.hx?.tg?.sendGuard?.enable?.({
            target_lang: sendTargetLang,
            source_lang: sourceLang
          });
          if (cancelled) return;
          await window.hx?.tg?.translation?.configureOutbound?.({
            enabled: outboundEnabled,
            target_lang: sendTargetLang,
            source_lang: sourceLang,
            access_token: apiClient.tokens.getAccess()
          });
        } else {
          await window.hx?.wa?.sendGuard?.enable?.();
          if (cancelled) return;
          await window.hx?.wa?.translation?.configureOutbound?.({
            enabled: outboundEnabled,
            target_lang: sendTargetLang,
            source_lang: sourceLang,
            access_token: apiClient.tokens.getAccess()
          });
        }
      } catch (err) {
        if (!cancelled) setOperationResult(err instanceof Error ? err.message : t("发送翻译配置失败"));
      }
    })();
    return () => { cancelled = true; };
  }, [platform, policyState.policy, sendTargetLang, sourceLang, user?.translation_enabled]);

  const prepareGoogleTranslationSurface = useCallback(async () => {
    if (platform === "telegram") {
      await window.hx?.tg?.translation?.restore?.();
      return;
    }
    await window.hx?.wa?.bubble?.clear?.();
    await window.hx?.wa?.translation?.restore?.();
  }, [platform]);

  const collectVisible = useCallback(async (prepareSurface = false) => {
    const bridge =
      platform === "telegram" ? window.hx?.tg?.translation : window.hx?.wa?.translation;
    if (!bridge) {
      throw new Error(platform === "telegram" ? t("Telegram 翻译桥不可用。") : t("WhatsApp 翻译桥不可用。"));
    }
    if (prepareSurface) await prepareGoogleTranslationSurface();
    const collected = await bridge.collectVisible({ target_lang: targetLang, source_lang: sourceLang, limit: 30 });
    if (collected && typeof collected === "object" && "error" in collected && (collected as { error?: string }).error) {
      throw new Error(String((collected as { error?: string }).error));
    }
    const conversationHash = collected.targets?.[0]?.conversation_fingerprint_hash;
    if (conversationHash) saveConversationLanguageSettings(conversationHash, { source_lang: sourceLang, target_lang: targetLang, send_target_lang: sendTargetLang });
    return {
      ...collected,
      targets: collected.targets ?? []
    };
  }, [platform, prepareGoogleTranslationSurface, sendTargetLang, sourceLang, targetLang]);

  const restoreVisibleTranslations = useCallback(async (message = t("已恢复原展示")) => {
    setWorking(true);
    try {
      await prepareGoogleTranslationSurface();
      setOperationResult(message);
      refreshReliability();
    } finally {
      setWorking(false);
    }
  }, [prepareGoogleTranslationSurface, refreshReliability]);

  const retranslateVisible = useCallback(async (reason: "retry" | "visible_batch", trigger: "manual" | "auto" = "manual") => {
    if (trigger !== "auto") {
      setWorking(true);
      setOperationResult(null);
    }
    try {
      const collected = await collectVisible(trigger !== "auto");
      if (trigger === "auto" && collected.targets.length === 0) return;
      const policy = resolveDesktopTranslationPolicy(policyState.policy, { source_lang: sourceLang, target_lang: targetLang });
      if (!policy.translation_allowed) {
        await recordDesktopAudit({
          action_type: policy.quota_exceeded ? "TRANSLATION_QUOTA_EXCEEDED" : "TRANSLATION_PROVIDER_DISABLED",
          reason_code: policy.reason_code,
          metadata: {
            ...buildTranslationPolicyAuditMetadata(policy),
            account_env_id: accountEnvId,
            processed_count: collected.targets.length,
            no_chat_text_logged: true,
            no_sensitive_value_logged: true
          }
        });
        if (trigger !== "auto") setOperationResult(policy.quota_exceeded ? t("后台 quota 已用尽，未调用真实翻译 provider") : t("后台已禁用翻译 provider"));
        return;
      }
      await recordDesktopAudit({
        action_type: reason === "retry" ? "TRANSLATION_RETRY_REQUESTED" : "TRANSLATION_VISIBLE_RETRANSLATE_REQUESTED",
        metadata: {
          ...buildTranslationPolicyAuditMetadata(policy),
          account_env_id: accountEnvId,
          retry_enabled: policy.retry_limit > 0,
          cache_enabled: true,
          processed_count: collected.targets.length,
          skipped_count: collected.skipped ?? 0,
          no_chat_text_logged: true,
          no_sensitive_value_logged: true
        }
      });
      const translated = await retranslateVisibleTargets(
        collected.targets.map((t) => ({
          ...t,
          target_lang: ("target_lang" in t && typeof t.target_lang === "string" && t.target_lang) || targetLang,
          source_lang: ("source_lang" in t && typeof t.source_lang === "string" && t.source_lang) || sourceLang,
          unsafe: Boolean(("unsafe" in t && t.unsafe) || false),
          locked: Boolean(("locked" in t && t.locked) || false)
        })),
        {
          accountEnvId,
          provider: policy.request_provider,
          fallbackProvider: policy.fallback_provider,
          retryCountLimit: policy.retry_limit,
          direction: "inbound",
          maxConcurrency: 2,
          platform
        }
      );
      if (platform === "telegram") {
        await window.hx?.tg?.translation?.applyResults?.(translated.results);
      } else {
        await window.hx?.wa?.translation.applyResults(translated.results);
      }
      await recordDesktopAudit({
        action_type: reason === "retry" ? "TRANSLATION_RETRY_COMPLETED" : "TRANSLATION_VISIBLE_RETRANSLATE_COMPLETED",
        metadata: {
          ...buildTranslationPolicyAuditMetadata(policy),
          account_env_id: accountEnvId,
          success_count: translated.stats.success,
          failed_count: translated.stats.failed,
          skipped_count: translated.stats.skipped,
          cache_hit: translated.stats.cache_hit,
          no_chat_text_logged: true,
          no_sensitive_value_logged: true
        }
      });
      const prefix = trigger === "auto" ? t("已自动翻译当前可见消息") : t("完成");
      setOperationResult(`${prefix} ${translated.stats.success}，失败 ${translated.stats.failed}，跳过 ${translated.stats.skipped}，缓存 ${translated.stats.cache_hit}`);
      refreshReliability();
    } catch (err) {
      await recordDesktopAudit({
        action_type: "TRANSLATION_RETRY_FAILED",
        reason_code: err instanceof ApiError ? err.reasonCode ?? err.code : "UNKNOWN_ERROR",
        metadata: {
          provider: resolvedPolicy.provider,
          source_lang: sourceLang,
          target_lang: targetLang,
          error_code: err instanceof ApiError ? err.reasonCode ?? err.code : "UNKNOWN_ERROR",
          no_chat_text_logged: true,
          no_sensitive_value_logged: true
        }
      });
      setOperationResult(err instanceof Error ? err.message : t("操作失败"));
      refreshReliability();
    } finally {
      if (trigger !== "auto") setWorking(false);
    }
  }, [accountEnvId, collectVisible, policyState.policy, refreshReliability, resolvedPolicy.provider, sourceLang, targetLang]);

  useEffect(() => {
    // TG 自动翻译由 ClientShell 常驻轮询；抽屉内再轮询会双开竞态丢 pending
    if (platform === "telegram") return;
    if (!recvOn) {
      return;
    }
    if (skipNextAutoTranslateRef.current) {
      skipNextAutoTranslateRef.current = false;
      return;
    }
    let cancelled = false;
    const tick = () => {
      if (autoTranslationRunningRef.current) return;
      autoTranslationRunningRef.current = true;
      void (async () => {
        try {
          if (cancelled) return;
          await retranslateVisible("visible_batch", "auto");
        } catch (err) {
          if (!cancelled) setOperationResult(err instanceof Error ? err.message : t("自动翻译失败"));
        } finally {
          autoTranslationRunningRef.current = false;
        }
      })();
    };
    const timer = window.setTimeout(tick, 250);
    const interval = window.setInterval(tick, 1800);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearInterval(interval);
      autoTranslationRunningRef.current = false;
    };
  }, [accountEnvId, collectVisible, platform, recvOn, retranslateVisible, sourceLang, targetLang]);

  const clearCurrentConversationCache = async () => {
    setWorking(true);
    try {
      const collected = await collectVisible();
      const conversationHash = collected.targets[0]?.conversation_fingerprint_hash;
      clearLocalTranslationCache();
      if (conversationHash) await invalidateCurrentConversationTranslationCache(conversationHash);
      await recordDesktopAudit({
        action_type: "TRANSLATION_CACHE_INVALIDATED",
        metadata: {
          provider: resolvedPolicy.provider,
          source_lang: sourceLang,
          target_lang: targetLang,
          conversation_fingerprint_hash: conversationHash ?? "conv_hash_empty_visible",
          no_chat_text_logged: true,
          no_sensitive_value_logged: true
        }
      });
      setOperationResult("当前会话翻译缓存已失效");
      refreshReliability();
    } finally {
      setWorking(false);
    }
  };

  const clearAllCache = async () => {
    if (!caps.canUseDevSafetyActions) {
      await reportPermissionDenied("TRANSLATION_CACHE_CLEAR_ALL_DENIED");
      setOperationResult("当前角色不能清空全局翻译缓存");
      return;
    }
    setWorking(true);
    try {
      clearLocalTranslationCache();
      await clearAllTranslationCache();
      await recordDesktopAudit({
        action_type: "TRANSLATION_CACHE_CLEARED",
        metadata: {
          provider: resolvedPolicy.provider,
          source_lang: sourceLang,
          target_lang: targetLang,
          no_chat_text_logged: true,
          no_sensitive_value_logged: true
        }
      });
      setOperationResult("全局翻译缓存已清空");
      refreshReliability();
    } finally {
      setWorking(false);
    }
  };

  const cancelRetryQueue = async () => {
    const result = cancelVisibleRetranslateQueue();
    await recordDesktopAudit({
      action_type: "TRANSLATION_RETRY_FAILED",
      reason_code: "TRANSLATION_RETRY_CANCELLED",
      metadata: {
        provider: resolvedPolicy.provider,
        source_lang: sourceLang,
        target_lang: targetLang,
        skipped_count: result.cancelled,
        error_code: "TRANSLATION_RETRY_CANCELLED",
        no_chat_text_logged: true,
        no_sensitive_value_logged: true
      }
    });
    setOperationResult("已取消等待中的重试队列");
    refreshReliability();
  };

  return (
    <div>
      <div className="hx-panel-section">
        <div className="hx-row" style={{ gap: "var(--hx-space-2)", flexWrap: "wrap" }}>
          <Button
            variant="primary"
            loading={working}
            onClick={() => {
              skipNextAutoTranslateRef.current = true;
              setRecvOn(true);
              void retranslateVisible("visible_batch");
            }}
          >
            {t("启用并翻译全部")}
          </Button>
          <Button variant="secondary" loading={working} onClick={() => void retranslateVisible("visible_batch")}>{t("重扫当前可见消息")}</Button>
          <Button
            variant="ghost"
            loading={working}
            onClick={() => {
              setRecvOn(false);
              void restoreVisibleTranslations(t("接收消息翻译已关闭，当前可见翻译已恢复"));
            }}
          >
            {t("关闭并恢复")}
          </Button>
          <Button variant="ghost" loading={working} onClick={() => void restoreVisibleTranslations(t("已清理旧测试标记和当前翻译标记"))}>{t("清标记")}</Button>
          <Button variant="ghost" onClick={() => { refreshReliability(); void refreshPolicy(); }}>{t("刷新状态")}</Button>
        </div>
        <div className="hx-row" style={{ gap: "var(--hx-space-2)", flexWrap: "wrap", marginTop: "var(--hx-space-2)" }}>
          <Badge tone={recvOn ? "success" : "neutral"}>{recvOn ? t("已启用") : t("未启用")}</Badge>
          <Badge tone="info">{resolvedPolicy.provider === "google" ? "Google Cloud Translation" : "Mock Translation"}</Badge>
          <Badge tone={policyState.backend_online ? "success" : "warning"}>policy {policyState.source}</Badge>
          <Badge tone="neutral">
            {t("已处理 {count}", { count: reliability.cache_hit_count + reliability.cache_miss_count })}
          </Badge>
          <Badge tone="neutral">{t("失败 {count}", { count: reliability.failure_count })}</Badge>
          <Badge tone={reliability.provider_status === "failed" ? "warning" : "success"}>
            {t("状态 {status}", { status: reliability.provider_status })}
          </Badge>
        </div>
      </div>
      <div className="hx-panel-row">
        <span>{t("接收消息翻译")}</span>
        <Switch checked={recvOn} onChange={setRecvOn} label={t("接收消息翻译")} />
      </div>
      <div className="hx-panel-row">
        <span>{t("发送翻译")}</span>
        <span className="hx-page-sub">{t("发送时译发确认（子账号权限可关）")}</span>
      </div>
      <div className="hx-panel-section">
        <div className="hx-panel-label">{t("翻译通道")}</div>
        <Badge tone={resolvedPolicy.real_provider_allowed ? "info" : "warning"}>
          {resolvedPolicy.real_provider_allowed ? "Google Cloud Translation" : resolvedPolicy.fallback_enabled ? t("后台策略使用安全兜底") : t("后台策略限制真实 provider")}
        </Badge>
      </div>
      <div className="hx-panel-section">
        <Select
          label={t("发送语言")}
          value={sendTargetLang}
          onChange={(e) => {
            const next = e.currentTarget.value;
            if (!allowedSendLanguages.includes(next as SendLangCode)) return;
            setSendTargetLang(next);
          }}
          options={sendLangOptions}
          placeholder={t("请选择")}
          disabled={sendLangOptions.length <= 1}
        />
        <span className="hx-page-sub" style={{ display: "block", marginTop: 4 }}>
          {sendLangOptions.length <= 1
            ? t("当前账号仅允许发送英语（由子账号权限配置）")
            : t("当前账号允许：{langs}", { langs: sendLangOptions.map((o) => o.label).join("、") })}
        </span>
      </div>
      <div className="hx-panel-section">
        <Select
          label={t("接收语言")}
          value={targetLang}
          onChange={(e) => setTargetLang(e.currentTarget.value)}
          placeholder={t("请选择")}
          options={[
            { value: "zh-cn", label: t("简体中文") },
            { value: "en", label: t("英语") },
            { value: "ms", label: t("马来语") },
            { value: "id", label: t("印尼语") }
          ]}
        />
      </div>
      <div className="hx-panel-section">
        <Select
          label={t("源语言")}
          value={sourceLang}
          onChange={(e) => setSourceLang(e.currentTarget.value)}
          placeholder={t("请选择")}
          options={[
            { value: "auto", label: t("自动检测") },
            { value: "en", label: t("英语") },
            { value: "zh-cn", label: t("简体中文") },
            { value: "ms", label: t("马来语") },
            { value: "id", label: t("印尼语") }
          ]}
        />
      </div>
      <div className="hx-panel-row">
        <span>{t("自动检测语言")}</span>
        <Switch checked={autoDetect} onChange={setAutoDetect} label={t("自动检测语言")} />
      </div>
      <div className="hx-panel-section">
        <Select
          label={t("翻译失败显示方式")}
          value="retry"
          placeholder={t("请选择")}
          options={[
            { value: "retry", label: t("安全失败提示") },
            { value: "code", label: t("错误代码 + 重试") }
          ]}
        />
      </div>
      <div className="hx-panel-section">
        <div className="hx-panel-label">{t("图片 / 语音翻译")}</div>
        <Badge tone="neutral">{t("混合识别 · Google Vision / Speech")}</Badge>
      </div>
      <div className="hx-panel-section">
        <div className="hx-panel-label">{t("后端翻译通道")}</div>
        <div className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
          <Badge tone={resolvedPolicy.quota_exceeded ? "danger" : "info"}>{resolvedPolicy.reason_code}</Badge>
          <Button variant="secondary" loading={checking || policyRefreshing} onClick={() => void runBackendTranslationCheck()}>{t("检查通道")}</Button>
        </div>
      </div>
      <div className="hx-panel-section">
        <div className="hx-panel-label">{t("翻译可靠性")}</div>
        <div className="hx-row" style={{ gap: "var(--hx-space-2)", flexWrap: "wrap" }}>
          <Badge tone="info">provider {reliability.provider_status}</Badge>
          <Badge tone="neutral">fallback {reliability.fallback_provider === "mock" ? t("安全兜底") : reliability.fallback_provider}</Badge>
          <Badge tone={reliability.retry_enabled ? "success" : "warning"}>retry {reliability.retry_count_limit}</Badge>
          <Badge tone={reliability.cache_enabled ? "success" : "warning"}>cache on</Badge>
          <Badge tone="neutral">hit {reliability.cache_hit_count}</Badge>
          <Badge tone="neutral">miss {reliability.cache_miss_count}</Badge>
          <Badge tone="warning">fail {reliability.failure_count}</Badge>
          <Badge tone="info">fallback {reliability.fallback_count}</Badge>
        </div>
      </div>
      <div className="hx-panel-section">
        <div className="hx-row" style={{ gap: "var(--hx-space-2)", flexWrap: "wrap" }}>
          <Button variant="secondary" loading={working} onClick={() => void retranslateVisible("retry")}>{t("重试失败翻译")}</Button>
          <Button variant="secondary" onClick={() => void cancelRetryQueue()}>{t("取消重试队列")}</Button>
          <Button variant="secondary" loading={working} onClick={() => void clearCurrentConversationCache()}>{t("清当前会话翻译缓存")}</Button>
          {caps.canUseDevSafetyActions && <Button variant="secondary" loading={working} onClick={() => void clearAllCache()}>{t("清全部翻译缓存")}</Button>}
          <Button variant="secondary" loading={working} onClick={() => void restoreVisibleTranslations()}>{t("恢复原展示")}</Button>
        </div>
      </div>
      {operationResult && <Alert tone={operationResult.includes(t("失败")) || operationResult.includes(t("不能")) ? "warning" : "success"}>{operationResult}</Alert>}
      {checkResult && <Alert tone={checkResult.tone}>{checkResult.text}</Alert>}
      <Alert tone="info">{t("接收翻译可自动扫描可见消息；发送时若账号开启翻译预览功能，非英文内容会弹出译发确认条（英文直发）。敏感内容会被拦截，不会发送原文。")}</Alert>
    </div>
  );
}
