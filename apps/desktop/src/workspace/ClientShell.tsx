import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useWorkspace } from "../state/useWorkspace";
import { PlatformRail } from "./PlatformRail";
import { EnvSidebar } from "./EnvSidebar";
import { ConversationList } from "./ConversationList";
import { ChatArea } from "./ChatArea";
import { WhatsAppHost } from "./wa";
import { TelegramHost } from "./tg";
import { Drawer, Modal, Button, Input } from "@hx/ui";
import { Toolbar } from "./Toolbar";
import { TranslationPanel } from "./panels/TranslationPanel";
import { ProfilePanel } from "./panels/ProfilePanel";
import { SessionPanel } from "./panels/SessionPanel";
import { AiAssistantPanel } from "./panels/AiAssistantPanel";
import { MaterialPanel } from "./panels/MaterialPanel";
import { SessionConfigModal } from "./modals/SessionConfigModal";
import { createFingerprintConfig, createFingerprintSnapshot, resolveFingerprintInstance } from "./modals/tabs/FingerprintTab";
import { createProxyConfig } from "./modals/tabs/ProxyTab";
import { createProtocolConfig } from "./modals/tabs/ProtocolLoginTab";
import { TranslateConfirmModal } from "./modals/TranslateConfirmModal";
import { TtsGenerateModal } from "./modals/TtsGenerateModal";
import { TtsVoiceSampleModal } from "./modals/TtsVoiceSampleModal";
import { TranslationLatencyBadge } from "./TranslationLatencyBadge";
import { TranslationSettingsBadge } from "./TranslationSettingsBadge";
import { QaCrashTestPanel } from "./QaCrashTestPanel";
import { ImPage } from "../im/ImPage";
import { openImSocket } from "../im/imSocket";
import type { ToolPanel } from "../state/useWorkspace";
import type { AuthUser } from "../api/types";
import type { AuditSyncStatus } from "../api/auditApi";
import { apiClient } from "../api/apiClient";
import { recordDesktopAudit, desktopAuditMetadataForUser } from "../api/auditApi";
import { retranslateVisibleTargets, recognizeAndTranslateMedia } from "../api/translationApi";
import { createSpeechTask, getSpeechTask, cancelSpeechTask } from "../api/speechTaskApi";
import { openSpeechTaskStream } from "../hooks/useSpeechTaskStream";
import { createTypewriterController } from "../hooks/useTypewriterQueue";
import { langsEquivalent, looksLikeTargetLanguage } from "../api/translationLang";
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
  syncSessionEnvironmentsFromServer,
  restoreRemotePartitionsAfterLogin
} from "./sessionEnvironments";
import { launchSession, loadPartitionPersistKeys, loadProxyConfigs, loadProtocolConfigs, migrateLegacyPartitionPersistKey, saveProxyConfig, saveProtocolConfig } from "./launchSession";
import { defaultTranslationSettings, conversationItems } from "@hx/mock-data";
import type { Group } from "@hx/shared-types";
import { fetchSessionEnvBootstrap, patchSessionEnvironment } from "../api/sessionEnvApi";
import type { FingerprintConfig, FingerprintSnapshot, ProxyConfig } from "../api/sessionEnvApi";
import type { SessionLaunchPayload } from "./modals/SessionConfigModal";

const PANEL_TITLE: Record<ToolPanel, string> = {
  translation: "翻译设置",
  profile: "客户画像",
  session: "会话信息",
  ai: "AI 助手",
  material: "素材库"
};

const cls = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");

const fingerprintSaveFailureMessage = (error: unknown, afterSaveAction: string): string => {
  const prefix = `指纹环境保存到数据库失败，${afterSaveAction}。`;
  if (!(error instanceof ApiError)) return `${prefix}\n发生未知错误，请查看桌面端和后端日志。`;
  const status = error.status ? `HTTP ${error.status}` : "未建立 HTTP 连接";
  const reason = error.reasonCode ? `（${error.reasonCode}）` : "";
  return `${prefix}\n${status}：${error.message}${reason}`;
};

const newLocalId = (prefix: string) =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? `${prefix}-${crypto.randomUUID()}`
    : `${prefix}-${Date.now()}`;

export interface ClientShellProps {
  user: AuthUser;
  backendOnline: boolean;
  auditStatus: AuditSyncStatus | null;
  onLogout: () => Promise<void>;
  onPermissionDenied: (reasonCode: string) => Promise<void>;
}

/** 客户端主外壳：平台栏、会话环境、WA/TG 宿主、工具面板与会话配置。 */
export const ClientShell = ({ user, backendOnline, auditStatus, onLogout, onPermissionDenied }: ClientShellProps) => {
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
  const [waExpanded, setWaExpanded] = useState(false);
  const [fingerprintConfigs, setFingerprintConfigs] = useState(() => loadFingerprintConfigs(user));
  const [proxyConfigs, setProxyConfigs] = useState(() => loadProxyConfigs(user));
  const [protocolConfigs, setProtocolConfigs] = useState(() => loadProtocolConfigs(user));
  const [partitionPersistKeys, setPartitionPersistKeys] = useState(() => loadPartitionPersistKeys(user));
  const [sessionConfigMode, setSessionConfigMode] = useState<"create" | "edit">("create");
  const [restoreFromBundleBusy, setRestoreFromBundleBusy] = useState(false);
  const [editingEnvId, setEditingEnvId] = useState<string | null>(null);
  const [fingerprintInfoEnvId, setFingerprintInfoEnvId] = useState<string | null>(null);
  const [fingerprintInfoSnapshot, setFingerprintInfoSnapshot] = useState<FingerprintSnapshot | null>(null);
  const [outboundPreview, setOutboundPreview] = useState<{ original: string } | null>(null);
  const [outboundSending, setOutboundSending] = useState(false);
  const autoReceiveTranslationRunningRef = useRef(false);
  const autoReceiveTgTranslationRunningRef = useRef(false);
  const mediaTranslationRunningRef = useRef(false);
  /** 进行中的图片/语音识别任务（按 message_id），用于清除结果 / 重新识别时中断 */
  const mediaJobsRef = useRef(
    new Map<
      string,
      {
        generation: number;
        abort: AbortController;
        taskId?: string;
        kind: "image" | "audio";
      }
    >()
  );

  const mediaJobId = (messageId: string) => String(messageId || "").trim();

  const abortMediaJob = (messageId: string) => {
    const id = mediaJobId(messageId);
    const job = id ? mediaJobsRef.current.get(id) : undefined;
    if (!id || !job) return;
    job.abort.abort();
    mediaJobsRef.current.delete(id);
    if (job.taskId) void cancelSpeechTask(job.taskId).catch(() => undefined);
  };

  const beginMediaJob = (messageId: string, kind: "image" | "audio") => {
    const id = mediaJobId(messageId);
    const prev = mediaJobsRef.current.get(id);
    if (prev) {
      prev.abort.abort();
      if (prev.taskId) void cancelSpeechTask(prev.taskId).catch(() => undefined);
    }
    const generation = (prev?.generation ?? 0) + 1;
    const abort = new AbortController();
    mediaJobsRef.current.set(id, { generation, abort, kind });
    return { generation, abort };
  };

  const isMediaJobActive = (messageId: string, generation: number) => {
    const job = mediaJobsRef.current.get(mediaJobId(messageId));
    return Boolean(job && job.generation === generation);
  };

  const finishMediaJob = (messageId: string, generation: number) => {
    const id = mediaJobId(messageId);
    const job = mediaJobsRef.current.get(id);
    if (job?.generation === generation) mediaJobsRef.current.delete(id);
  };

  const bindSpeechTaskId = (messageId: string, generation: number, taskId: string) => {
    const job = mediaJobsRef.current.get(mediaJobId(messageId));
    if (job?.generation === generation) job.taskId = taskId;
  };
  useEffect(() => {
    const next = loadSessionEnvironments(user);
    const groups = loadCachedGroups(user);
    // 把本地缓存写成去重后的列表，避免旧版堆出的「VIP 客户」继续占满侧栏
    saveCachedGroups(user, groups);
    setSessionEnvs(next);
    setEnvGroups(groups);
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
      setPartitionPersistKeys(loadPartitionPersistKeys(user));
      if (!synced.envs.some((e) => e.id === ws.selectedEnvId)) {
        ws.setSelectedEnvId(synced.envs[0]?.id ?? "");
      }
      // HX 系统登录后：按 partition_random_key 批量恢复本机 partition（本地已有数据则跳过）
      await restoreRemotePartitionsAfterLogin(user, synced.envs);
      if (!cancelled) setPartitionPersistKeys(loadPartitionPersistKeys(user));
    })();
    return () => {
      cancelled = true;
    };
  }, [user.tenant_id, user.user_id, backendOnline]);

  // 所有仍缓存的 WA / TG 视图：每 5 分钟上传 partition 快照；退出 ClientShell（登出）即停止。
  useEffect(() => {
    if (!backendOnline) return;
    const wa = window.hx?.wa;
    const tg = window.hx?.tg;
    const tick = async () => {
      const token = apiClient.tokens.getAccess() || "";
      if (!token) return;
      const keys = loadPartitionPersistKeys(user);
      const fps = loadFingerprintConfigs(user);
      const proxies = loadProxyConfigs(user);

      const syncListed = async (
        listed: { ok?: boolean; environments?: Array<{ account_env_id?: string; partition?: string }> } | undefined,
        sync:
          | ((env: {
              tenant_id: string;
              user_id: string;
              account_env_id?: string;
              partition_persist_key?: string;
              access_token?: string;
              fingerprint?: FingerprintConfig;
              proxy?: ProxyConfig;
              session_name?: string;
              platform?: "wa" | "tg";
            }) => Promise<{ ok?: boolean; error?: string }>)
          | undefined,
        platform: "wa" | "tg"
      ) => {
        if (!sync || !listed?.ok || !Array.isArray(listed.environments)) return;
        for (const row of listed.environments) {
          const envId = String(row.account_env_id || "").trim();
          if (!envId) continue;
          const persist =
            (keys[envId] || "").replace(/^persist:/, "").trim() ||
            String(row.partition || "")
              .replace(/^persist:/, "")
              .trim();
          if (!persist) continue;
          try {
            await sync({
              tenant_id: user.tenant_id,
              user_id: user.user_id,
              account_env_id: envId,
              partition_persist_key: persist,
              access_token: token,
              fingerprint: fps[envId],
              proxy: proxies[envId],
              session_name: envId,
              platform
            });
          } catch {
            /* 单条失败继续 */
          }
        }
      };

      if (wa?.syncPartitionSnapshot && wa.listCachedEnvironments) {
        await syncListed(await wa.listCachedEnvironments(), wa.syncPartitionSnapshot, "wa");
      }
      if (tg?.syncPartitionSnapshot && tg.listCachedEnvironments) {
        await syncListed(await tg.listCachedEnvironments(), tg.syncPartitionSnapshot, "tg");
      }
    };
    const timer = window.setInterval(() => void tick(), 5 * 60 * 1000);
    return () => window.clearInterval(timer);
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

  const activePlatform = ws.selectedPlatform === "telegram" ? "telegram" : "whatsapp";
  const platformEnvs = sessionEnvs.filter((e) =>
    activePlatform === "telegram" ? e.platform === "telegram" : e.platform !== "telegram"
  );
  const env = platformEnvs.find((e) => e.id === ws.selectedEnvId) || platformEnvs[0];
  const selectedAccountEnvId = env?.id || ws.selectedEnvId;
  const envLoggedOut = env?.loginStatus === "logged_out";
  const selectedFingerprint = fingerprintConfigs[selectedAccountEnvId];
  const selectedProxy = proxyConfigs[selectedAccountEnvId];
  const selectedProtocol = protocolConfigs[selectedAccountEnvId];
  const selectedPartitionPersistKey = partitionPersistKeys[selectedAccountEnvId];

  // 切换平台栏时：选中该平台下第一个环境
  useEffect(() => {
    const envs = sessionEnvs.filter((e) =>
      activePlatform === "telegram" ? e.platform === "telegram" : e.platform !== "telegram"
    );
    if (envs.some((e) => e.id === ws.selectedEnvId)) return;
    ws.setSelectedEnvId(envs[0]?.id ?? "");
  }, [activePlatform, sessionEnvs, ws.selectedEnvId, ws]);

  // 旧会话尚无 partition 绑定时：按历史哈希规则一次性迁移，保留已登录分区。
  useEffect(() => {
    if (!selectedAccountEnvId) return;
    if (partitionPersistKeys[selectedAccountEnvId]) return;
    let cancelled = false;
    void migrateLegacyPartitionPersistKey(user, selectedAccountEnvId, activePlatform).then((key) => {
      if (cancelled || !key) return;
      setPartitionPersistKeys(loadPartitionPersistKeys(user));
    });
    return () => {
      cancelled = true;
    };
  }, [user, selectedAccountEnvId, activePlatform, partitionPersistKeys]);

  const refreshLocalConfigs = () => {
    setFingerprintConfigs(loadFingerprintConfigs(user));
    setProxyConfigs(loadProxyConfigs(user));
    setProtocolConfigs(loadProtocolConfigs(user));
    setPartitionPersistKeys(loadPartitionPersistKeys(user));
  };

  const resetSessionConfigUi = () => {
    setSessionConfigMode("create");
    setEditingEnvId(null);
    ws.closeSessionConfig();
  };

  const openNewSession = () => {
    hideNativeViewForOverlay();
    setSessionConfigMode("create");
    setEditingEnvId(null);
    ws.openSessionConfig();
  };

  const launchNewSession = async (payload: SessionLaunchPayload) => {
    const remotePartitionKey = (payload.protocol.protocol_code || "").trim().toLowerCase();
    if (payload.protocol.enabled && /^[a-f0-9]{32}$/.test(remotePartitionKey)) {
      await restoreSessionFromEnvBundle(payload.groupId, remotePartitionKey);
      return;
    }
    try {
      const fallbackGroupId = envGroups.find((g) => g.isDefault)?.id || envGroups[0]?.id;
      const targetGroupId =
        (payload.groupId && envGroups.some((g) => g.id === payload.groupId) ? payload.groupId : null) || fallbackGroupId;
      const fingerprint = await resolveFingerprintInstance(payload.fingerprint);
      const result = await launchSession({
        user,
        sessionEnvs,
        defaultGroupId: targetGroupId,
        fingerprint,
        proxy: payload.proxy,
        protocol: payload.protocol,
        platform: activePlatform
      });
      setSessionEnvs(result.nextEnvs);
      setFingerprintConfigs(result.fingerprintConfigs);
      setProxyConfigs(result.proxyConfigs);
      setProtocolConfigs(result.protocolConfigs);
      setPartitionPersistKeys(result.partitionPersistKeys);
      ws.setSelectedEnvId(result.nextEnv.id);
      resetSessionConfigUi();
    } catch (error) {
      window.alert(fingerprintSaveFailureMessage(error, "未启动 WebUI"));
    }
  };

  /** 等 React 布局 + 原生层可见性切换完成（避免恢复后中间空白）。 */
  const waitForShellPaint = async () => {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    await new Promise<void>((resolve) => window.setTimeout(resolve, 80));
  };

  /** 新增会话：从本地环境包或分区随机码对应的远端环境包恢复。 */
  const restoreSessionFromEnvBundle = async (groupId?: string, remotePartitionKey?: string) => {
    const wa = window.hx?.wa;
    const tg = window.hx?.tg;
    const isTelegram = activePlatform === "telegram";
    const importer = isTelegram ? tg?.importPartitionSnapshot : wa?.importPartitionSnapshot;
    const opener = isTelegram ? tg : wa;
    if (!importer || (!remotePartitionKey && !wa?.pickEnvBundle)) {
      window.alert("从环境包恢复失败：桌面桥不可用，请重启桌面端");
      return;
    }
    setRestoreFromBundleBusy(true);
    try {
      const picked = remotePartitionKey ? null : await wa!.pickEnvBundle!();
      if (picked && !picked.ok) {
        const error = "error" in picked ? picked.error : "pick_failed";
        window.alert(`从环境包恢复失败：${error}`);
        return;
      }
      if (picked && "canceled" in picked && picked.canceled) return;

      const fallbackGroupId = envGroups.find((g) => g.isDefault)?.id || envGroups[0]?.id;
      const targetGroupId =
        (groupId && envGroups.some((g) => g.id === groupId) ? groupId : null) || fallbackGroupId;

      // 对齐 example：包内指纹原样使用，禁止 resolve 重写 UA（否则 WhatsApp 常判新设备 → 扫码）。
      const rawFp =
        picked?.fingerprint && typeof picked.fingerprint === "object"
          ? (picked.fingerprint as unknown as FingerprintConfig)
          : null;
      const fingerprint: FingerprintConfig =
        rawFp && typeof rawFp.os === "string"
          ? {
              ...createFingerprintConfig(),
              ...rawFp,
              snapshot: rawFp.snapshot ?? createFingerprintSnapshot()
            }
          : createFingerprintConfig();

      const rawProxy =
        picked?.proxy && typeof picked.proxy === "object"
          ? (picked.proxy as unknown as ProxyConfig)
          : null;
      const proxy: ProxyConfig =
        rawProxy && typeof rawProxy.enabled === "boolean"
          ? { ...createProxyConfig(), ...rawProxy }
          : createProxyConfig();
      // 协议号登录：本机 partition 必须绑定同一 32 位码；本地环境包恢复则分配新码。
      const protocol = remotePartitionKey
        ? { enabled: true, protocol_code: remotePartitionKey }
        : createProtocolConfig();

      const result = await launchSession({
        user,
        sessionEnvs,
        defaultGroupId: targetGroupId,
        fingerprint,
        proxy,
        protocol,
        platform: activePlatform
      });

      // 导入到创建时分配的随机 partition，避免再走旧哈希规则。
      // 注意：此时尚不 setSelectedEnvId，防止 Host 在导入完成前 open 空分区。
      const imported = await importer({
        tenant_id: user.tenant_id,
        user_id: user.user_id,
        account_env_id: result.nextEnv.id,
        partition_persist_key: result.partitionPersistKey,
        ...(remotePartitionKey
          ? { remote_partition_random_key: remotePartitionKey }
          : { source_path: picked!.path }),
        platform: isTelegram ? "tg" : "wa"
      });
      if (!imported?.ok) {
        const error = imported && "error" in imported ? imported.error : "import_failed";
        window.alert(`会话已创建，但登录分区导入失败：${error}`);
        return;
      }
      if ("canceled" in imported && imported.canceled) return;

      const idbBytes =
        imported && "idb_bytes" in imported && typeof imported.idb_bytes === "number"
          ? imported.idb_bytes
          : null;
      if (idbBytes !== null && idbBytes < 1024) {
        window.alert(
          `登录分区导入异常（IndexedDB ${idbBytes} bytes）。请确认导出前已登录成功，并重新导出后再试。`
        );
        return;
      }

      const importedFingerprint =
        imported.fingerprint && typeof imported.fingerprint === "object"
          ? ({
              ...createFingerprintConfig(),
              ...(imported.fingerprint as unknown as FingerprintConfig),
              snapshot:
                (imported.fingerprint as unknown as FingerprintConfig).snapshot ?? createFingerprintSnapshot()
            } as FingerprintConfig)
          : fingerprint;
      const importedProxy =
        imported.proxy && typeof imported.proxy === "object"
          ? ({ ...createProxyConfig(), ...(imported.proxy as unknown as ProxyConfig) } as ProxyConfig)
          : proxy;
      const nextFingerprintConfigs = { ...result.fingerprintConfigs, [result.nextEnv.id]: importedFingerprint };
      const nextProxyConfigs = { ...result.proxyConfigs, [result.nextEnv.id]: importedProxy };
      saveFingerprintConfig(user, result.nextEnv.id, importedFingerprint);
      saveProxyConfig(user, result.nextEnv.id, importedProxy);
      const persistName = result.partitionPersistKey;

      // 一次 flush：envs + persist key + 选中，避免选中时 sessionEnvs 尚未包含新会话而落到旧环境。
      flushSync(() => {
        setSessionEnvs(result.nextEnvs);
        setFingerprintConfigs(nextFingerprintConfigs);
        setProxyConfigs(nextProxyConfigs);
        setProtocolConfigs(result.protocolConfigs);
        setPartitionPersistKeys(result.partitionPersistKeys);
        ws.setSelectedEnvId(result.nextEnv.id);
        resetSessionConfigUi();
        setRestoreFromBundleBusy(false);
      });
      await waitForShellPaint();
      opener?.setVisible?.(true);

      // IndexedDB 刚写入后稍等，再挂 WebContentsView（避免偶发读到半截 LevelDB）。
      await new Promise<void>((resolve) => window.setTimeout(resolve, 500));

      const token = apiClient.tokens.getAccess() || undefined;
      const opened = await opener!.openEnvironment({
        tenant_id: user.tenant_id,
        user_id: user.user_id,
        role: user.role,
        account_env_id: result.nextEnv.id,
        partition_persist_key: persistName,
        access_token: token,
        fingerprint: nextFingerprintConfigs[result.nextEnv.id] || fingerprint,
        proxy: nextProxyConfigs[result.nextEnv.id] || proxy
      });
      opener?.setVisible?.(true);
      await waitForShellPaint();

      // 恢复后首次 loadURL 常发生在 0 尺寸/刚挂载时；与手动点「重新加载」等价。
      if (opened && (!(typeof opened === "object" && "opened" in opened) || opened.opened)) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 300));
        void opener?.reload?.();
        await waitForShellPaint();
      }

      const platformLabel = isTelegram ? "Telegram" : "WhatsApp";
      const okMsg =
        idbBytes !== null
          ? `已${remotePartitionKey ? "从远端环境包" : "从环境包"}恢复（IndexedDB ${Math.round(idbBytes / 1024)}KB）。`
          : `已${remotePartitionKey ? "从远端环境包" : "从环境包"}恢复。`;
      if (!opened || (typeof opened === "object" && "opened" in opened && !opened.opened)) {
        window.alert(`${okMsg}\n但 ${platformLabel} 视图打开失败，请点侧栏该会话或「重新加载」。`);
      } else {
        // 延后 alert，避免再次挡住 bounds 同步 / 自动 reload
        window.setTimeout(() => window.alert(okMsg), 0);
      }
    } catch (error) {
      window.alert(fingerprintSaveFailureMessage(error, "环境包恢复未完成"));
    } finally {
      setRestoreFromBundleBusy(false);
    }
  };

  const openEditFingerprint = (envId: string) => {
    hideNativeViewForOverlay();
    setSessionConfigMode("edit");
    setEditingEnvId(envId);
    ws.openSessionConfig();
  };

  const viewFingerprintInfo = async (envId: string) => {
    hideNativeViewForOverlay();
    try {
      const data = await fetchSessionEnvBootstrap();
      setFingerprintInfoSnapshot(data.environments.find((environment) => environment.id === envId)?.fingerprint?.snapshot ?? null);
    } catch {
      // 离线时仅作为回退读取本地已同步副本；在线展示始终以数据库返回为准。
      setFingerprintInfoSnapshot(fingerprintConfigs[envId]?.snapshot ?? null);
    }
    setFingerprintInfoEnvId(envId);
  };

  const saveExistingFingerprint = async (payload: SessionLaunchPayload) => {
    const envId = editingEnvId;
    if (!envId) return;
    const { fingerprint, proxy, protocol } = payload;
    // 任何保存都会形成新的固定指纹实例，并在启动前解析具体参数。
    const nextFingerprint = await resolveFingerprintInstance({ ...fingerprint, snapshot: createFingerprintSnapshot() });
    saveFingerprintConfig(user, envId, nextFingerprint);
    saveProxyConfig(user, envId, proxy);
    saveProtocolConfig(user, envId, protocol);
    refreshLocalConfigs();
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

    resetSessionConfigUi();
  };

  const handleNewGroup = () => {
    hideNativeViewForOverlay();
    setNewGroupName("新分组");
    setNewGroupOpen(true);
  };

  const submitNewGroup = async () => {
    const name = newGroupName.trim();
    if (!name) return;
    setNewGroupOpen(false);
    try {
      const group = await createGroupRemote(user, name);
      const next = [...envGroups.filter((g) => g.id !== group.id), group];
      setEnvGroups(next);
      saveCachedGroups(user, next);
    } catch {
      const group: Group = { id: newLocalId("g-local"), name };
      const next = [...envGroups, group];
      setEnvGroups(next);
      saveCachedGroups(user, next);
    }
  };

  const handleRenameGroup = async (groupId: string, name: string) => {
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
  };

  const handleRenameEnv = async (envId: string, name: string) => {
    const target = sessionEnvs.find((e) => e.id === envId);
    if (!target) return;
    const updated = await renameEnvironmentRemote(user, target, name);
    const next = sessionEnvs.map((e) => (e.id === envId ? updated : e));
    setSessionEnvs(next);
    saveLocalSessionEnvironments(user, next);
  };

  const handleMoveEnv = async (envId: string, groupId: string) => {
    const target = sessionEnvs.find((e) => e.id === envId);
    if (!target) return;
    const updated = await moveEnvironmentRemote(user, target, groupId);
    const next = sessionEnvs.map((e) => (e.id === envId ? updated : e));
    setSessionEnvs(next);
    saveLocalSessionEnvironments(user, next);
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

  const confirmDelete = async () => {
    if (!deleteConfirm || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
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
        refreshLocalConfigs();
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
        refreshLocalConfigs();
        if (ws.selectedEnvId === deleteConfirm.id) {
          ws.setSelectedEnvId(nextEnvs[0]?.id ?? "");
        }
      }
      setDeleteConfirm(null);
    } finally {
      setDeleteBusy(false);
    }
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

  // Mac：抽屉一开就同步藏原生 IM 视图（只走 setVisible→主进程 offscreen hide）
  useLayoutEffect(() => {
    if (!waMode) return;
    if (!overlayOpen) return;
    if (activePlatform === "telegram") {
      window.hx?.tg?.setVisible?.(false);
    } else {
      window.hx?.wa?.setVisible?.(false);
    }
  }, [waMode, overlayOpen, activePlatform]);

  // 平台互斥：切到 TG 时强制藏 WA（反之亦然），避免残留 WebContentsView 盖住对方
  useLayoutEffect(() => {
    if (!waMode || overlayOpen) return;
    if (activePlatform === "telegram") {
      window.hx?.wa?.setVisible?.(false);
    } else {
      window.hx?.tg?.setVisible?.(false);
    }
  }, [waMode, activePlatform, overlayOpen]);

  useEffect(() => {
    if (!waMode || activePlatform !== "whatsapp") return;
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
  }, [user.user_id, waMode, ws.selectedEnvId, activePlatform]);

  // Telegram Phase 2：Send Guard + 译发配置
  useEffect(() => {
    if (!waMode || activePlatform !== "telegram") return;
    let cancelled = false;
    void (async () => {
      const bridge = window.hx?.tg;
      const settings = readGlobalLanguageSettings();
      try {
        await bridge?.sendGuard?.enable?.({
          target_lang: settings.send_target_lang,
          source_lang: settings.source_lang
        });
        if (cancelled) return;
        await bridge?.translation?.configureOutbound?.({
          enabled: false,
          target_lang: settings.send_target_lang,
          source_lang: settings.source_lang,
          access_token: apiClient.tokens.getAccess()
        });
        await bridge?.redaction?.enable?.();
        await bridge?.recentDlp?.enable?.();
      } catch {
        /* fail-closed in page guards */
      }
    })();
    return () => { cancelled = true; };
  }, [user.user_id, waMode, ws.selectedEnvId, activePlatform]);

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

  // WA / TG「译发」按钮 → 打开预览弹窗
  useEffect(() => {
    if (!waMode) return;
    const offWa = window.hx?.wa?.onOutboundTranslatePreview?.((payload) => {
      if (activePlatform !== "whatsapp") return;
      const text = String(payload?.text || "").trim();
      if (!text) return;
      setOutboundPreview({ original: text });
    });
    const offTg = window.hx?.tg?.onOutboundTranslatePreview?.((payload) => {
      if (activePlatform !== "telegram") return;
      const text = String(payload?.text || "").trim();
      if (!text) return;
      setOutboundPreview({ original: text });
    });
    return () => {
      offWa?.();
      offTg?.();
    };
  }, [waMode, activePlatform]);

  useEffect(() => {
    if (!waMode || activePlatform !== "whatsapp" || !defaultTranslationSettings.recvOn) return;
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
            maxConcurrency: 2,
            platform: "whatsapp"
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
              platform: "whatsapp",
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
  }, [user.user_id, waMode, ws.selectedEnvId, activePlatform]);

  // Telegram 入站自动翻译（不依赖右侧翻译抽屉是否打开）
  useEffect(() => {
    if (!waMode || activePlatform !== "telegram" || !defaultTranslationSettings.recvOn) return;
    let cancelled = false;
    const tick = () => {
      if (autoReceiveTgTranslationRunningRef.current) return;
      autoReceiveTgTranslationRunningRef.current = true;
      void (async () => {
        try {
          if (!readTranslationToggles().recv_on) return;
          const bridge = window.hx?.tg?.translation;
          if (!bridge) return;
          const settings = readGlobalLanguageSettings();
          const loadedPolicy = await loadDesktopTranslationPolicy(apiClient);
          const policy = resolveDesktopTranslationPolicy(loadedPolicy.policy, {
            source_lang: settings.source_lang,
            target_lang: settings.target_lang
          });
          if (!policy.translation_allowed) return;
          const collected = await bridge.collectVisible({
            target_lang: policy.target_lang,
            source_lang: policy.source_lang,
            limit: 30
          });
          if (collected && typeof collected === "object" && (collected as { error?: string }).error) {
            return;
          }
          const targets = (collected.targets ?? []).map((t) => ({
            ...t,
            target_lang: policy.target_lang,
            source_lang: policy.source_lang,
            unsafe: Boolean(t.unsafe),
            locked: Boolean(t.locked)
          }));
          if (cancelled || targets.length === 0) return;
          const translated = await retranslateVisibleTargets(targets, {
            accountEnvId: ws.selectedEnvId,
            provider: policy.request_provider,
            fallbackProvider: policy.fallback_provider,
            retryCountLimit: policy.retry_limit,
            direction: "inbound",
            maxConcurrency: 2,
            platform: "telegram"
          });
          if (cancelled) return;
          await bridge.applyResults(translated.results);
        } catch {
          /* ignore transient TG DOM / network errors */
        } finally {
          autoReceiveTgTranslationRunningRef.current = false;
        }
      })();
    };
    const timer = window.setTimeout(tick, 600);
    const interval = window.setInterval(tick, 2200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearInterval(interval);
      autoReceiveTgTranslationRunningRef.current = false;
    };
  }, [user.user_id, waMode, ws.selectedEnvId, activePlatform]);

  // 清除结果 / 重新识别：独立快轮询，长语音进行中也能立刻中断
  useEffect(() => {
    if (!waMode) return;
    let stopped = false;
    const tickCancels = () => {
      void (async () => {
        try {
          const bridge =
            activePlatform === "telegram"
              ? window.hx?.tg?.translation
              : window.hx?.wa?.translation;
          if (!bridge?.drainMediaCancels) return;
          const out = await bridge.drainMediaCancels();
          if (stopped) return;
          const cancels =
            out && typeof out === "object" && Array.isArray((out as { cancels?: unknown }).cancels)
              ? (out as { cancels: Array<{ message_id: string; kind: "image" | "audio" }> }).cancels
              : [];
          for (const c of cancels) {
            const messageId = String(c.message_id || "").trim();
            if (!messageId) continue;
            abortMediaJob(messageId);
            await bridge.setMediaBusy?.({
              message_id: messageId,
              kind: c.kind === "image" ? "image" : "audio",
              busy: false
            });
          }
        } catch {
          /* ignore */
        }
      })();
    };
    tickCancels();
    const interval = window.setInterval(tickCancels, 350);
    return () => {
      stopped = true;
      window.clearInterval(interval);
    };
  }, [waMode, activePlatform]);

  // 图片/语音翻译：独立轮询（不依赖文本自动翻译开关拦截后的早退），失败弹 toast
  useEffect(() => {
    if (!waMode) return;
    let cancelled = false;
    const toast = (message: string, tone: "info" | "danger" = "info", ms = 2800) => {
      // TG 视图盖住时 WA toast 看不见；两边都试一次
      void window.hx?.wa?.translation?.showToast?.({ message, tone, ms });
      void window.hx?.tg?.translation?.showToast?.({ message, tone, ms });
    };
    const mediaPlatform = activePlatform === "telegram" ? "telegram" : "whatsapp";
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
          const bridge =
            mediaPlatform === "telegram"
              ? window.hx?.tg?.translation
              : window.hx?.wa?.translation;
          if (!bridge?.drainMediaRequests) return;
          if (mediaPlatform === "telegram") {
            await window.hx?.tg?.translation?.ensureMediaButtons?.();
          }
          const drainedRaw = await bridge.drainMediaRequests();
          if (cancelled) return;
          const drained = (drainedRaw && typeof drainedRaw === "object" ? drainedRaw : {}) as {
            deferred_login?: boolean;
            error?: string;
            requests?: Array<{
              message_id: string;
              kind: "image" | "audio";
              mime_type: string;
              content_base64: string;
              media_fingerprint_hash: string;
              message_fingerprint_hash: string;
              byte_length: number;
            }>;
            errors?: Array<{ message_id?: string; kind?: string; error?: string }>;
          };
          if (drained.deferred_login) {
            await bridge.resetStuckMedia?.();
            toast(
              mediaPlatform === "telegram"
                ? "Telegram 未就绪，请完成登录后再试识别翻译"
                : "WhatsApp 未就绪，请完成登录后再试识别翻译",
              "danger",
              3600
            );
            return;
          }
          if (drained.error) {
            await bridge.resetStuckMedia?.();
            toast("读取媒体失败，请稍后重试", "danger", 3600);
            return;
          }
          const mediaReqs = drained.requests ?? [];
          const mediaErrors = drained.errors ?? [];
          if (!mediaReqs.length && !mediaErrors.length) return;

          // 提取失败必须先落结果/清 busy，不能等策略接口（否则按钮闪一下又复原且无提示）
          if (mediaErrors.length) {
            const mapped = mediaErrors.map((err) => ({
              message_id: String(err.message_id || ""),
              kind: (err.kind === "audio" ? "audio" : "image") as "image" | "audio",
              ok: false as const,
              error_code: err.error,
              error_safe_message:
                err.error === "media_extract_timeout"
                  ? "读取媒体超时，请确保预览已显示后再试"
                  : err.error === "viewer_image_not_ready"
                    ? "请保持大图打开，待图片加载清晰后再点「翻译图片」"
                  : err.error === "message_pending"
                    ? "消息还在发送中，请等发送成功后再点翻译"
                  : err.error === "media_extract_failed" || err.error === "media_url_missing"
                    ? (err.kind === "audio"
                      ? "无法读取语音，请先点击播放待波形加载后再点「点击翻译语音」"
                      : "无法读取图片内容，请点开预览加载完成后再试")
                  : err.error === "bubble_not_found"
                    ? "找不到对应消息气泡，请滚动到该消息后再试"
                    : "媒体翻译请求无效"
            }));
            await bridge.applyMediaResults?.(mapped);
            toast(mapped[0]?.error_safe_message || "媒体翻译失败", "danger", 3200);
          }
          if (!mediaReqs.length) return;

          const settings = readGlobalLanguageSettings();
          const loadedPolicy = await loadDesktopTranslationPolicy(apiClient);
          const policy = resolveDesktopTranslationPolicy(loadedPolicy.policy, {
            source_lang: settings.source_lang,
            target_lang: settings.target_lang
          });

          for (const req of mediaReqs) {
            if (cancelled) break;
            // 重新识别时先掐断同气泡旧任务，再开新 generation
            const { generation, abort: jobAbort } = beginMediaJob(req.message_id, req.kind);
            await bridge.setMediaBusy?.({ message_id: req.message_id, kind: req.kind, busy: true });
            if (!isMediaJobActive(req.message_id, generation)) {
              await bridge.setMediaBusy?.({ message_id: req.message_id, kind: req.kind, busy: false });
              continue;
            }
            if (!policy.translation_allowed) {
              const msg = policy.quota_exceeded ? "翻译配额已用尽" : "当前策略不允许翻译";
              finishMediaJob(req.message_id, generation);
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
              finishMediaJob(req.message_id, generation);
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
              // 长语音（约 >55s）：走后端分段 + SSE 流式展示；短语音保持同步 recognize
              if (req.kind === "audio") {
                const { estimateWavDurationMsFromBase64, LONG_SPEECH_THRESHOLD_MS: threshold } = await import("../speech/constants");
                const estMs = estimateWavDurationMsFromBase64(req.content_base64);
                if (estMs >= threshold) {
                  if (!isMediaJobActive(req.message_id, generation)) continue;
                  const raw = req.content_base64.includes("base64,")
                    ? req.content_base64.slice(req.content_base64.indexOf("base64,") + 7)
                    : req.content_base64;
                  const bin = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
                  const blob = new Blob([bin], { type: req.mime_type || "audio/wav" });
                  const created = await createSpeechTask({
                    file: blob,
                    filename: "voice.wav",
                    messageId: req.message_id,
                    conversationId: req.message_fingerprint_hash || req.message_id,
                    sourceLanguage: "auto",
                    targetLanguage: policy.target_lang,
                    accountEnvId: ws.selectedEnvId
                  });
                  if (!isMediaJobActive(req.message_id, generation) || jobAbort.signal.aborted) {
                    void cancelSpeechTask(created.taskId).catch(() => undefined);
                    continue;
                  }
                  bindSpeechTaskId(req.message_id, generation, created.taskId);
                  toast(`长语音处理中…（约 ${Math.round(estMs / 1000)}s）`, "info", 2200);

                  // confirmed*：识别过程中累加原文；译文仅在全部识别+整篇翻译后写入
                  let sourceConfirmed = "";
                  let translatedConfirmed = "";
                  let sourceShown = "";
                  let translatedShown = "";
                  let lastProgress = 0;
                  let totalSegments = 0;
                  let statusHint = "准备识别…";
                  let failedHint = "";
                  let finished = false;
                  let recognitionDone = false;
                  let skippedSameLang = false;
                  let userCancelled = false;
                  const targetLang = policy.target_lang;
                  const stillActive = () =>
                    isMediaJobActive(req.message_id, generation) && !jobAbort.signal.aborted;

                  const applyPartial = async (opts?: { final?: boolean }) => {
                    if (!stillActive() && !opts?.final) return;
                    if (!stillActive() && opts?.final) return;
                    const isFinal = Boolean(opts?.final) || finished;
                    const recog =
                      sourceConfirmed || sourceShown || (isFinal ? (failedHint || "未识别到文字") : (failedHint || statusHint || "识别中…"));
                    let trans: string;
                    if (isFinal && (translatedConfirmed || translatedShown)) {
                      trans = translatedConfirmed || translatedShown;
                    } else if (isFinal && (sourceConfirmed || sourceShown)) {
                      const src = sourceConfirmed || sourceShown;
                      if (skippedSameLang || looksLikeTargetLanguage(src, targetLang)) {
                        trans = src;
                        skippedSameLang = true;
                      } else {
                        trans = "译文生成失败，请重试";
                      }
                    } else if (recognitionDone) {
                      // 识别已全部完成：进度条消失，译文区只提示「正在翻译」
                      trans = statusHint || "正在翻译…";
                    } else if (lastProgress > 0 || statusHint) {
                      // 识别进行中：进度只放在译文行，不覆盖已识别原文
                      trans = lastProgress > 0
                        ? `${statusHint || "识别中"} ${lastProgress}%`
                        : (statusHint || "等待识别…");
                    } else {
                      trans = "等待识别…";
                    }
                    await bridge.applyMediaResults?.([{
                      message_id: req.message_id,
                      kind: "audio",
                      ok: true,
                      recognized_text: recog,
                      translated_text: trans,
                      skipped_same_language: skippedSameLang,
                      // 流式中间态与 settle 阶段都不弹 toast；结束时统一弹一次
                      quiet: true
                    }]);
                  };

                  const sourceTw = createTypewriterController((t) => {
                    sourceShown = t;
                    void applyPartial();
                  });
                  const translatedTw = createTypewriterController((t) => {
                    translatedShown = t;
                    void applyPartial();
                  });

                  const ac = jobAbort;
                  const finishWithSnapshot = async () => {
                    try {
                      const snap = await getSpeechTask(created.taskId);
                      if (snap.recognizedText) {
                        sourceConfirmed = snap.recognizedText;
                        sourceTw.flush();
                        sourceShown = snap.recognizedText;
                      }
                      if (snap.translatedText) {
                        translatedConfirmed = snap.translatedText;
                        translatedTw.flush();
                        translatedShown = snap.translatedText;
                      } else if (sourceConfirmed && looksLikeTargetLanguage(sourceConfirmed, targetLang)) {
                        translatedConfirmed = sourceConfirmed;
                        translatedShown = sourceConfirmed;
                        skippedSameLang = true;
                      }
                      if (snap.progress > lastProgress) lastProgress = snap.progress;
                    } catch {
                      /* ignore */
                    }
                  };

                  const snapTimer = window.setInterval(() => {
                    if (finished || !stillActive()) return;
                    void getSpeechTask(created.taskId)
                      .then((snap) => {
                        if (!stillActive()) return;
                        if (snap.progress > lastProgress) lastProgress = snap.progress;
                        if (snap.segmentCount) totalSegments = snap.segmentCount;
                        if (snap.recognizedText && snap.recognizedText.length > sourceConfirmed.length) {
                          sourceConfirmed = snap.recognizedText;
                          sourceTw.flush();
                          sourceShown = snap.recognizedText;
                        }
                        // 仅在识别完成后才采纳快照中的译文，避免边识别边译
                        if (
                          recognitionDone &&
                          snap.translatedText &&
                          snap.translatedText.length > translatedConfirmed.length
                        ) {
                          translatedConfirmed = snap.translatedText;
                          translatedTw.flush();
                          translatedShown = snap.translatedText;
                        }
                        if (!sourceConfirmed && snap.status === "processing") {
                          statusHint = totalSegments
                            ? `正在识别（共 ${totalSegments} 段）…`
                            : "正在识别…";
                        }
                        void applyPartial();
                        if (["completed", "partially_completed", "failed", "cancelled"].includes(snap.status)) {
                          window.clearInterval(snapTimer);
                          finished = true;
                          recognitionDone = true;
                          statusHint = "完成";
                          if (snap.status === "cancelled") userCancelled = true;
                          else void applyPartial({ final: true });
                        }
                      })
                      .catch(() => undefined);
                  }, 8000);

                  const done = new Promise<void>((resolve, reject) => {
                    let settled = false;
                    const settleOk = async () => {
                      if (settled) return;
                      settled = true;
                      finished = true;
                      recognitionDone = true;
                      window.clearInterval(snapTimer);
                      sourceTw.flush();
                      translatedTw.flush();
                      if (!stillActive()) {
                        userCancelled = true;
                        resolve();
                        return;
                      }
                      if (!sourceConfirmed || !translatedConfirmed) await finishWithSnapshot();
                      statusHint = "完成";
                      await applyPartial({ final: true });
                      resolve();
                    };
                    const settleCancelled = () => {
                      if (settled) return;
                      settled = true;
                      finished = true;
                      userCancelled = true;
                      window.clearInterval(snapTimer);
                      resolve();
                    };
                    const settleErr = (e: unknown) => {
                      if (settled) return;
                      settled = true;
                      window.clearInterval(snapTimer);
                      if (!stillActive() || ac.signal.aborted) {
                        userCancelled = true;
                        resolve();
                        return;
                      }
                      reject(e);
                    };

                    const onAbort = () => settleCancelled();
                    ac.signal.addEventListener("abort", onAbort, { once: true });
                    if (ac.signal.aborted) {
                      settleCancelled();
                      return;
                    }

                    void openSpeechTaskStream({
                      taskId: created.taskId,
                      signal: ac.signal,
                      onEvent: (event, payload) => {
                        if (!stillActive() && event !== "task.cancelled") return;
                        if (event === "audio.metadata") {
                          totalSegments = Number(payload.segmentCount || 0);
                          statusHint = totalSegments > 0 ? `已切片 ${totalSegments} 段，开始识别…` : "开始识别…";
                          void applyPartial();
                        } else if (event === "transcript.segment") {
                          const piece = String(payload.text || "");
                          if (piece) {
                            sourceConfirmed += piece;
                            sourceTw.append(piece);
                          }
                          void applyPartial();
                        } else if (event === "recognition.completed") {
                          recognitionDone = true;
                          const rec = String(payload.recognizedText || "");
                          if (rec) {
                            sourceConfirmed = rec;
                            sourceTw.flush();
                            sourceShown = rec;
                          }
                          statusHint = "识别完成，正在翻译…";
                          lastProgress = 0;
                          void applyPartial();
                        } else if (event === "translation.segment") {
                          // 后端改为整篇一次翻译；此处覆盖为全文，不再按段拼接
                          const full = String(payload.translatedText || "");
                          if (payload.skippedSameLanguage) skippedSameLang = true;
                          if (full) {
                            translatedConfirmed = full;
                            translatedTw.flush();
                            translatedShown = full;
                            if (
                              langsEquivalent(String(payload.sourceLanguage || ""), targetLang) ||
                              looksLikeTargetLanguage(String(payload.sourceText || full), targetLang)
                            ) {
                              skippedSameLang = true;
                            }
                          }
                          statusHint = "翻译完成";
                          void applyPartial();
                        } else if (event === "task.progress") {
                          if (finished || !stillActive()) return;
                          const stage = String(payload.stage || "");
                          if (stage === "translate" || stage === "finalize" || recognitionDone) {
                            recognitionDone = true;
                            lastProgress = 0;
                            statusHint = payload.message
                              ? String(payload.message)
                              : stage === "finalize"
                                ? "整理结果…"
                                : "识别完成，正在翻译…";
                          } else {
                            lastProgress = Math.max(lastProgress, Number(payload.progress || 0));
                            const idx = payload.recognizingIndex != null ? Number(payload.recognizingIndex) + 1 : null;
                            const total = Number(payload.totalSegments || totalSegments || 0);
                            if (payload.message) statusHint = String(payload.message);
                            else if (idx && total) statusHint = `正在识别 ${idx}/${total}`;
                            else if (stage === "recognize") statusHint = "正在识别…";
                            else if (stage === "segment") statusHint = "正在切片…";
                          }
                          void applyPartial();
                        } else if (event === "segment.failed") {
                          const idx = Number(payload.segmentIndex || 0) + 1;
                          const stage = String(payload.stage || "recognition");
                          failedHint = stage === "translation"
                            ? "翻译失败，请重试"
                            : (idx > 0 ? `第 ${idx} 段识别失败，继续处理…` : "部分识别失败，继续处理…");
                          void applyPartial();
                        } else if (event === "task.completed") {
                          const rec = String(payload.recognizedText || "");
                          const tr = String(payload.translatedText || "");
                          if (rec) {
                            sourceConfirmed = rec;
                            sourceTw.flush();
                            sourceShown = rec;
                          }
                          if (tr) {
                            translatedConfirmed = tr;
                            translatedTw.flush();
                            translatedShown = tr;
                          } else if (sourceConfirmed && looksLikeTargetLanguage(sourceConfirmed, targetLang)) {
                            translatedConfirmed = sourceConfirmed;
                            translatedShown = sourceConfirmed;
                            skippedSameLang = true;
                          }
                          void settleOk();
                        } else if (event === "task.cancelled") {
                          settleCancelled();
                        } else if (event === "task.failed") {
                          settleErr(new Error(String(payload.message || payload.errorCode || "speech_task_failed")));
                        }
                      }
                    }).then(() => {
                      // 流结束但可能已在 task.completed settle；否则用快照收尾
                      if (!stillActive()) settleCancelled();
                      else void settleOk();
                    }).catch((e) => {
                      settleErr(e);
                    });
                  });

                  try {
                    await withTimeout(done, 12 * 60_000, "long_speech_timeout");
                  } finally {
                    window.clearInterval(snapTimer);
                  }
                  if (userCancelled || !isMediaJobActive(req.message_id, generation)) {
                    finishMediaJob(req.message_id, generation);
                    await bridge.setMediaBusy?.({ message_id: req.message_id, kind: req.kind, busy: false });
                    continue;
                  }
                  sourceTw.flush();
                  translatedTw.flush();
                  finished = true;
                  recognitionDone = true;
                  if (!sourceConfirmed) sourceConfirmed = sourceShown;
                  if (!translatedConfirmed) {
                    translatedConfirmed = translatedShown || (
                      looksLikeTargetLanguage(sourceConfirmed, targetLang) ? sourceConfirmed : translatedShown
                    );
                    if (translatedConfirmed === sourceConfirmed && sourceConfirmed) skippedSameLang = true;
                  }
                  await bridge.applyMediaResults?.([{
                    message_id: req.message_id,
                    kind: "audio",
                    ok: true,
                    recognized_text: sourceConfirmed || failedHint || "未识别到文字",
                    translated_text: translatedConfirmed || sourceConfirmed || "",
                    skipped_same_language: skippedSameLang,
                    quiet: false
                  }]);
                  finishMediaJob(req.message_id, generation);
                  continue;
                }
              }

              // 语音：抽媒体+转 WAV+上传+Speech（40s 音频常需 40–90s），桌面墙钟须大于后端 STT 超时
              const recognizeBudgetMs = req.kind === "audio" ? 150_000 : 60_000;
              const recognized = await Promise.race([
                withTimeout(
                  recognizeAndTranslateMedia({
                    kind: req.kind,
                    mime_type: req.mime_type,
                    content_base64: req.content_base64,
                    media_fingerprint_hash: req.media_fingerprint_hash,
                    message_fingerprint_hash: req.message_fingerprint_hash,
                    target_lang: policy.target_lang,
                    source_lang: "auto",
                    platform: mediaPlatform,
                    account_env_id: ws.selectedEnvId,
                    fallback_provider: policy.fallback_provider
                  }),
                  recognizeBudgetMs,
                  "media_recognize_timeout"
                ),
                new Promise<never>((_, reject) => {
                  const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
                  if (jobAbort.signal.aborted) onAbort();
                  else jobAbort.signal.addEventListener("abort", onAbort, { once: true });
                })
              ]);
              if (!isMediaJobActive(req.message_id, generation)) {
                await bridge.setMediaBusy?.({ message_id: req.message_id, kind: req.kind, busy: false });
                continue;
              }
              const applyOut = await bridge.applyMediaResults?.([{
                message_id: req.message_id,
                kind: req.kind,
                ok: true,
                recognized_text: recognized.recognized_text,
                translated_text: recognized.translated_text,
                skipped_same_language: recognized.skipped_same_language
              }]);
              finishMediaJob(req.message_id, generation);
              const deferred = Number((applyOut as { deferred?: number } | undefined)?.deferred || 0);
              const stashed = Number((applyOut as { stashed?: number } | undefined)?.stashed || 0);
              const skipped = Number((applyOut as { skipped?: number } | undefined)?.skipped || 0);
              await bridge.setMediaBusy?.({ message_id: req.message_id, kind: req.kind, busy: false });
              if (deferred > 0 || stashed > 0) {
                toast("识别完成，请滚回该消息查看译文", "info", 2800);
              } else if (applyOut && typeof applyOut === "object" && skipped > 0) {
                toast("识别完成，但未找到对应气泡，请滚回该消息查看", "danger", 3600);
              }
            } catch (e) {
              const aborted =
                !isMediaJobActive(req.message_id, generation) ||
                jobAbort.signal.aborted ||
                (e instanceof DOMException && e.name === "AbortError") ||
                (e instanceof Error && /abort/i.test(e.message));
              finishMediaJob(req.message_id, generation);
              if (aborted) {
                await bridge.setMediaBusy?.({ message_id: req.message_id, kind: req.kind, busy: false });
                continue;
              }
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
          // 勿轻易 resetStuckMedia：会清掉 busy/按钮状态却不挂错误面板，表现为「闪一下又复原」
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
  }, [waMode, ws.selectedEnvId, backendOnline, activePlatform]);

  const exitWaExpand = () => setWaExpanded(false);
  const toggleWaExpand = () => {
    setWaExpanded((v) => {
      const next = !v;
      if (next) ws.closePanel();
      return next;
    });
  };

  useEffect(() => {
    if (!waMode || !waExpanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        exitWaExpand();
      }
    };
    window.addEventListener("keydown", onKey);
    const offMain = window.hx?.wa?.onExitExpand?.(() => exitWaExpand());
    window.hx?.wa?.setChromeExpanded?.(true);
    return () => {
      window.removeEventListener("keydown", onKey);
      offMain?.();
      window.hx?.wa?.setChromeExpanded?.(false);
    };
  }, [waMode, waExpanded]);

  useEffect(() => {
    if (!waMode) setWaExpanded(false);
  }, [waMode]);

  return (
    <div className={cls("hx-root", "hx-starfield", "hx-shell-wrap", waExpanded && "hx-shell-wrap--wa-expanded")}>
      {!waExpanded ? (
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
        <QaCrashTestPanel />
        <button className="hx-authbar__logout" onClick={() => void onLogout()}>退出 HX</button>
      </div>
      ) : null}
      <div
        className={cls(
          "hx-shell",
          waMode && "hx-shell--wa",
          envSidebarCollapsed && "hx-shell--env-collapsed",
          waExpanded && "hx-shell--wa-expanded"
        )}
      >
        {!waExpanded ? (
        <div className="hx-shell__col" aria-label="平台栏">
          <PlatformRail selected={ws.selectedPlatform} onSelect={ws.setSelectedPlatform} />
        </div>
        ) : null}
        {!waExpanded ? (
        <div className={cls("hx-shell__col", envSidebarCollapsed && "hx-shell__col--env-rail")} aria-label="会话环境栏">
          <EnvSidebar
            sessionEnvs={platformEnvs}
            groups={envGroups}
            selectedEnvId={selectedAccountEnvId}
            onSelectEnv={ws.setSelectedEnvId}
            onNewSession={openNewSession}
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
        ) : null}
        {waMode ? (
          <div className="hx-shell__col" aria-label={activePlatform === "telegram" ? "Telegram 容器" : "WhatsApp 容器"}>
            {activePlatform === "telegram" ? (
              <TelegramHost
                active={!overlayOpen}
                user={user}
                accountEnvId={selectedAccountEnvId}
                fingerprint={selectedFingerprint}
                proxy={selectedProxy}
                protocol={selectedProtocol}
                partitionPersistKey={selectedPartitionPersistKey}
                backendOnline={backendOnline}
                onOpenTts={ws.openTtsGenerate}
                onOpenVoiceSample={ws.openTtsVoiceSample}
                onImportEnvConfig={({ fingerprint: nextFp, proxy: nextProxy }) => {
                  if (!selectedAccountEnvId) return;
                  if (nextFp) {
                    saveFingerprintConfig(user, selectedAccountEnvId, nextFp);
                    setFingerprintConfigs((prev) => ({ ...prev, [selectedAccountEnvId]: nextFp }));
                  }
                  if (nextProxy) {
                    saveProxyConfig(user, selectedAccountEnvId, nextProxy);
                    setProxyConfigs((prev) => ({ ...prev, [selectedAccountEnvId]: nextProxy }));
                  }
                }}
              />
            ) : (
              <WhatsAppHost
                active={!overlayOpen}
                expanded={waExpanded}
                onExitExpand={exitWaExpand}
                role={user.role}
                user={user}
                accountEnvId={selectedAccountEnvId}
                fingerprint={selectedFingerprint}
                proxy={selectedProxy}
                protocol={selectedProtocol}
                partitionPersistKey={selectedPartitionPersistKey}
                backendOnline={backendOnline}
                onOpenTts={ws.openTtsGenerate}
                onOpenVoiceSample={ws.openTtsVoiceSample}
                onPermissionDenied={onPermissionDenied}
                onFingerprintSnapshot={(snapshot) => {
                  const current = fingerprintConfigs[selectedAccountEnvId];
                  if (!current || current.snapshot.instance_id !== snapshot.instance_id) return;
                  const next = { ...current, snapshot };
                  saveFingerprintConfig(user, selectedAccountEnvId, next);
                  refreshLocalConfigs();
                  void patchSessionEnvironment(selectedAccountEnvId, { fingerprint: next }).catch(() =>
                    markFingerprintDirty(user, selectedAccountEnvId)
                  );
                }}
                onImportEnvConfig={({ fingerprint: nextFp, proxy: nextProxy }) => {
                  if (nextFp && typeof nextFp.enabled === "boolean") {
                    saveFingerprintConfig(user, selectedAccountEnvId, nextFp);
                  }
                  if (nextProxy && typeof nextProxy.enabled === "boolean") {
                    saveProxyConfig(user, selectedAccountEnvId, nextProxy);
                  }
                  refreshLocalConfigs();
                  const patch: { fingerprint?: typeof nextFp; proxy?: typeof nextProxy } = {};
                  if (nextFp && typeof nextFp.enabled === "boolean") patch.fingerprint = nextFp;
                  if (nextProxy && typeof nextProxy.enabled === "boolean") patch.proxy = nextProxy;
                  if (Object.keys(patch).length > 0) {
                    void patchSessionEnvironment(selectedAccountEnvId, patch).catch(() =>
                      markFingerprintDirty(user, selectedAccountEnvId)
                    );
                  }
                }}
              />
            )}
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
        {!waExpanded ? (
        <div className="hx-shell__col" aria-label="工具栏">
          <Toolbar
            activePanel={ws.activePanel}
            role={user.role}
            waExpanded={waExpanded}
            onToggleExpand={waMode ? toggleWaExpand : undefined}
            onOpen={ws.togglePanel}
            onPermissionDenied={onPermissionDenied}
            onOpenInternalChat={() => setImOpen(true)}
          />
        </div>
        ) : null}
      </div>

      {imOpen && <ImPage user={user} onClose={() => setImOpen(false)} />}

      <Drawer open={ws.activePanel !== null} title={PANEL_TITLE[ws.activePanel ?? "translation"]} onClose={ws.closePanel}>
        {ws.activePanel === "translation" && (
          <TranslationPanel accountEnvId={ws.selectedEnvId} platform={activePlatform} />
        )}
        {ws.activePanel === "profile" && (
          <ProfilePanel
            accountEnvId={ws.selectedEnvId}
            platform={activePlatform}
            conversationId={ws.selectedConversationId}
            peerName={conversationItems.find((c) => c.id === ws.selectedConversationId)?.peerName}
            waMode={waMode}
          />
        )}
        {ws.activePanel === "session" && <SessionPanel envId={ws.selectedEnvId} sessionEnvs={sessionEnvs} />}
        {ws.activePanel === "ai" && <AiAssistantPanel conversationId={ws.selectedConversationId} onInsert={ws.setComposer} />}
        {ws.activePanel === "material" && (
          <MaterialPanel
            waMode={waMode}
            accountEnvId={ws.selectedEnvId}
            platform={activePlatform}
            onNeedManualConfirm={() => {
              ws.closePanel();
              window.hx?.tg?.setVisible?.(true);
            }}
          />
        )}
      </Drawer>

      <SessionConfigModal
        open={ws.sessionConfigOpen}
        onClose={resetSessionConfigUi}
        mode={sessionConfigMode}
        groups={envGroups}
        initialFingerprint={editingEnvId ? fingerprintConfigs[editingEnvId] ?? null : null}
        initialProxy={editingEnvId ? proxyConfigs[editingEnvId] ?? null : null}
        initialProtocol={editingEnvId ? protocolConfigs[editingEnvId] ?? null : null}
        onLaunch={launchNewSession}
        onSaveEdit={saveExistingFingerprint}
        onRestoreFromBundle={restoreSessionFromEnvBundle}
        restoreBusy={restoreFromBundleBusy}
        onTestProxy={async (proxy) => {
          const wa = window.hx?.wa;
          if (!wa?.testProxy) return { ok: false, error: "test_unavailable" };
          return wa.testProxy(proxy);
        }}
      />

      <Modal
        open={fingerprintInfoEnvId !== null}
        title={`当前环境指纹${fingerprintInfoEnvId ? ` · ${sessionEnvs.find((item) => item.id === fingerprintInfoEnvId)?.name ?? fingerprintInfoEnvId}` : ""}`}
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
            <Button variant="primary" disabled={!newGroupName.trim()} onClick={() => void submitNewGroup()}>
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
            if (e.key === "Enter" && newGroupName.trim()) void submitNewGroup();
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
            <Button variant="primary" disabled={deleteBusy} onClick={() => void confirmDelete()}>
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
          <div>
            删除后本机登录分区会清理，且列表中不可恢复。若已同步环境快照，仍可用该会话协议号在其他设备新建并启用「协议号登录」拉取云端镜像。
          </div>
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
        accountEnvId={selectedAccountEnvId}
        platform={activePlatform}
        onCancel={() => {
          setOutboundSending(false);
          setOutboundPreview(null);
          ws.closeTranslateConfirm();
        }}
        onBeforeSend={() => {
          // 先露出对应平台 WebContentsView，再写回译文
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
        platform={activePlatform}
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
};
