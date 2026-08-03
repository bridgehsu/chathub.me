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
  fingerprint?: { enabled: boolean; os: string; user_agent: string; bluetooth: string; webrtc: string; [key: string]: string | boolean };
  proxy?: {
    enabled: boolean;
    type?: string;
    host?: string;
    port?: string;
    username?: string;
    password?: string;
  };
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
  onExitExpand: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on("hx:wa:exit-expand", handler);
    return () => ipcRenderer.removeListener("hx:wa:exit-expand", handler);
  },
  reload: () => ipcRenderer.send("hx:wa:reload"),
  openDevTools: () => ipcRenderer.send("hx:wa:open-devtools"),
  clearSession: () => ipcRenderer.invoke("hx:wa:clear-session", { confirm: true }),
  getStatus: () => ipcRenderer.invoke("hx:wa:get-status"),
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
  clearComposeText: () => ipcRenderer.invoke("hx:wa:clear-compose-text"),
  sendTranslatedText: (input: { text: string; original_text?: string }) => ipcRenderer.invoke("hx:wa:send-translated-text", input),
  onOutboundTranslatePreview: (cb: (p: { text: string; error?: string }) => void) => {
    const handler = (_e: unknown, p: { text: string; error?: string }) => cb(p || { text: "" });
    ipcRenderer.on("hx:wa:outbound-translate-preview", handler);
    return () => ipcRenderer.removeListener("hx:wa:outbound-translate-preview", handler);
  },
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
  }) => ipcRenderer.invoke("hx:materials:send-remote-to-wa", input)
};

const tts = {
  sendAudioToWhatsApp: (input: { audio_url: string; account_env_id?: string; clear_compose?: boolean }) =>
    ipcRenderer.invoke("hx:tts:send-audio-url", input),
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

contextBridge.exposeInMainWorld("hx", {
  appName: "HX Translator",
  stage: "MVP2",
  platform: process.platform,
  wa,
  materials,
  tts,
  updates,
  auth,
  crash,
  qaCrash,
  takeover,
  presence
});
