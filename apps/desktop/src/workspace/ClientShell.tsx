import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useWorkspace } from "../state/useWorkspace";
import { PlatformRail } from "./PlatformRail";
import { EnvSidebar } from "./EnvSidebar";
import { ConversationList } from "./ConversationList";
import { ChatArea } from "./ChatArea";
import { WhatsAppHost } from "./WhatsAppHost";
import { Drawer, Modal, Button, Input } from "@hx/ui";
import { Toolbar } from "./Toolbar";
import { TranslationPanel } from "./panels/TranslationPanel";
import { ProfilePanel } from "./panels/ProfilePanel";
import { SessionPanel } from "./panels/SessionPanel";
import { AiAssistantPanel } from "./panels/AiAssistantPanel";
import { MaterialPanel } from "./panels/MaterialPanel";
import { SessionConfigModal } from "./modals/SessionConfigModal";
import { createFingerprintSnapshot, resolveFingerprintInstance } from "./modals/tabs/FingerprintTab";
import { TranslateConfirmModal } from "./modals/TranslateConfirmModal";
import { TtsGenerateModal } from "./modals/TtsGenerateModal";
import { TtsVoiceSampleModal } from "./modals/TtsVoiceSampleModal";
import { TranslationLatencyBadge } from "./TranslationLatencyBadge";
import { TranslationSettingsBadge } from "./TranslationSettingsBadge";
import { ImPage } from "../im/ImPage";
import { openImSocket } from "../im/imSocket";
import type { ToolPanel } from "../state/useWorkspace";
import type { AuthUser } from "../api/types";
import type { AuditSyncStatus } from "../api/auditApi";
import { apiClient } from "../api/apiClient";
import { recordDesktopAudit, desktopAuditMetadataForUser } from "../api/auditApi";
import { retranslateVisibleTargets, recognizeAndTranslateMedia } from "../api/translationApi";
import { ApiError } from "../api/errors";
import { readGlobalLanguageSettings, readTranslationToggles } from "../api/translationSettings";
import {
  buildTranslationPolicyAuditMetadata,
  loadDesktopTranslationPolicy,
  resolveDesktopTranslationPolicy
} from "../api/translationPolicy";
import {
  syncTranslationRulesFromBackend,
  TRANSLATION_RULES_SYNC_MS
} from "../translation/glossaryRules";
import { useUpdateGate } from "../app/UpdateProvider";
import {
  createGroupRemote,
  loadCachedGroups,
  loadCollapsedGroupIds,
  loadSessionEnvironments,
  moveEnvironmentRemote,
  renameEnvironmentRemote,
  renameGroupRemote,
  deleteEnvironmentRemote,
  deleteGroupRemote,
  saveCachedGroups,
  saveCollapsedGroupIds,
  saveLocalSessionEnvironments,
  applyEnvSyncTimes,
  loadFingerprintConfigs,
  saveFingerprintConfig,
  markFingerprintDirty,
  clearFingerprintDirty,
  syncSessionEnvironmentsFromServer
} from "./sessionEnvironments";
import { launchSession, loadProxyConfigs, loadProtocolConfigs, saveProxyConfig, saveProtocolConfig } from "./launchSession";
import { defaultTranslationSettings } from "@hx/mock-data";
import type { Group } from "@hx/shared-types";
import { fetchSessionEnvBootstrap, patchSessionEnvironment } from "../api/sessionEnvApi";
import type { FingerprintSnapshot } from "../api/sessionEnvApi";
import type { SessionLaunchPayload } from "./modals/SessionConfigModal";

const PANEL_TITLE: Record<ToolPanel, string> = {
  translation: "翻译设置",
  profile: "客户画像",
  session: "会话信息",
  ai: "AI 助手",
  material: "素材库"
};

function fingerprintSaveFailureMessage(error: unknown, afterSaveAction: string): string {
  const prefix = `指纹环境保存到数据库失败，${afterSaveAction}。`;
  if (error instanceof ApiError) {
    const status = error.status ? `HTTP ${error.status}` : "未建立 HTTP 连接";
    const reason = error.reasonCode ? `（${error.reasonCode}）` : "";
    return `${prefix}\n${status}：${error.message}${reason}`;
  }
  return `${prefix}\n发生未知错误，请查看桌面端和后端日志。`;
}

export interface ClientShellProps {
  user: AuthUser;
  backendOnline: boolean;
  auditStatus: AuditSyncStatus | null;
  onLogout: () => Promise<void>;
  onPermissionDenied: (reasonCode: string) => Promise<void>;
}

/** 客户端四栏主外壳（T2.2 骨架）。五个区域在 T2.3–T2.7 逐步填充。 */
export function ClientShell({ user, backendOnline, auditStatus, onLogout, onPermissionDenied }: ClientShellProps) {
  const { currentVersion } = useUpdateGate();
  const open = new URLSearchParams(window.location.search).get("open");
  const ws = useWorkspace({
    activePanel: open === "ai" ? "ai" : null,
    sessionConfigOpen: open === "session",
    translateConfirmOpen: open === "confirm",
    composer: open === "confirm" ? "你好，最近怎么样？" : ""
  });
  const [sessionEnvs, setSessionEnvs] = useState(() => loadSessionEnvironments(user));
  const [envGroups, setEnvGroups] = useState<Group[]>(() => loadCachedGroups(user));
  const [collapsedGroupIds, setCollapsedGroupIds] = useState(() => loadCollapsedGroupIds(user));
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState("新分组");
  const [deleteConfirm, setDeleteConfirm] = useState<
    | { kind: "group"; id: string; name: string; sessionCount: number }
    | { kind: "env"; id: string; name: string }
    | null
  >(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [imOpen, setImOpen] = useState(false);
  const [envSidebarCollapsed, setEnvSidebarCollapsed] = useState(false);
  /** 桌面窗口全屏：保留顶栏与侧栏，仅放大工作区 */
  const [windowFullscreen, setWindowFullscreen] = useState(false);
  const [fingerprintConfigs, setFingerprintConfigs] = useState(() => loadFingerprintConfigs(user));
  const [proxyConfigs, setProxyConfigs] = useState(() => loadProxyConfigs(user));
  const [protocolConfigs, setProtocolConfigs] = useState(() => loadProtocolConfigs(user));
  const [sessionConfigMode, setSessionConfigMode] = useState<"create" | "edit">("create");
  const [editingEnvId, setEditingEnvId] = useState<string | null>(null);
  const [fingerprintInfoEnvId, setFingerprintInfoEnvId] = useState<string | null>(null);
  const [fingerprintInfoSnapshot, setFingerprintInfoSnapshot] = useState<FingerprintSnapshot | null>(null);
  const [outboundPreview, setOutboundPreview] = useState<{ original: string } | null>(null);
  const [outboundSending, setOutboundSending] = useState(false);
  const autoReceiveTranslationRunningRef = useRef(false);
  const mediaTranslationRunningRef = useRef(false);
  useEffect(() => {
    const next = loadSessionEnvironments(user);
    setSessionEnvs(next);
    setEnvGroups(loadCachedGroups(user));
    setCollapsedGroupIds(loadCollapsedGroupIds(user));
    if (!next.some((e) => e.id === ws.selectedEnvId)) ws.setSelectedEnvId(next[0]?.id ?? "");
  }, [user.tenant_id, user.user_id, user.nickname]);

  useEffect(() => {
    if (!backendOnline) return;
    let cancelled = false;
    void (async () => {
      const local = loadSessionEnvironments(user);
      const synced = await syncSessionEnvironmentsFromServer(user, local);
      if (cancelled || !synced) return;
      setEnvGroups(synced.groups);
      setSessionEnvs(synced.envs);
      setFingerprintConfigs(loadFingerprintConfigs(user));
      setProxyConfigs(loadProxyConfigs(user));
      setProtocolConfigs(loadProtocolConfigs(user));
      if (!synced.envs.some((e) => e.id === ws.selectedEnvId)) {
        ws.setSelectedEnvId(synced.envs[0]?.id ?? "");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user.tenant_id, user.user_id, backendOnline]);

  // 常连 realtime：接管状态变更立刻刷新遮罩（不依赖 5s 轮询）
  useEffect(() => {
    const handle = openImSocket((ev) => {
      if (ev.event === "takeover.changed") {
        void window.hx?.takeover?.refresh?.();
      }
    });
    return () => handle.close();
  }, [user.user_id]);

  // 心跳成功：按环境更新「最近同步」（与接管桌面会话上报一致）
  useEffect(() => {
    const bridge = window.hx?.presence;
    if (!bridge?.onSynced) return;
    return bridge.onSynced((payload) => {
      const envs = Array.isArray(payload?.envs) ? payload.envs : [];
      if (envs.length === 0) return;
      setSessionEnvs((prev) => {
        const next = applyEnvSyncTimes(prev, envs);
        if (next !== prev) saveLocalSessionEnvironments(user, next);
        return next;
      });
    });
  }, [user]);

  const env = sessionEnvs.find((e) => e.id === ws.selectedEnvId);
  const envLoggedOut = env?.loginStatus === "logged_out";
  const launchNewSession = (payload: SessionLaunchPayload) => {
    void (async () => {
      try {
        const fallbackGroupId = envGroups.find((g) => g.isDefault)?.id || envGroups[0]?.id;
        const targetGroupId =
          (payload.groupId && envGroups.some((g) => g.id === payload.groupId) ? payload.groupId : null)
          || fallbackGroupId;
        const fingerprint = await resolveFingerprintInstance(payload.fingerprint);
        const result = await launchSession({
          user,
          sessionEnvs,
          defaultGroupId: targetGroupId,
          fingerprint,
          proxy: payload.proxy,
          protocol: payload.protocol
        });
        setSessionEnvs(result.nextEnvs);
        setFingerprintConfigs(result.fingerprintConfigs);
        setProxyConfigs(result.proxyConfigs);
        setProtocolConfigs(result.protocolConfigs);
        ws.setSelectedEnvId(result.nextEnv.id);
        setSessionConfigMode("create");
        setEditingEnvId(null);
        ws.closeSessionConfig();
      } catch (error) {
        window.alert(fingerprintSaveFailureMessage(error, "未启动 WebUI"));
      }
    })();
  };

  const openEditFingerprint = (envId: string) => {
    hideNativeViewForOverlay();
    setSessionConfigMode("edit");
    setEditingEnvId(envId);
    ws.openSessionConfig();
  };

  const viewFingerprintInfo = (envId: string) => {
    hideNativeViewForOverlay();
    void (async () => {
      try {
        const data = await fetchSessionEnvBootstrap();
        const saved = data.environments.find((environment) => environment.id === envId)?.fingerprint?.snapshot ?? null;
        setFingerprintInfoSnapshot(saved);
      } catch {
        // 离线时仅作为回退读取本地已同步副本；在线展示始终以数据库返回为准。
        setFingerprintInfoSnapshot(fingerprintConfigs[envId]?.snapshot ?? null);
      }
      setFingerprintInfoEnvId(envId);
    })();
  };

  const saveExistingFingerprint = (payload: SessionLaunchPayload) => {
    const envId = editingEnvId;
    if (!envId) return;
    const { fingerprint, proxy, protocol } = payload;
    void (async () => {
      // 任何保存都会形成新的固定指纹实例，并在启动前解析具体参数。
      const nextFingerprint = await resolveFingerprintInstance({ ...fingerprint, snapshot: createFingerprintSnapshot() });
      saveFingerprintConfig(user, envId, nextFingerprint);
      saveProxyConfig(user, envId, proxy);
      saveProtocolConfig(user, envId, protocol);
      setFingerprintConfigs(loadFingerprintConfigs(user));
      setProxyConfigs(loadProxyConfigs(user));
      setProtocolConfigs(loadProtocolConfigs(user));
      const nextEnvs = sessionEnvs.map((e) =>
        e.id === envId
          ? { ...e, fingerprintOn: nextFingerprint.enabled !== false, proxyOn: proxy.enabled === true }
          : e
      );
      setSessionEnvs(nextEnvs);
      saveLocalSessionEnvironments(user, nextEnvs);

      let patchedOnline = false;
      let saveError: unknown;
      try {
        await patchSessionEnvironment(envId, { fingerprint: nextFingerprint, proxy, protocol });
        clearFingerprintDirty(user, envId);
        patchedOnline = true;
      } catch (error) {
        saveError = error;
        markFingerprintDirty(user, envId);
      }

      if (!patchedOnline) {
        window.alert(fingerprintSaveFailureMessage(saveError, "未将新配置传入 WebUI"));
        return;
      }

      const wa = window.hx?.wa;
      if (wa && ws.selectedEnvId === envId) {
        const rebuilt = await wa.rebuildEnvironment({
          tenant_id: user.tenant_id,
          user_id: user.user_id,
          role: user.role,
          account_env_id: envId,
          fingerprint: nextFingerprint,
          proxy
        });
        if (rebuilt.rebuilt) {
          await recordDesktopAudit({
            action_type: "SESSION_ENV_FINGERPRINT_APPLIED",
            reason_code: "SESSION_ENV_FINGERPRINT_APPLIED",
            metadata: {
              ...desktopAuditMetadataForUser(user),
              account_env_id: envId,
              status: "applied",
              enabled: nextFingerprint.enabled !== false,
              os: nextFingerprint.os,
              bluetooth: nextFingerprint.bluetooth,
              webrtc: nextFingerprint.webrtc,
              proxy_enabled: proxy.enabled === true,
              protocol_enabled: protocol.enabled === true,
              ...(rebuilt.fingerprint_runtime?.config_digest
                ? { config_digest: rebuilt.fingerprint_runtime.config_digest }
                : {}),
              ua_len: nextFingerprint.user_agent?.length ?? 0,
              backend_synced: patchedOnline,
              no_chat_text_logged: true
            }
          });
        }
      }

      setSessionConfigMode("create");
      setEditingEnvId(null);
      ws.closeSessionConfig();
    })();
  };

  const handleNewGroup = () => {
    hideNativeViewForOverlay();
    setNewGroupName("新分组");
    setNewGroupOpen(true);
  };

  const submitNewGroup = () => {
    const name = newGroupName.trim();
    if (!name) return;
    setNewGroupOpen(false);
    void (async () => {
      try {
        const group = await createGroupRemote(user, name);
        const next = [...envGroups.filter((g) => g.id !== group.id), group];
        setEnvGroups(next);
        saveCachedGroups(user, next);
      } catch {
        const id =
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? `g-local-${crypto.randomUUID()}`
            : `g-local-${Date.now()}`;
        const group: Group = { id, name };
        const next = [...envGroups, group];
        setEnvGroups(next);
        saveCachedGroups(user, next);
      }
    })();
  };

  const handleRenameGroup = (groupId: string, name: string) => {
    void (async () => {
      try {
        const group = await renameGroupRemote(user, groupId, name);
        const next = envGroups.map((g) => (g.id === groupId ? group : g));
        setEnvGroups(next);
        saveCachedGroups(user, next);
      } catch {
        const next = envGroups.map((g) => (g.id === groupId ? { ...g, name } : g));
        setEnvGroups(next);
        saveCachedGroups(user, next);
      }
    })();
  };

  const handleRenameEnv = (envId: string, name: string) => {
    const target = sessionEnvs.find((e) => e.id === envId);
    if (!target) return;
    void (async () => {
      const updated = await renameEnvironmentRemote(user, target, name);
      const next = sessionEnvs.map((e) => (e.id === envId ? updated : e));
      setSessionEnvs(next);
      saveLocalSessionEnvironments(user, next);
    })();
  };

  const handleMoveEnv = (envId: string, groupId: string) => {
    const target = sessionEnvs.find((e) => e.id === envId);
    if (!target) return;
    void (async () => {
      const updated = await moveEnvironmentRemote(user, target, groupId);
      const next = sessionEnvs.map((e) => (e.id === envId ? updated : e));
      setSessionEnvs(next);
      saveLocalSessionEnvironments(user, next);
    })();
  };

  const requestDeleteGroup = (groupId: string) => {
    const group = envGroups.find((g) => g.id === groupId);
    if (!group || group.isDefault) return;
    hideNativeViewForOverlay();
    setDeleteError(null);
    setDeleteConfirm({
      kind: "group",
      id: group.id,
      name: group.name,
      sessionCount: sessionEnvs.filter((e) => e.groupId === group.id).length
    });
  };

  const requestDeleteEnv = (envId: string) => {
    const env = sessionEnvs.find((e) => e.id === envId);
    if (!env) return;
    hideNativeViewForOverlay();
    setDeleteError(null);
    setDeleteConfirm({ kind: "env", id: env.id, name: env.name });
  };

  const closeDeleteConfirm = () => {
    if (deleteBusy) return;
    setDeleteConfirm(null);
    setDeleteError(null);
  };

  const confirmDelete = () => {
    if (!deleteConfirm || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    void (async () => {
      try {
        if (deleteConfirm.kind === "group") {
          const result = await deleteGroupRemote(user, deleteConfirm.id);
          if (!result.ok) {
            setDeleteError(result.error);
            return;
          }
          const nextGroups = envGroups.filter((g) => g.id !== deleteConfirm.id);
          const nextEnvs = sessionEnvs.filter((e) => e.groupId !== deleteConfirm.id);
          setEnvGroups(nextGroups);
          setSessionEnvs(nextEnvs);
          setFingerprintConfigs(loadFingerprintConfigs(user));
          setProxyConfigs(loadProxyConfigs(user));
          setProtocolConfigs(loadProtocolConfigs(user));
          if (!nextEnvs.some((e) => e.id === ws.selectedEnvId)) {
            ws.setSelectedEnvId(nextEnvs[0]?.id ?? "");
          }
        } else {
          const result = await deleteEnvironmentRemote(user, deleteConfirm.id);
          if (!result.ok) {
            setDeleteError(result.error);
            return;
          }
          const nextEnvs = sessionEnvs.filter((e) => e.id !== deleteConfirm.id);
          setSessionEnvs(nextEnvs);
          setFingerprintConfigs(loadFingerprintConfigs(user));
          setProxyConfigs(loadProxyConfigs(user));
          setProtocolConfigs(loadProtocolConfigs(user));
          if (ws.selectedEnvId === deleteConfirm.id) {
            ws.setSelectedEnvId(nextEnvs[0]?.id ?? "");
          }
        }
        setDeleteConfirm(null);
      } finally {
        setDeleteBusy(false);
      }
    })();
  };

  const handleToggleGroupCollapsed = (groupId: string) => {
    setCollapsedGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      saveCollapsedGroupIds(user, next);
      return next;
    });
  };

  // MVP 2：Electron 桥存在则进入 WhatsApp 容器模式；纯浏览器或 ?mock 时回退 MVP 1 mock 聊天区。
  const params = new URLSearchParams(window.location.search);
  const waBridge = typeof window !== "undefined" ? window.hx?.wa : undefined;
  const waMode = Boolean(waBridge) && !params.has("mock");
  // WebContentsView 属于原生层，React 状态更新到 WhatsAppHost 前先同步隐藏，
  // 防止首次打开新增会话/新增分组时被原生 WebUI 短暂盖住。
  const hideNativeViewForOverlay = () => {
    if (waMode) window.hx?.wa?.setVisible(false);
  };
  const [presetTtsTemplateId, setPresetTtsTemplateId] = useState<string | undefined>(undefined);
  // 含 imOpen：WebContentsView 是原生层，盖过 React z-index，必须 setVisible(false) 才能露出内聊页。
  const overlayOpen =
    imOpen ||
    newGroupOpen ||
    deleteConfirm !== null ||
    fingerprintInfoEnvId !== null ||
    ws.activePanel !== null ||
    ws.sessionConfigOpen ||
    ws.translateConfirmOpen ||
    // 译发预览弹窗期间隐藏 WA；确认发送前会先露出 WA，避免 replace_failed
    (Boolean(outboundPreview) && !outboundSending) ||
    ws.ttsGenerateOpen ||
    ws.ttsVoiceSampleOpen;

  // Mac：抽屉一开就同步藏原生 WA（只走 setVisible→主进程 offscreen hide）
  useLayoutEffect(() => {
    if (!waMode) return;
    const bridge = window.hx?.wa;
    if (!bridge?.setVisible) return;
    if (overlayOpen) {
      bridge.setVisible(false);
    }
  }, [waMode, overlayOpen]);

  useEffect(() => {
    if (!waMode) return;
    let cancelled = false;
    void (async () => {
      const bridge = window.hx?.wa;
      const settings = readGlobalLanguageSettings();
      try {
        // 始终启用 Send Guard（敏感拦截）；发送翻译改走「译发」按钮
        await bridge?.sendGuard?.enable?.();
        if (cancelled) return;
        await bridge?.translation?.configureOutbound?.({
          enabled: false,
          target_lang: settings.send_target_lang,
          source_lang: settings.source_lang,
          access_token: apiClient.tokens.getAccess()
        });
      } catch {
        /* Translation send guard remains fail-closed in the page guard. */
      }
    })();
    return () => { cancelled = true; };
  }, [user.user_id, waMode, ws.selectedEnvId]);

  // 管理端增删改 DLP/保护词/黑名单后，桌面定时拉取（约 15s），无需手动点刷新
  useEffect(() => {
    if (!waMode) return;
    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      void syncTranslationRulesFromBackend().catch(() => undefined);
    };
    tick();
    const timer = window.setInterval(tick, TRANSLATION_RULES_SYNC_MS);
    const onFocus = () => tick();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [waMode, user.user_id]);

  // WA「译发」按钮 → 打开预览弹窗
  useEffect(() => {
    if (!waMode) return;
    const off = window.hx?.wa?.onOutboundTranslatePreview?.((payload) => {
      const text = String(payload?.text || "").trim();
      if (!text) return;
      setOutboundPreview({ original: text });
    });
    return () => { off?.(); };
  }, [waMode]);

  useEffect(() => {
    if (!waMode || !defaultTranslationSettings.recvOn) return;
    let cancelled = false;
    const tick = () => {
      if (autoReceiveTranslationRunningRef.current) return;
      autoReceiveTranslationRunningRef.current = true;
      void (async () => {
        try {
          if (!readTranslationToggles().recv_on) return;
          const bridge = window.hx?.wa?.translation;
          if (!bridge) return;
          const settings = readGlobalLanguageSettings();
          const loadedPolicy = await loadDesktopTranslationPolicy(apiClient);
          const policy = resolveDesktopTranslationPolicy(loadedPolicy.policy, {
            source_lang: settings.source_lang,
            target_lang: settings.target_lang
          });
          if (!policy.translation_allowed) {
            await recordDesktopAudit({
              action_type: policy.quota_exceeded ? "TRANSLATION_QUOTA_EXCEEDED" : "TRANSLATION_PROVIDER_DISABLED",
              reason_code: policy.reason_code,
              metadata: {
                ...buildTranslationPolicyAuditMetadata(policy),
                account_env_id: ws.selectedEnvId,
                no_chat_text_logged: true
              }
            });
            return;
          }
          const collected = await bridge.collectVisible({
            target_lang: policy.target_lang,
            source_lang: policy.source_lang,
            limit: 30
          });
          const targets = collected.targets ?? [];
          if (cancelled || targets.length === 0) return;
          const conversationHash = targets[0]?.conversation_fingerprint_hash ?? "conv_hash_empty_visible";
          await recordDesktopAudit({
            action_type: "TRANSLATION_VISIBLE_RETRANSLATE_REQUESTED",
            metadata: {
              ...buildTranslationPolicyAuditMetadata(policy),
              account_env_id: ws.selectedEnvId,
              conversation_fingerprint_hash: conversationHash,
              processed_count: targets.length,
              no_chat_text_logged: true
            }
          });
          const translated = await retranslateVisibleTargets(targets, {
            accountEnvId: ws.selectedEnvId,
            provider: policy.request_provider,
            fallbackProvider: policy.fallback_provider,
            retryCountLimit: policy.retry_limit,
            direction: "inbound",
            maxConcurrency: 2
          });
          if (cancelled) return;
          await bridge.applyResults(translated.results);
          await recordDesktopAudit({
            action_type: "TRANSLATION_VISIBLE_RETRANSLATE_COMPLETED",
            metadata: {
              ...buildTranslationPolicyAuditMetadata(policy),
              account_env_id: ws.selectedEnvId,
              conversation_fingerprint_hash: conversationHash,
              success_count: translated.stats.success,
              failed_count: translated.stats.failed,
              skipped_count: translated.stats.skipped,
              cache_hit: translated.stats.cache_hit,
              no_chat_text_logged: true
            }
          });
        } catch {
          await recordDesktopAudit({
            action_type: "TRANSLATION_RETRY_FAILED",
            metadata: {
              account_env_id: ws.selectedEnvId,
              error_code: "AUTO_RECEIVE_TRANSLATION_FAILED",
              no_chat_text_logged: true
            }
          });
        } finally {
          autoReceiveTranslationRunningRef.current = false;
        }
      })();
    };
    const timer = window.setTimeout(tick, 400);
    const interval = window.setInterval(tick, 1800);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearInterval(interval);
      autoReceiveTranslationRunningRef.current = false;
    };
  }, [user.user_id, waMode, ws.selectedEnvId]);

  // 图片/语音翻译：独立轮询（不依赖文本自动翻译开关拦截后的早退），失败弹 toast
  useEffect(() => {
    if (!waMode) return;
    let cancelled = false;
    const toast = (message: string, tone: "info" | "danger" = "info", ms = 2800) => {
      void window.hx?.wa?.translation?.showToast?.({ message, tone, ms });
    };
    const mediaErrorMessage = (e: unknown): string => {
      if (e instanceof ApiError) {
        const reason = e.reasonCode || "";
        const blob = `${reason} ${e.message} ${e.code}`;
        if (/MEDIA_PROVIDER_NOT_CONFIGURED|PROVIDER_NOT_CONFIGURED|google_api_key/i.test(blob)) {
          return "未启用图片/语音翻译，或 Google API Key 未配置";
        }
        if (/PROVIDER_AUTH_FAILED/i.test(blob)) {
          return "Google Vision/Speech API 未启用或 Key 无权限，请在 GCP 开通对应 API";
        }
        if (/UNSUPPORTED_AUDIO/i.test(blob)) return "音频格式无法识别，请先播放语音后再试";
        if (/PROVIDER_TIMEOUT/i.test(blob)) return "识别超时，请稍后重试";
        if (/PROVIDER_RATE_LIMITED/i.test(blob)) return "识别限流或配额不足，请稍后重试";
        if (/PROVIDER_NETWORK_ERROR|media_recognize_failed/i.test(blob)) {
          return "调用 Google 识别失败，请检查后端出站网络/代理";
        }
        if (/translate_failed/i.test(blob)) return "已识别但翻译失败，请稍后重试";
        if (/NO_TEXT_DETECTED|no_text/i.test(blob)) return "未识别到文字内容";
        if (/media_too_large|413/i.test(blob)) return "媒体文件过大，请压缩后重试";
        if (/media_extract/i.test(blob)) return "无法读取图片/语音内容，请确保预览已显示后再试";
        if (e.code === "network") return "无法连接后端，请确认服务已启动";
        // 后端若返回了安全 message，优先展示（避免笼统「服务异常」）
        if (e.message && e.message !== "服务异常，请稍后重试。" && e.message !== "请求参数不合法。") {
          return e.message;
        }
        return e.message || "识别翻译失败";
      }
      const msg = e instanceof Error ? e.message : String(e);
      if (/not_configured|provider|api.?key/i.test(msg)) return "未启用图片/语音翻译，或 Google API Key 未配置";
      if (/timeout|Timeout/i.test(msg)) return "识别超时，请稍后重试";
      return msg || "识别翻译失败";
    };
    const withTimeout = <T,>(p: Promise<T>, ms: number, label: string): Promise<T> =>
      new Promise((resolve, reject) => {
        const t = window.setTimeout(() => reject(new Error(label)), ms);
        p.then(
          (v) => {
            window.clearTimeout(t);
            resolve(v);
          },
          (e) => {
            window.clearTimeout(t);
            reject(e);
          }
        );
      });
    const tick = () => {
      if (mediaTranslationRunningRef.current) return;
      mediaTranslationRunningRef.current = true;
      void (async () => {
        try {
          const bridge = window.hx?.wa?.translation;
          if (!bridge?.drainMediaRequests) return;
          const drained = await bridge.drainMediaRequests();
          if (cancelled) return;
          if (drained?.deferred_login) {
            await bridge.resetStuckMedia?.();
            toast("WhatsApp 未就绪，请完成登录后再试识别翻译", "danger", 3600);
            return;
          }
          if (drained?.error) {
            await bridge.resetStuckMedia?.();
            toast("读取媒体失败，请稍后重试", "danger", 3600);
            return;
          }
          const mediaReqs = drained?.requests ?? [];
          const mediaErrors = drained?.errors ?? [];
          if (!mediaReqs.length && !mediaErrors.length) return;

          const settings = readGlobalLanguageSettings();
          const loadedPolicy = await loadDesktopTranslationPolicy(apiClient);
          const policy = resolveDesktopTranslationPolicy(loadedPolicy.policy, {
            source_lang: settings.source_lang,
            target_lang: settings.target_lang
          });

          if (mediaErrors.length) {
            const mapped = mediaErrors.map((err) => ({
              message_id: err.message_id,
              kind: (err.kind === "audio" ? "audio" : "image") as "image" | "audio",
              ok: false as const,
              error_code: err.error,
              error_safe_message:
                err.error === "media_extract_timeout"
                  ? "读取媒体超时，请确保预览已显示后再试"
                  : err.error === "viewer_image_not_ready"
                    ? "请保持大图打开，待图片加载清晰后再点「翻译图片」"
                  : err.error === "media_extract_failed"
                    ? "无法读取图片内容，请点开大图加载完成后再试"
                    : "媒体翻译请求无效"
            }));
            await bridge.applyMediaResults?.(mapped);
            // 提取失败时按钮已在页面侧重置；仍 toast 提示
            toast(mapped[0]?.error_safe_message || "媒体翻译失败", "danger", 3200);
          }

          for (const req of mediaReqs) {
            if (cancelled) break;
            await bridge.setMediaBusy?.({ message_id: req.message_id, kind: req.kind, busy: true });
            if (!policy.translation_allowed) {
              const msg = policy.quota_exceeded ? "翻译配额已用尽" : "当前策略不允许翻译";
              await bridge.applyMediaResults?.([{
                message_id: req.message_id,
                kind: req.kind,
                ok: false,
                error_code: policy.reason_code,
                error_safe_message: msg
              }]);
              toast(msg, "danger", 3200);
              continue;
            }
            if (!backendOnline) {
              const msg = "后端离线，无法识别翻译";
              await bridge.applyMediaResults?.([{
                message_id: req.message_id,
                kind: req.kind,
                ok: false,
                error_code: "BACKEND_OFFLINE",
                error_safe_message: msg
              }]);
              toast(msg, "danger", 3200);
              continue;
            }
            try {
              toast(req.kind === "image" ? "正在识别图片并翻译…" : "正在转写语音并翻译…", "info", 1600);
              // 语音：抽媒体+转 WAV+上传+Speech（40s 音频常需 40–90s），桌面墙钟须大于后端 STT 超时
              const recognizeBudgetMs = req.kind === "audio" ? 150_000 : 60_000;
              const recognized = await withTimeout(
                recognizeAndTranslateMedia({
                  kind: req.kind,
                  mime_type: req.mime_type,
                  content_base64: req.content_base64,
                  media_fingerprint_hash: req.media_fingerprint_hash,
                  message_fingerprint_hash: req.message_fingerprint_hash,
                  target_lang: policy.target_lang,
                  source_lang: "auto",
                  platform: "whatsapp",
                  account_env_id: ws.selectedEnvId,
                  fallback_provider: policy.fallback_provider
                }),
                recognizeBudgetMs,
                "media_recognize_timeout"
              );
              const applyOut = await bridge.applyMediaResults?.([{
                message_id: req.message_id,
                kind: req.kind,
                ok: true,
                recognized_text: recognized.recognized_text,
                translated_text: recognized.translated_text,
                skipped_same_language: recognized.skipped_same_language
              }]);
              const stashed = Number((applyOut as { stashed?: number } | undefined)?.stashed || 0);
              const skipped = Number((applyOut as { skipped?: number } | undefined)?.skipped || 0);
              if (stashed > 0) {
                // 已暂存：滚回历史消息时会自动挂上，无需再点
                await bridge.setMediaBusy?.({ message_id: req.message_id, kind: req.kind, busy: false });
              } else if (applyOut && typeof applyOut === "object" && skipped > 0) {
                await bridge.setMediaBusy?.({ message_id: req.message_id, kind: req.kind, busy: false });
                toast("识别完成，但未找到对应气泡，请滚回该消息查看", "danger", 3600);
              }
            } catch (e) {
              const msg = mediaErrorMessage(e);
              const applyOut = await bridge.applyMediaResults?.([{
                message_id: req.message_id,
                kind: req.kind,
                ok: false,
                error_code: e instanceof ApiError ? (e.reasonCode || e.code) : "MEDIA_RECOGNIZE_FAILED",
                error_safe_message: msg
              }]);
              if (applyOut && typeof applyOut === "object" && Number((applyOut as { skipped?: number }).skipped || 0) > 0) {
                await bridge.setMediaBusy?.({ message_id: req.message_id, kind: req.kind, busy: false });
              }
              toast(msg, "danger", 3600);
            }
          }
        } catch (e) {
          try {
            await window.hx?.wa?.translation?.resetStuckMedia?.();
          } catch {
            /* ignore */
          }
          toast(mediaErrorMessage(e), "danger", 3200);
        } finally {
          mediaTranslationRunningRef.current = false;
        }
      })();
    };
    const timer = window.setTimeout(tick, 500);
    const interval = window.setInterval(tick, 1000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearInterval(interval);
      mediaTranslationRunningRef.current = false;
    };
  }, [waMode, ws.selectedEnvId, backendOnline]);

  const exitWindowFullscreen = () => setWindowFullscreen(false);
  const toggleWindowFullscreen = () => {
    setWindowFullscreen((v) => {
      const next = !v;
      if (next) ws.closePanel();
      return next;
    });
  };

  useEffect(() => {
    if (!windowFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        exitWindowFullscreen();
      }
    };
    window.addEventListener("keydown", onKey);
    const offMain = window.hx?.wa?.onExitExpand?.(() => exitWindowFullscreen());
    window.hx?.wa?.setChromeExpanded?.(true);
    return () => {
      window.removeEventListener("keydown", onKey);
      offMain?.();
      window.hx?.wa?.setChromeExpanded?.(false);
    };
  }, [windowFullscreen]);

  return (
    <div
      className={[
        "hx-root",
        "hx-starfield",
        "hx-shell-wrap",
        windowFullscreen ? "hx-shell-wrap--window-fullscreen" : ""
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="hx-authbar">
        <span>HX 子账号 <b>{user.username}</b></span>
        <span>当前版本 <b>{currentVersion}</b></span>
        <span>角色 <b>{user.role}</b></span>
        <span>Tenant <b>{user.tenant_id}</b></span>
        <span>Backend <b>{backendOnline ? "online" : "offline"}</b></span>
        <span>Audit <b>{auditStatus ?? "idle"}</b></span>
        {!backendOnline && <span className="hx-authbar__warn">后台不可用，DLP / Send Guard 继续本地生效</span>}
        <span className="hx-authbar__spacer" />
        <TranslationSettingsBadge />
        <TranslationLatencyBadge accountEnvId={ws.selectedEnvId} backendOnline={backendOnline} />
        <button className="hx-authbar__logout" onClick={() => void onLogout()}>退出 HX</button>
      </div>
      <div
        className={[
          "hx-shell",
          waMode ? "hx-shell--wa" : "",
          envSidebarCollapsed ? "hx-shell--env-collapsed" : ""
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <div className="hx-shell__col" aria-label="平台栏">
          <PlatformRail selected={ws.selectedPlatform} onSelect={ws.setSelectedPlatform} />
        </div>
        <div className={["hx-shell__col", envSidebarCollapsed ? "hx-shell__col--env-rail" : ""].filter(Boolean).join(" ")} aria-label="会话环境栏">
          <EnvSidebar
            sessionEnvs={sessionEnvs}
            groups={envGroups}
            selectedEnvId={ws.selectedEnvId}
            onSelectEnv={ws.setSelectedEnvId}
            onNewSession={() => {
              hideNativeViewForOverlay();
              setSessionConfigMode("create");
              setEditingEnvId(null);
              ws.openSessionConfig();
            }}
            onNewGroup={handleNewGroup}
            onRenameGroup={handleRenameGroup}
            onRenameEnv={handleRenameEnv}
            onMoveEnv={handleMoveEnv}
            onRequestDeleteGroup={requestDeleteGroup}
            onRequestDeleteEnv={requestDeleteEnv}
            onEditFingerprint={openEditFingerprint}
            onViewFingerprint={viewFingerprintInfo}
            collapsedGroupIds={collapsedGroupIds}
            onToggleGroupCollapsed={handleToggleGroupCollapsed}
            collapsed={envSidebarCollapsed}
            onCollapsedChange={setEnvSidebarCollapsed}
          />
        </div>
        {waMode ? (
          <div className="hx-shell__col" aria-label="WhatsApp 容器">
            <WhatsAppHost
              active={!overlayOpen}
              role={user.role}
              user={user}
              accountEnvId={ws.selectedEnvId}
              fingerprint={fingerprintConfigs[ws.selectedEnvId]}
              proxy={proxyConfigs[ws.selectedEnvId]}
              backendOnline={backendOnline}
              onOpenTts={ws.openTtsGenerate}
              onOpenVoiceSample={ws.openTtsVoiceSample}
              onPermissionDenied={onPermissionDenied}
              onFingerprintSnapshot={(snapshot) => {
                const envId = ws.selectedEnvId;
                const current = fingerprintConfigs[envId];
                if (!current || current.snapshot.instance_id !== snapshot.instance_id) return;
                const next = { ...current, snapshot };
                saveFingerprintConfig(user, envId, next);
                setFingerprintConfigs(loadFingerprintConfigs(user));
                void patchSessionEnvironment(envId, { fingerprint: next }).catch(() => markFingerprintDirty(user, envId));
              }}
            />
          </div>
        ) : (
          <>
            <div className="hx-shell__col" aria-label="会话列表">
              <ConversationList envId={ws.selectedEnvId} envLoginStatus={env?.loginStatus ?? "offline"} selectedConversationId={ws.selectedConversationId} onSelect={ws.setSelectedConversationId} />
            </div>
            <div className="hx-shell__col" aria-label="聊天区">
              <ChatArea
                conversationId={ws.selectedConversationId}
                envId={ws.selectedEnvId}
                envLoggedOut={envLoggedOut}
                composer={ws.composer}
                onComposer={ws.setComposer}
                onEnter={ws.openTranslateConfirm}
                onOpenTts={ws.openTtsGenerate}
                onOpenVoiceSample={ws.openTtsVoiceSample}
                ttsAvailable={backendOnline}
              />
            </div>
          </>
        )}
        <div className="hx-shell__col" aria-label="工具栏">
          <Toolbar
            activePanel={ws.activePanel}
            role={user.role}
            windowFullscreen={windowFullscreen}
            onToggleFullscreen={toggleWindowFullscreen}
            onOpen={ws.togglePanel}
            onPermissionDenied={onPermissionDenied}
            onOpenInternalChat={() => setImOpen(true)}
          />
        </div>
      </div>

      {imOpen && <ImPage user={user} onClose={() => setImOpen(false)} />}

      <Drawer open={ws.activePanel !== null} title={PANEL_TITLE[ws.activePanel ?? "translation"]} onClose={ws.closePanel}>
        {ws.activePanel === "translation" && <TranslationPanel accountEnvId={ws.selectedEnvId} />}
        {ws.activePanel === "profile" && <ProfilePanel conversationId={ws.selectedConversationId} />}
        {ws.activePanel === "session" && <SessionPanel envId={ws.selectedEnvId} sessionEnvs={sessionEnvs} />}
        {ws.activePanel === "ai" && <AiAssistantPanel conversationId={ws.selectedConversationId} onInsert={ws.setComposer} />}
        {ws.activePanel === "material" && <MaterialPanel waMode={waMode} accountEnvId={ws.selectedEnvId} />}
      </Drawer>

      <SessionConfigModal
        open={ws.sessionConfigOpen}
        onClose={() => {
          setSessionConfigMode("create");
          setEditingEnvId(null);
          ws.closeSessionConfig();
        }}
        mode={sessionConfigMode}
        groups={envGroups}
        initialFingerprint={editingEnvId ? fingerprintConfigs[editingEnvId] ?? null : null}
        initialProxy={editingEnvId ? proxyConfigs[editingEnvId] ?? null : null}
        initialProtocol={editingEnvId ? protocolConfigs[editingEnvId] ?? null : null}
        onLaunch={launchNewSession}
        onSaveEdit={saveExistingFingerprint}
        onTestProxy={async (proxy) => {
          const wa = window.hx?.wa;
          if (!wa?.testProxy) return { ok: false, error: "test_unavailable" };
          return wa.testProxy(proxy);
        }}
      />

      <Modal
        open={fingerprintInfoEnvId !== null}
        title={`当前环境指纹${fingerprintInfoEnvId ? ` · ${sessionEnvs.find((env) => env.id === fingerprintInfoEnvId)?.name ?? fingerprintInfoEnvId}` : ""}`}
        onClose={() => { setFingerprintInfoEnvId(null); setFingerprintInfoSnapshot(null); }}
        footer={<Button variant="primary" onClick={() => { setFingerprintInfoEnvId(null); setFingerprintInfoSnapshot(null); }}>关闭</Button>}
      >
        {fingerprintInfoSnapshot ? (
          <pre className="hx-wa__diag-json">{JSON.stringify(fingerprintInfoSnapshot, null, 2)}</pre>
        ) : (
          <div className="hx-page-sub">当前环境尚未生成指纹实例。</div>
        )}
      </Modal>

      <Modal
        open={newGroupOpen}
        title="新增分组"
        onClose={() => setNewGroupOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setNewGroupOpen(false)}>
              取消
            </Button>
            <Button variant="primary" disabled={!newGroupName.trim()} onClick={submitNewGroup}>
              创建
            </Button>
          </>
        }
      >
        <Input
          label="分组名称"
          value={newGroupName}
          maxLength={64}
          autoFocus
          onChange={(e) => setNewGroupName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && newGroupName.trim()) submitNewGroup();
          }}
        />
      </Modal>

      <Modal
        open={deleteConfirm !== null}
        title={deleteConfirm?.kind === "group" ? "删除分组" : "删除会话"}
        onClose={closeDeleteConfirm}
        footer={
          <>
            <Button variant="ghost" disabled={deleteBusy} onClick={closeDeleteConfirm}>
              取消
            </Button>
            <Button variant="primary" disabled={deleteBusy} onClick={confirmDelete}>
              {deleteBusy ? "删除中…" : "确认删除"}
            </Button>
          </>
        }
      >
        {deleteConfirm?.kind === "group" ? (
          <div>
            当前分组有{deleteConfirm.sessionCount}个会话,删除后不可恢复,确认删除吗?
          </div>
        ) : deleteConfirm?.kind === "env" ? (
          <div>当前会话删除后不可恢复,确认删除吗?</div>
        ) : null}
        {deleteError ? (
          <div className="hx-page-sub" style={{ marginTop: 12, color: "var(--hx-danger, #f87171)" }}>
            {deleteError}
          </div>
        ) : null}
      </Modal>

      <TranslateConfirmModal
        open={Boolean(outboundPreview) || ws.translateConfirmOpen}
        original={outboundPreview?.original ?? ws.composer}
        accountEnvId={ws.selectedEnvId}
        onCancel={() => {
          setOutboundSending(false);
          setOutboundPreview(null);
          ws.closeTranslateConfirm();
        }}
        onBeforeSend={() => {
          // 先露出 WA，再写回译文（WebContentsView 隐藏时 DOM/原生写入都会失败）
          setOutboundSending(true);
        }}
        onSent={() => {
          setOutboundSending(false);
          setOutboundPreview(null);
          ws.closeTranslateConfirm();
        }}
      />

      <TtsGenerateModal
        open={ws.ttsGenerateOpen}
        accountEnvId={ws.selectedEnvId}
        waMode={waMode}
        backendOnline={backendOnline}
        initialText={ws.composer}
        presetTemplateId={presetTtsTemplateId}
        onClose={() => {
          setPresetTtsTemplateId(undefined);
          ws.closeTtsGenerate();
        }}
      />

      <TtsVoiceSampleModal
        open={ws.ttsVoiceSampleOpen}
        accountEnvId={ws.selectedEnvId}
        backendOnline={backendOnline}
        onClose={ws.closeTtsVoiceSample}
      />
    </div>
  );
}
