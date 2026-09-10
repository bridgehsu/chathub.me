import { contextBridge, ipcRenderer } from "electron";

/*
 * React 渲染层 preload（MVP 2）：仅通过 contextBridge 暴露白名单 hx.wa.*。
 * 不暴露 ipcRenderer 原始对象 / require / process。
 */
type Bounds = { x: number; y: number; width: number; height: number };
type WaStatus = {
  state: string;
  urlHost: string;
  title: string;
  errorCode?: number;
  errorDesc?: string;
  proxyConfigured?: boolean;
  fingerprint_runtime?: {
    applied_at: string;
    partition_hash: string;
    config_digest: string;
    enabled: boolean;
    ua_applied: string;
    bluetooth_policy: "block" | "allow";
    webrtc_policy: "disable" | "replace" | "passthrough";
    privacy_injection?: boolean;
    permission_handler: true;
    rebuild_required: boolean;
    last_error?: string;
  } | null;
};
type WaEnvironment = {
  tenant_id: string;
  user_id: string;
  role?: string;
  account_env_id?: string;
  access_token?: string;
  api_base_url?: string;
  /** 会话环境复制码：主进程将基于此码计算 partition，使复制环境共享本机登录态。 */
  protocol_account_id?: string;
  /** 显式绑定本机 partition 名（不含 persist: 前缀亦可）；创建时 32 hex 随机，优先于 protocol_account_id。 */
  partition_persist_key?: string;
  fingerprint?: Record<string, unknown>;
  proxy?: {
    enabled: boolean;
    type?: string;
    host?: string;
    port?: string;
    username?: string;
    password?: string;
  };
  session_name?: string;
  source_path?: string;
  /** 远端环境包的分区 32 位随机码；主进程下载后按普通环境包导入。 */
  remote_partition_random_key?: string;
  /** 本机 IndexedDB 已足够时跳过远端导入（系统登录批量恢复）。 */
  skip_if_local_ready?: boolean;
  /** 协议号同机恢复：保留已登录 WebContents，勿因 fingerprint digest 漂移重建。 */
  preserve_logged_in_partition?: boolean;
  /** 环境包平台：wa | tg（写入 partition_snapshot_files.platform）。 */
  platform?: "wa" | "tg" | "whatsapp" | "telegram";
  /**
   * syncPartitionSnapshot：是否在打包前销毁 WebContents（默认 true）。
   * 查看协议号传 false，只 flush 后打包，避免 TG 视图重建黑屏。
   */
  quiesce_views?: boolean;
};

const wa = {
  openEnvironment: (env: WaEnvironment) => ipcRenderer.invoke("hx:wa:open-environment", env),
  rebuildEnvironment: (env: WaEnvironment) => ipcRenderer.invoke("hx:wa:rebuild-environment", env),
  testProxy: (proxy: NonNullable<WaEnvironment["proxy"]>) => ipcRenderer.invoke("hx:wa:test-proxy", proxy),
  probeFingerprint: () => ipcRenderer.invoke("hx:wa:probe-fingerprint"),
  closeEnvironment: (reason = "renderer_request") => ipcRenderer.invoke("hx:wa:close-environment", { reason }),
  setBounds: (r: Bounds) => ipcRenderer.send("hx:wa:set-bounds", r),
  setVisible: (v: boolean) => ipcRenderer.send("hx:wa:set-visible", v),
  /** 聊天区全屏：主进程在 WA 焦点下拦截 Esc 并通知退出 */
  setChromeExpanded: (v: boolean) => ipcRenderer.send("hx:wa:set-chrome-expanded", !!v),
  onChromeExpanded: (cb: (payload: { expanded: boolean }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, payload: { expanded?: boolean }) => {
      cb({ expanded: payload?.expanded === true });
    };
    ipcRenderer.on("hx:wa:chrome-expanded", handler);
    return () => ipcRenderer.removeListener("hx:wa:chrome-expanded", handler);
  },
  onExitExpand: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on("hx:wa:exit-expand", handler);
    return () => ipcRenderer.removeListener("hx:wa:exit-expand", handler);
  },
  reload: () => ipcRenderer.send("hx:wa:reload"),
  openDevTools: () => ipcRenderer.send("hx:wa:open-devtools"),
  clearSession: () => ipcRenderer.invoke("hx:wa:clear-session", { confirm: true }),
  deletePartitionStorage: (env: WaEnvironment) => ipcRenderer.invoke("hx:wa:delete-partition-storage", env),
  restartAfterPartitionCleanup: () => ipcRenderer.invoke("hx:wa:restart-after-partition-cleanup"),
  getStatus: () => ipcRenderer.invoke("hx:wa:get-status"),
  getActiveConversation: () => ipcRenderer.invoke("hx:wa:get-active-conversation"),
  syncLoginState: (env: WaEnvironment) => ipcRenderer.invoke("hx:wa:sync-login-state", env),
  syncPartitionSnapshot: (env: WaEnvironment) => ipcRenderer.invoke("hx:wa:sync-partition-snapshot", env),
  listCachedEnvironments: () => ipcRenderer.invoke("hx:wa:list-cached-environments"),
  exportPartitionSnapshot: (env: WaEnvironment) => ipcRenderer.invoke("hx:wa:export-partition-snapshot", env),
  pickEnvBundle: () => ipcRenderer.invoke("hx:wa:pick-env-bundle"),
  downloadEnvBundle: (input: { remote_partition_random_key: string; access_token?: string; api_base_url?: string }) =>
    ipcRenderer.invoke("hx:wa:download-env-bundle", input),
  importPartitionSnapshot: (env: WaEnvironment & { source_path?: string; remote_partition_random_key?: string; skip_if_local_ready?: boolean }) =>
    ipcRenderer.invoke("hx:wa:import-partition-snapshot", env),
  onPartitionSnapshotStatus: (cb: (v: { state: string }) => void) => { const h = (_: unknown, v: { state: string }) => cb(v); ipcRenderer.on("hx:wa:partition-snapshot-status", h); return () => ipcRenderer.removeListener("hx:wa:partition-snapshot-status", h); },
  runDiagnostic: () => ipcRenderer.invoke("hx:wa:run-diagnostic"),
  bubble: {
    enable: () => ipcRenderer.invoke("hx:wa:bubble-enable", { confirm: true }),
    disable: () => ipcRenderer.invoke("hx:wa:bubble-disable"),
    rescan: () => ipcRenderer.invoke("hx:wa:bubble-rescan"),
    clear: () => ipcRenderer.invoke("hx:wa:bubble-clear"),
    status: () => ipcRenderer.invoke("hx:wa:bubble-status")
  },
  translation: {
    collectVisible: (input: { target_lang?: string; source_lang?: string; limit?: number }) => ipcRenderer.invoke("hx:wa:translation-collect-visible", input),
    applyResults: (results: unknown[]) => ipcRenderer.invoke("hx:wa:translation-apply-results", { results }),
    restore: () => ipcRenderer.invoke("hx:wa:translation-restore"),
    status: () => ipcRenderer.invoke("hx:wa:translation-status"),
    drainMediaRequests: () => ipcRenderer.invoke("hx:wa:translation-media-drain"),
    drainMediaCancels: () => ipcRenderer.invoke("hx:wa:translation-media-cancels"),
    setMediaBusy: (input: { message_id: string; kind: "image" | "audio"; busy: boolean }) => ipcRenderer.invoke("hx:wa:translation-media-busy", input),
    applyMediaResults: (results: unknown[]) => ipcRenderer.invoke("hx:wa:translation-media-apply", { results }),
    resetStuckMedia: () => ipcRenderer.invoke("hx:wa:translation-media-reset-stuck"),
    showToast: (input: { message: string; ms?: number; tone?: "info" | "danger" }) => ipcRenderer.invoke("hx:wa:translation-toast", input),
    clearToast: () => ipcRenderer.invoke("hx:wa:translation-toast-clear"),
    configureOutbound: (input: { enabled: boolean; target_lang?: string; source_lang?: string; access_token?: string | null }) => ipcRenderer.invoke("hx:wa:translation-configure-outbound", input),
    configureBlockedTerms: (input: { terms: Array<{ term: string; match_type?: string; term_hash?: string }> }) =>
      ipcRenderer.invoke("hx:wa:translation-configure-blocked-terms", input)
  },
  sendGuard: {
    enable: () => ipcRenderer.invoke("hx:wa:sendguard-enable", { confirm: true }),
    disable: () => ipcRenderer.invoke("hx:wa:sendguard-disable"),
    status: () => ipcRenderer.invoke("hx:wa:sendguard-status"),
    diag: () => ipcRenderer.invoke("hx:wa:sendguard-diag"),
    refreshPolicies: () => ipcRenderer.invoke("hx:wa:sendguard-policy-refresh")
  },
  recentDlp: {
    enable: () => ipcRenderer.invoke("hx:wa:recentdlp-enable", { confirm: true }),
    disable: () => ipcRenderer.invoke("hx:wa:recentdlp-disable"),
    status: () => ipcRenderer.invoke("hx:wa:recentdlp-status"),
    diag: () => ipcRenderer.invoke("hx:wa:recentdlp-diag"),
    scan: () => ipcRenderer.invoke("hx:wa:recentdlp-scan"),
    unlock: (role: string) => ipcRenderer.invoke("hx:wa:recentdlp-unlock", { role })
  },
  archiveTrace: {
    start: (input: { tenant_id: string; user_id: string; role?: string; account_env_id: string; access_token: string; api_base_url?: string }) => ipcRenderer.invoke("hx:wa:archive-trace-start", input),
    stop: () => ipcRenderer.invoke("hx:wa:archive-trace-stop"),
    status: () => ipcRenderer.invoke("hx:wa:archive-trace-status")
  },
  readComposeText: () => ipcRenderer.invoke("hx:wa:read-compose-text"),
  measureComposeAnchor: () => ipcRenderer.invoke("hx:wa:measure-compose-anchor"),
  clearComposeText: () => ipcRenderer.invoke("hx:wa:clear-compose-text"),
  sendTranslatedText: (input: { text: string; original_text?: string }) => ipcRenderer.invoke("hx:wa:send-translated-text", input),
  onOutboundTranslatePreview: (cb: (p: { text: string; error?: string }) => void) => {
    const handler = (_e: unknown, p: { text: string; error?: string }) => cb(p || { text: "" });
    ipcRenderer.on("hx:wa:outbound-translate-preview", handler);
    return () => ipcRenderer.removeListener("hx:wa:outbound-translate-preview", handler);
  },
  onOutboundTranslatePreviewDismiss: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on("hx:wa:outbound-translate-preview-dismiss", handler);
    return () => ipcRenderer.removeListener("hx:wa:outbound-translate-preview-dismiss", handler);
  },
  onOutboundComposeChanged: (cb: (p: { text: string }) => void) => {
    const handler = (_e: unknown, p: { text: string }) => cb(p || { text: "" });
    ipcRenderer.on("hx:wa:outbound-compose-changed", handler);
    return () => ipcRenderer.removeListener("hx:wa:outbound-compose-changed", handler);
  },
  setOutboundConfirmDismissCatcher: (input: { enabled: boolean; bottom_reserve_px?: number }) =>
    ipcRenderer.invoke("hx:wa:outbound-confirm-dismiss-catcher", input),
  setOutboundConfirmSession: (input: { enabled: boolean }) =>
    ipcRenderer.invoke("hx:wa:outbound-confirm-session", input),
  onStatus: (cb: (p: WaStatus) => void) => {
    const handler = (_e: unknown, p: WaStatus) => cb(p);
    ipcRenderer.on("hx:wa:status", handler);
    return () => ipcRenderer.removeListener("hx:wa:status", handler);
  }
};

const materials = {
  list: () => ipcRenderer.invoke("hx:materials:list"),
  getFolder: () => ipcRenderer.invoke("hx:materials:get-folder"),
  pickFolder: () => ipcRenderer.invoke("hx:materials:pick-folder"),
  sendToWhatsApp: (input: { id: string; account_env_id?: string }) => ipcRenderer.invoke("hx:materials:send-to-wa", input),
  sendRemoteToWhatsApp: (input: {
    media_id: string;
    type: string;
    name: string;
    mime_type: string;
    file_url?: string;
    access_token?: string;
    api_base_url?: string;
    account_env_id?: string;
  }) => ipcRenderer.invoke("hx:materials:send-remote-to-wa", input),
  sendRemoteToTelegram: (input: {
    media_id: string;
    type: string;
    name: string;
    mime_type: string;
    file_url?: string;
    access_token?: string;
    api_base_url?: string;
    account_env_id?: string;
  }) => ipcRenderer.invoke("hx:materials:send-remote-to-tg", input)
};

const tts = {
  preflightSpeechText: (input: { text: string; platform?: "whatsapp" | "telegram" }) =>
    ipcRenderer.invoke("hx:tts:preflight-speech-text", input),
  sendAudioToWhatsApp: (input: { audio_url: string; account_env_id?: string; clear_compose?: boolean }) =>
    ipcRenderer.invoke("hx:tts:send-audio-url", input),
  sendAudioToTelegram: (input: { audio_url: string; account_env_id?: string; clear_compose?: boolean }) =>
    ipcRenderer.invoke("hx:tts:send-audio-url-tg", input),
  onProgress: (cb: (p: { phase: string; percent: number }) => void) => {
    const handler = (_e: unknown, p: { phase: string; percent: number }) => cb(p);
    ipcRenderer.on("hx:tts:progress", handler);
    return () => ipcRenderer.removeListener("hx:tts:progress", handler);
  }
};

const updates = {
  getAppMeta: (): Promise<{ version: string; release_platform: "mac_arm64" | "mac_x64" | "win_x64" | null }> =>
    ipcRenderer.invoke("hx:app:get-meta"),
  openDownload: (url: string): Promise<{ ok?: boolean; error?: string; will_quit?: boolean }> =>
    ipcRenderer.invoke("hx:updates:open-download", { url })
};

const auth = {
  syncAccessToken: (access_token: string, reason?: string) =>
    ipcRenderer.invoke("hx:auth:sync-access-token", { access_token, reason }),
  syncOperatorCtx: (input: {
    user_id?: string;
    role?: string;
    tenant_id?: string;
    delete_unrestricted?: boolean;
    username?: string;
    nickname?: string;
  }) => ipcRenderer.invoke("hx:auth:sync-operator-ctx", input),
  writeMonitorSession: (input: {
    state: "logged_in" | "logged_out";
    reason: string;
    user?: {
      user_id: string;
      username: string;
      nickname?: string;
      role: string;
      tenant_id: string;
    };
  }) => ipcRenderer.invoke("hx:auth:write-monitor-session", input),
  onTokenStale: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on("hx:auth:token-stale", handler);
    return () => ipcRenderer.removeListener("hx:auth:token-stale", handler);
  }
};

const crash = {
  record: (input: { type: "renderer_exception" | "renderer_rejection"; error_name?: string; stack?: string }) =>
    ipcRenderer.invoke("hx:crash:record", input)
};

const qaCrash = {
  isEnabled: () => ipcRenderer.invoke("hx:qa-crash:is-enabled"),
  trigger: (type: "main_exception" | "main_rejection" | "renderer_crashed" | "child_process_gone" | "previous_run_crashed") =>
    ipcRenderer.invoke("hx:qa-crash:trigger", { type })
};

const takeover = {
  getState: () => ipcRenderer.invoke("hx:takeover:state"),
  refresh: () => ipcRenderer.invoke("hx:takeover:refresh"),
  onState: (cb: (p: unknown) => void) => {
    const handler = (_e: unknown, p: unknown) => cb(p);
    ipcRenderer.on("hx:takeover:state", handler);
    return () => ipcRenderer.removeListener("hx:takeover:state", handler);
  }
};

const presence = {
  onSynced: (cb: (p: { envs?: Array<{ env_id: string; synced_at: string }> }) => void) => {
    const handler = (_e: unknown, p: { envs?: Array<{ env_id: string; synced_at: string }> }) => cb(p || {});
    ipcRenderer.on("hx:presence:synced", handler);
    return () => ipcRenderer.removeListener("hx:presence:synced", handler);
  }
};

/** Telegram Phase 1：登录容器 + 入站翻译（无 Send Guard / 归档） */
const tg = {
  openEnvironment: (env: WaEnvironment) => ipcRenderer.invoke("hx:tg:open-environment", env),
  /** 回到当前 TG 会话时调用：不存在则重建，存在则强制露出（防白屏） */
  ensure: (env: WaEnvironment) => ipcRenderer.invoke("hx:tg:ensure", env),
  closeEnvironment: (input?: { account_env_id?: string }) => ipcRenderer.invoke("hx:tg:close-environment", input || {}),
  setBounds: (r: Bounds) => ipcRenderer.send("hx:tg:set-bounds", r),
  setVisible: (v: boolean) => ipcRenderer.send("hx:tg:set-visible", v),
  openDevTools: () => ipcRenderer.send("hx:tg:open-devtools"),
  reload: () => ipcRenderer.invoke("hx:tg:reload"),
  getStatus: () => ipcRenderer.invoke("hx:tg:get-status"),
  getActiveConversation: () => ipcRenderer.invoke("hx:tg:get-active-conversation"),
  enabled: () => ipcRenderer.invoke("hx:tg:enabled"),
  syncPartitionSnapshot: (env: WaEnvironment) => ipcRenderer.invoke("hx:tg:sync-partition-snapshot", env),
  listCachedEnvironments: () => ipcRenderer.invoke("hx:tg:list-cached-environments"),
  exportPartitionSnapshot: (env: WaEnvironment) => ipcRenderer.invoke("hx:tg:export-partition-snapshot", env),
  pickEnvBundle: () => ipcRenderer.invoke("hx:tg:pick-env-bundle"),
  downloadEnvBundle: (input: { remote_partition_random_key: string; access_token?: string; api_base_url?: string }) =>
    ipcRenderer.invoke("hx:tg:download-env-bundle", input),
  importPartitionSnapshot: (env: WaEnvironment & { source_path?: string; remote_partition_random_key?: string; skip_if_local_ready?: boolean }) =>
    ipcRenderer.invoke("hx:tg:import-partition-snapshot", env),
  onPartitionSnapshotStatus: (cb: (s: { state: string; reason?: string }) => void) => {
    const handler = (_e: unknown, s: { state: string; reason?: string }) => cb(s || { state: "unknown" });
    ipcRenderer.on("hx:tg:partition-snapshot-status", handler);
    return () => ipcRenderer.removeListener("hx:tg:partition-snapshot-status", handler);
  },
  onStatus: (cb: (s: WaStatus & { platform?: string }) => void) => {
    const handler = (_e: unknown, s: WaStatus & { platform?: string }) => cb(s);
    ipcRenderer.on("hx:tg:status", handler);
    return () => ipcRenderer.removeListener("hx:tg:status", handler);
  },
  translation: {
    collectVisible: (input: { target_lang?: string; source_lang?: string; limit?: number }) =>
      ipcRenderer.invoke("hx:tg:translation-collect-visible", input),
    applyResults: (results: unknown[]) => ipcRenderer.invoke("hx:tg:translation-apply-results", { results }),
    restore: () => ipcRenderer.invoke("hx:tg:translation-restore"),
    status: () => ipcRenderer.invoke("hx:tg:translation-status"),
    configureOutbound: (input: { enabled?: boolean; target_lang?: string; source_lang?: string; access_token?: string | null }) =>
      ipcRenderer.invoke("hx:tg:configure-outbound", input),
    configureBlockedTerms: (input: { terms: Array<{ term: string; match_type?: string; term_hash?: string }> }) =>
      ipcRenderer.invoke("hx:tg:translation-configure-blocked-terms", input),
    drainMediaRequests: () => ipcRenderer.invoke("hx:tg:translation-media-drain"),
    drainMediaCancels: () => ipcRenderer.invoke("hx:tg:translation-media-cancels"),
    setMediaBusy: (input: { message_id: string; kind: "image" | "audio"; busy: boolean }) =>
      ipcRenderer.invoke("hx:tg:translation-media-busy", input),
    applyMediaResults: (results: unknown[]) => ipcRenderer.invoke("hx:tg:translation-media-apply", { results }),
    resetStuckMedia: () => ipcRenderer.invoke("hx:tg:translation-media-reset-stuck"),
    ensureMediaButtons: () => ipcRenderer.invoke("hx:tg:translation-media-ensure"),
    showToast: (input: { message: string; ms?: number; tone?: "info" | "danger" }) =>
      ipcRenderer.invoke("hx:tg:translation-toast", input),
    clearToast: () => ipcRenderer.invoke("hx:tg:translation-toast-clear")
  },
  sendGuard: {
    enable: (input?: { target_lang?: string; source_lang?: string }) =>
      ipcRenderer.invoke("hx:tg:sendguard-enable", { confirm: true, ...(input || {}) }),
    disable: () => ipcRenderer.invoke("hx:tg:sendguard-disable"),
    status: () => ipcRenderer.invoke("hx:tg:sendguard-status"),
    refreshPolicies: () => ipcRenderer.invoke("hx:tg:sendguard-policy-refresh")
  },
  recentDlp: {
    enable: () => ipcRenderer.invoke("hx:tg:recentdlp-enable", { confirm: true }),
    disable: () => ipcRenderer.invoke("hx:tg:recentdlp-disable"),
    status: () => ipcRenderer.invoke("hx:tg:recentdlp-status"),
    diag: () => ipcRenderer.invoke("hx:tg:recentdlp-diag"),
    scan: () => ipcRenderer.invoke("hx:tg:recentdlp-scan"),
    unlock: (role: string) => ipcRenderer.invoke("hx:tg:recentdlp-unlock", { role })
  },
  redaction: {
    enable: () => ipcRenderer.invoke("hx:tg:redaction-enable"),
    disable: () => ipcRenderer.invoke("hx:tg:redaction-disable")
  },
  archiveTrace: {
    start: (input: {
      tenant_id: string;
      user_id: string;
      role?: string;
      account_env_id: string;
      access_token: string;
      api_base_url?: string;
    }) => ipcRenderer.invoke("hx:tg:archive-trace-start", input),
    stop: () => ipcRenderer.invoke("hx:tg:archive-trace-stop"),
    status: () => ipcRenderer.invoke("hx:tg:archive-trace-status")
  },
  presence: {
    start: (input: { account_env_id: string; access_token: string; api_base_url?: string }) =>
      ipcRenderer.invoke("hx:tg:presence-heartbeat-start", input)
  },
  onOutboundTranslatePreview: (cb: (p: { text: string; error?: string }) => void) => {
    const handler = (_e: unknown, p: { text: string; error?: string }) => cb(p);
    ipcRenderer.on("hx:tg:outbound-translate-preview", handler);
    return () => ipcRenderer.removeListener("hx:tg:outbound-translate-preview", handler);
  },
  onOutboundTranslatePreviewDismiss: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on("hx:tg:outbound-translate-preview-dismiss", handler);
    return () => ipcRenderer.removeListener("hx:tg:outbound-translate-preview-dismiss", handler);
  },
  onOutboundComposeChanged: (cb: (p: { text: string }) => void) => {
    const handler = (_e: unknown, p: { text: string }) => cb(p || { text: "" });
    ipcRenderer.on("hx:tg:outbound-compose-changed", handler);
    return () => ipcRenderer.removeListener("hx:tg:outbound-compose-changed", handler);
  },
  setOutboundConfirmDismissCatcher: (input: { enabled: boolean; bottom_reserve_px?: number }) =>
    ipcRenderer.invoke("hx:tg:outbound-confirm-dismiss-catcher", input),
  setOutboundConfirmSession: (input: { enabled: boolean }) =>
    ipcRenderer.invoke("hx:tg:outbound-confirm-session", input),
  measureComposeAnchor: () => ipcRenderer.invoke("hx:tg:measure-compose-anchor"),
  sendTranslatedText: (input: { text: string; original_text?: string }) =>
    ipcRenderer.invoke("hx:tg:send-translated-text", input)
};

const ui = {
  setTheme: (theme: "light" | "dark") => ipcRenderer.invoke("hx:ui:set-theme", { theme }),
  /** Push renderer localStorage `hx_ui_locale` so main-process overlays match. */
  setLocale: (locale: "zh" | "en") => ipcRenderer.invoke("hx:ui:set-locale", { locale }),
  getLocale: () => ipcRenderer.invoke("hx:ui:get-locale") as Promise<{ locale: "zh" | "en" }>,
  openThemePopup: (input: { x: number; y: number; theme: "light" | "dark"; width?: number; height?: number }) =>
    ipcRenderer.invoke("hx:ui:theme-popup-open", input),
  closeThemePopup: () => ipcRenderer.invoke("hx:ui:theme-popup-close"),
  raiseThemePopup: () => ipcRenderer.invoke("hx:ui:theme-popup-raise"),
  onThemePicked: (cb: (theme: "light" | "dark") => void) => {
    const handler = (_e: unknown, p: { theme?: string }) => {
      cb(p?.theme === "light" ? "light" : "dark");
    };
    ipcRenderer.on("hx:ui:theme-picked", handler);
    return () => ipcRenderer.removeListener("hx:ui:theme-picked", handler);
  },
  onThemePopupClosed: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on("hx:ui:theme-popup-closed", handler);
    return () => ipcRenderer.removeListener("hx:ui:theme-popup-closed", handler);
  },
  openOutboundConfirm: (input: {
    bounds: { x: number; y: number; width: number; height: number };
    snap: unknown;
    platform?: "whatsapp" | "telegram";
  }) => ipcRenderer.invoke("hx:outbound-confirm:open", input),
  updateOutboundConfirm: (input: {
    bounds?: { x: number; y: number; width: number; height: number };
    snap: unknown;
    platform?: "whatsapp" | "telegram";
  }) => ipcRenderer.invoke("hx:outbound-confirm:update", input),
  closeOutboundConfirm: () => ipcRenderer.invoke("hx:outbound-confirm:close"),
  onOutboundConfirmAction: (cb: (p: { type: string; text?: string }) => void) => {
    const handler = (_e: unknown, p: { type: string; text?: string }) => cb(p || { type: "" });
    ipcRenderer.on("hx:outbound-confirm:action", handler);
    return () => ipcRenderer.removeListener("hx:outbound-confirm:action", handler);
  }
};

const dlp = {
  sessionLockStatus: () => ipcRenderer.invoke("hx:dlp:session-lock-status"),
  applyRemoteUnlock: () => ipcRenderer.invoke("hx:dlp:apply-remote-unlock"),
  onSessionLockChanged: (
    cb: (st: {
      locked?: boolean;
      wa_recent_dlp_locked?: boolean;
      wa_policy_locked?: boolean;
      tg_recent_dlp_locked?: boolean;
      backend_locked?: boolean;
    }) => void
  ) => {
    const handler = (_e: unknown, st: Record<string, unknown>) => cb(st || {});
    ipcRenderer.on("hx:dlp:session-lock-changed", handler);
    return () => ipcRenderer.removeListener("hx:dlp:session-lock-changed", handler);
  },
  onForceLogout: (cb: (p: { reason?: string }) => void) => {
    const handler = (_e: unknown, p: { reason?: string }) => cb(p || {});
    ipcRenderer.on("hx:dlp:force-logout", handler);
    return () => ipcRenderer.removeListener("hx:dlp:force-logout", handler);
  }
};

const network = {
  getLinkStatus: () =>
    ipcRenderer.invoke("hx:network:link-status") as Promise<{ online: boolean; locked: boolean }>,
  onLinkChanged: (cb: (st: { online: boolean; locked: boolean }) => void) => {
    const handler = (_e: unknown, st: { online: boolean; locked: boolean }) =>
      cb(st || { online: true, locked: false });
    ipcRenderer.on("hx:network:link-changed", handler);
    return () => ipcRenderer.removeListener("hx:network:link-changed", handler);
  }
};

contextBridge.exposeInMainWorld("hx", {
  appName: "HX Translator",
  stage: "MVP2",
  platform: process.platform,
  wa,
  tg,
  materials,
  tts,
  updates,
  auth,
  crash,
  qaCrash,
  takeover,
  presence,
  ui,
  dlp,
  network
});
