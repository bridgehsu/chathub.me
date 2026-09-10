export {};

/**
 * 桌面渲染进程 `window.hx` 类型声明（与 electron/preload.ts 白名单对齐）。
 * 优化点：抽取重复环境/结果类型；导出/导入环境包字段与 preload 一致。
 */

// —— 通用原语 ————————————————————————————————————————————————

type HxBounds = { x: number; y: number; width: number; height: number };
type HxUnsubscribe = () => void;
type HxIpcError = { error: string };
type HxOkOrError = { ok?: boolean; error?: string };
type HxJsonOrError = Record<string, unknown> | HxIpcError;
type HxMediaKind = "image" | "audio";
type HxToastTone = "info" | "danger";
type HxEnvBundleFormat = "partition-only" | "env-bundle";

type HxProxyConfig = {
  enabled: boolean;
  type?: string;
  host?: string;
  port?: string;
  username?: string;
  password?: string;
};

/** 打开/重建/导出/导入 WA 环境时的公共载荷（与 preload WaEnvironment 对齐）。 */
type HxWaEnvironment = {
  tenant_id: string;
  user_id: string;
  role?: string;
  account_env_id?: string;
  access_token?: string;
  api_base_url?: string;
  // —— 会话环境 / Chromium partition ——————————————————————————
  /** 协议号：仅用于快照同步等独立 IPC，open-environment 不再据此选 partition。 */
  protocol_account_id?: string;
  /** 本机固定 partition 名（创建时 32 hex 随机；open 必填）。 */
  partition_persist_key?: string;
  fingerprint?: object;
  proxy?: object;
  session_name?: string;
  /** 已选文件路径时跳过二次选文件对话框（导入）。 */
  source_path?: string;
  /** 从后端按该 32 位分区随机码下载环境包后导入。 */
  remote_partition_random_key?: string;
  /** 本机 IndexedDB 已足够时跳过远端导入。 */
  skip_if_local_ready?: boolean;
  /**
   * 协议号同机恢复：本地同号分区已有登录态时，即使 fingerprint digest 与缓存视图不一致，
   * 也不销毁重建 WebContents（避免 WA/TG 判新设备扫码）。
   */
  preserve_logged_in_partition?: boolean;
  /** 环境包平台：wa | tg（写入 partition_snapshot_files.platform）。 */
  platform?: "wa" | "tg" | "whatsapp" | "telegram";
  /**
   * syncPartitionSnapshot：是否在打包前销毁 WebContents（默认 true）。
   * 查看协议号传 false，只 flush 后打包，避免 TG 视图重建黑屏。
   */
  quiesce_views?: boolean;
};

type HxCanceledOk = { ok: true; canceled: true };
type HxFail = { ok: false; error: string };

type HxExportPartitionResult =
  | { ok: true; canceled?: false; path: string; bytes: number }
  | HxCanceledOk
  | HxFail;

type HxPickEnvBundleResult =
  | {
      ok: true;
      canceled?: false;
      path: string;
      format: HxEnvBundleFormat;
      has_fingerprint: boolean;
      fingerprint?: Record<string, unknown> | null;
      proxy?: Record<string, unknown> | null;
    }
  | HxCanceledOk
  | HxFail;

type HxImportPartitionResult =
  | {
      ok: true;
      canceled?: false;
      skipped?: boolean;
      format?: HxEnvBundleFormat;
      path?: string;
      partition?: string;
      idb_bytes?: number;
      has_fingerprint?: boolean;
      fingerprint?: Record<string, unknown> | null;
      proxy?: Record<string, unknown> | null;
    }
  | HxCanceledOk
  | HxFail;

type FingerprintRuntimeStatus = {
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
};

type HxWaStatus = {
  state: string;
  urlHost: string;
  title: string;
  errorCode?: number;
  errorDesc?: string;
  proxyConfigured?: boolean;
  fingerprint_runtime?: FingerprintRuntimeStatus | null;
};

type HxTgStatus = HxWaStatus & {
  /** true=已登录（有聊天列表），false=未登录（二维码/登录页） */
  session_ready?: boolean;
};

type HxFingerprintProbeResult = {
  ok: boolean;
  probed_at?: string;
  user_agent?: string;
  platform?: string;
  language?: string;
  languages?: string[];
  hardware_concurrency?: number | null;
  device_memory?: number | null;
  do_not_track?: string | null;
  webgl_vendor?: string | null;
  webgl_renderer?: string | null;
  webgpu?: string;
  speech_voices_count?: number | null;
  battery?: { charging: boolean | null; level: number | null } | null;
  screen?: { width: number; height: number; color_depth: number; device_pixel_ratio: number };
  timezone?: string;
  hx_webrtc_marker?: string | null;
  hx_privacy_marker?: string | null;
  client_rect_sample?: { width: number; height: number } | null;
  network?: {
    ip?: string | null;
    country?: string | null;
    region?: string | null;
    city?: string | null;
    org?: string | null;
    timezone?: string | null;
    fetch_error?: string;
  } | null;
  error?: string;
};

type HxMaterialItem = {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  thumbnailDataUrl: string;
};

type HxRemoteMediaInput = {
  media_id: string;
  type: string;
  name: string;
  mime_type: string;
  file_url?: string;
  access_token?: string;
  api_base_url?: string;
  account_env_id?: string;
};

type HxSendMediaResult = {
  ok?: boolean;
  sent?: boolean;
  attached?: boolean;
  reason?: string;
  error?: string;
  status?: number;
  send_mode?: string;
};

type HxArchiveTraceInput = {
  tenant_id: string;
  user_id: string;
  role?: string;
  account_env_id: string;
  access_token: string;
  api_base_url?: string;
};

type HxTranslationCollectInput = {
  target_lang?: string;
  source_lang?: string;
  limit?: number;
};

type HxOutboundConfigInput = {
  enabled: boolean;
  target_lang?: string;
  source_lang?: string;
  access_token?: string | null;
};

type HxBlockedTermsInput = {
  terms: Array<{ term: string; match_type?: string; term_hash?: string }>;
};

type HxMediaBusyInput = {
  message_id: string;
  kind: HxMediaKind;
  busy: boolean;
};

// —— WhatsApp 桥 ————————————————————————————————————————————

interface HxWaBridge {

  openEnvironment(env: HxWaEnvironment): Promise<{
    opened: boolean;
    reused?: boolean;
    environment_hash?: string;
    error?: string;
    fingerprint_runtime?: FingerprintRuntimeStatus | null;
  }>;

  syncLoginState(env: HxWaEnvironment): Promise<{ ok: boolean; error?: string }>;

  syncPartitionSnapshot(env: HxWaEnvironment): Promise<{ ok: boolean; error?: string }>;

  /** 仍缓存且未销毁的 WA 视图列表（定时上传）。 */
  listCachedEnvironments(): Promise<{
    ok: boolean;
    environments?: Array<{ account_env_id: string; partition: string; environment_hash: string }>;
  }>;

  /** 手动导出环境包：meta + fingerprint + partition（对齐 example）。 */
  exportPartitionSnapshot(env: HxWaEnvironment): Promise<HxExportPartitionResult>;

  /** 选择环境包并读取指纹/代理（不写入 partition；新增会话「从环境包恢复」）。 */
  pickEnvBundle(): Promise<HxPickEnvBundleResult>;

  /** 按协议号下载云端环境包并 peek（与 pickEnvBundle 同形，再走 source_path 导入）。 */
  downloadEnvBundle(input: {
    remote_partition_random_key: string;
    access_token?: string;
    api_base_url?: string;
  }): Promise<HxPickEnvBundleResult>;

  /** 从本地环境包 / partition 快照导入到当前会话。 */
  importPartitionSnapshot(env: HxWaEnvironment): Promise<HxImportPartitionResult>;
  onPartitionSnapshotStatus(cb: (value: { state: string; reason?: string }) => void): HxUnsubscribe;

  rebuildEnvironment(env: HxWaEnvironment): Promise<{
    rebuilt: boolean;
    environment_hash?: string;
    error?: string;
    fingerprint_runtime?: FingerprintRuntimeStatus | null;
  }>;
  testProxy(proxy: HxProxyConfig | object): Promise<{ ok: boolean; ms?: number; error?: string; status?: number }>;
  probeFingerprint(): Promise<HxFingerprintProbeResult>;
  closeEnvironment(reason?: string): Promise<{ closed: boolean }>;
  setBounds(r: HxBounds): void;
  setVisible(v: boolean): void;
  /** 聊天区全屏：主进程在 WA 焦点下拦截 Esc 并通知退出 */
  setChromeExpanded?(expanded: boolean): void;
  /** OS 全屏切换后通知重校 WebContentsView bounds */
  onChromeExpanded?(cb: (payload: { expanded: boolean }) => void): HxUnsubscribe;
  onExitExpand?(cb: () => void): HxUnsubscribe;
  reload(): void;
  openDevTools(): void;
  clearSession(): Promise<{ cleared: boolean; need_reopen?: boolean; error?: string }>;
  deletePartitionStorage(env: HxWaEnvironment): Promise<{ deleted: boolean; error?: string }>;
  restartAfterPartitionCleanup(): Promise<{ restarting: boolean }>;
  getStatus(): Promise<HxWaStatus>;
  getActiveConversation(): Promise<{
    ok: boolean;
    conversation_id?: string;
    peer_name?: string | null;
    chat_type?: "direct" | "group";
    reason?: string;
  }>;
  runDiagnostic(): Promise<unknown>;

  bubble: {
    enable(): Promise<unknown>;
    disable(): Promise<unknown>;
    rescan(): Promise<unknown>;
    clear(): Promise<unknown>;
    status(): Promise<{
      replacement_enabled?: boolean;
      processed_count?: number;
      restored_count?: number;
      rejected_count?: number;
      last_scan_at?: string | null;
      last_restore_at?: string | null;
      overlay_detected?: boolean;
      external_translation_block_detected?: boolean;
      send_guard_status?: string;
    }>;
  };

  translation: {
    collectVisible(input: HxTranslationCollectInput): Promise<{
      requested?: number;
      skipped?: number;
      scope_main_only?: boolean;
      pane_side_touched?: boolean;
      targets?: Array<{
        trace_id: string;
        redacted_text: string;
        target_lang: string;
        source_lang?: string;
        conversation_fingerprint_hash: string;
        message_fingerprint_hash: string;
        redacted_char_count: number;
        unsafe: boolean;
        locked: boolean;
      }>;
      error?: string;
    }>;
    applyResults(
      results: Array<{
        trace_id: string;
        ok: boolean;
        translated_text?: string;
        provider?: string;
        fallback_used?: boolean;
        fallback_provider?: string | null;
        retry_count?: number;
        error_code?: string;
        error_safe_message?: string;
        low_confidence_language?: boolean;
      }>
    ): Promise<HxJsonOrError>;
    restore(): Promise<HxJsonOrError>;
    status(): Promise<HxJsonOrError>;
    drainMediaRequests(): Promise<{
      requests?: Array<{
        message_id: string;
        kind: HxMediaKind;
        mime_type: string;
        content_base64: string;
        media_fingerprint_hash: string;
        message_fingerprint_hash: string;
        byte_length: number;
      }>;
      errors?: Array<{ message_id: string; kind: string; error: string }>;
      cancels?: Array<{ message_id: string; kind: HxMediaKind }>;
      deferred_login?: boolean;
      error?: string;
    }>;
    drainMediaCancels(): Promise<{ cancels?: Array<{ message_id: string; kind: HxMediaKind }> } | HxIpcError>;
    setMediaBusy(input: HxMediaBusyInput): Promise<HxJsonOrError>;
    applyMediaResults(
      results: Array<{
        message_id: string;
        kind: HxMediaKind;
        ok: boolean;
        recognized_text?: string;
        translated_text?: string;
        skipped_same_language?: boolean;
        error_safe_message?: string;
        error_code?: string;
        quiet?: boolean;
      }>
    ): Promise<HxJsonOrError>;
    resetStuckMedia(): Promise<{ reset?: number } | HxIpcError>;
    showToast(input: { message: string; ms?: number; tone?: HxToastTone }): Promise<HxJsonOrError>;
    clearToast(): Promise<HxJsonOrError>;
    configureOutbound(input: HxOutboundConfigInput): Promise<HxJsonOrError>;
    configureBlockedTerms(input: HxBlockedTermsInput): Promise<HxJsonOrError>;
  };

  sendGuard: {
    enable(): Promise<SendGuardStatus | HxIpcError>;
    disable(): Promise<SendGuardStatus | HxIpcError>;
    status(): Promise<SendGuardStatus | HxIpcError>;
    diag(): Promise<HxJsonOrError>;
    refreshPolicies(): Promise<HxJsonOrError>;
  };

  recentDlp: {
    enable(): Promise<RecentDlpStatus | HxIpcError>;
    disable(): Promise<RecentDlpStatus | HxIpcError>;
    status(): Promise<RecentDlpStatus | HxIpcError>;
    diag(): Promise<HxJsonOrError>;
    scan(): Promise<HxJsonOrError>;
    unlock(role: string): Promise<HxJsonOrError>;
  };

  archiveTrace: {
    start(input: HxArchiveTraceInput): Promise<Record<string, unknown> | HxOkOrError>;
    stop(): Promise<Record<string, unknown> | HxOkOrError>;
    status(): Promise<Record<string, unknown> | HxOkOrError>;
  };

  onStatus(cb: (p: HxWaStatus) => void): HxUnsubscribe;
  readComposeText(): Promise<{
    ok?: boolean;
    text?: string;
    has_compose?: boolean;
    error?: string;
    reason?: string;
  }>;
  measureComposeAnchor?(): Promise<{
    ok?: boolean;
    error?: string;
    width?: number;
    height?: number;
    window_x?: number;
    window_y?: number;
    window_bottom?: number;
    platform?: string;
  }>;
  clearComposeText(): Promise<{ ok?: boolean; cleared?: boolean; error?: string; reason?: string }>;
  sendTranslatedText(input: {
    text: string;
    original_text?: string;
  }): Promise<{
    ok?: boolean;
    error?: string;
    reason?: string;
    replaced?: boolean;
    send_clicked?: boolean;
  }>;
  onOutboundTranslatePreview(cb: (p: { text: string; error?: string }) => void): HxUnsubscribe;
  onOutboundTranslatePreviewDismiss?(cb: () => void): HxUnsubscribe;
  onOutboundComposeChanged?(cb: (p: { text: string }) => void): HxUnsubscribe;
  setOutboundConfirmDismissCatcher?(input: {
    enabled: boolean;
    bottom_reserve_px?: number;
  }): Promise<Record<string, unknown>>;
  setOutboundConfirmSession?(input: { enabled: boolean }): Promise<Record<string, unknown>>;
}

// —— 材料 / 更新 / TTS ——————————————————————————————————————

interface HxMaterialsBridge {
  list(): Promise<{ folder?: string; items?: HxMaterialItem[]; error?: string }>;
  getFolder(): Promise<{ folder?: string; error?: string }>;
  pickFolder(): Promise<{
    folder?: string;
    items?: HxMaterialItem[];
    cancelled?: boolean;
    error?: string;
  }>;
  sendToWhatsApp(input: { id: string; account_env_id?: string }): Promise<HxSendMediaResult>;
  sendRemoteToWhatsApp(input: HxRemoteMediaInput): Promise<HxSendMediaResult>;
  sendRemoteToTelegram?(input: HxRemoteMediaInput): Promise<HxSendMediaResult>;
}

interface HxUpdatesBridge {
  getAppMeta(): Promise<{
    version: string;
    release_platform: "mac_arm64" | "mac_x64" | "win_x64" | null;
  }>;
  openDownload(url: string): Promise<{ ok?: boolean; error?: string; will_quit?: boolean }>;
}

interface HxTtsBridge {
  preflightSpeechText?(input: {
    text: string;
    platform?: "whatsapp" | "telegram";
  }): Promise<{
    ok?: boolean;
    blocked?: boolean;
    locked?: boolean;
    alerted?: boolean;
    reason?: string;
    error?: string;
    reason_code?: string;
    highest_level?: string;
    matched_policy_ids?: string[];
  }>;
  sendAudioToWhatsApp(input: {
    audio_url: string;
    account_env_id?: string;
    clear_compose?: boolean;
  }): Promise<HxSendMediaResult>;
  sendAudioToTelegram?(input: {
    audio_url: string;
    account_env_id?: string;
    clear_compose?: boolean;
  }): Promise<HxSendMediaResult>;
  onProgress(cb: (p: { phase: string; percent: number }) => void): HxUnsubscribe;
}

// —— 全局（SendGuard / DLP / TG / Window）————————————————————

declare global {
  interface SendGuardStatus {
    enabled?: boolean;
    installed?: boolean;
    version?: string;
    mode?: string;
    placeholder?: string;
    auto_send_placeholder?: boolean;
    blocked_count?: number;
    placeholder_sent_count?: number;
    blocked_no_send_count?: number;
    input_sanitized_count?: number;
    send_gesture_count?: number;
    high_risk_attempt_count?: number;
    paste_warned_count?: number;
    post_send_leak_count?: number;
    last_blocked_at?: string | null;
    pending_alert_count?: number;
    buffered_event_count?: number;
    native_request_count?: number;
    native_request_pending?: boolean;
    policy_rule_count?: number;
    policy_locked?: boolean;
    policy_lock_reason?: string | null;
    policy_lock_rule_ids?: string[];
    policy_lock_level?: string | null;
    policy_alert_count?: number;
    policy_replace_count?: number;
    policy_lock_count?: number;
    outbound_translation_enabled?: boolean;
    outbound_translation_target_lang?: string;
    outbound_translation_source_lang?: string;
    outbound_translation_pending_count?: number;
    outbound_translation_requested_count?: number;
    outbound_translation_completed_count?: number;
    outbound_translation_failed_count?: number;
    backend_policy_count?: number;
    backend_policy_configured?: boolean;
    policy_keyword_rule_count?: number;
    backend_alert_status?: string;
    post_send_watcher_running?: boolean;
    local_queue_total?: number;
    drained_now?: number;
  }

  interface RecentDlpStatus {
    enabled?: boolean;
    installed?: boolean;
    locked?: boolean;
    auto_lock?: boolean;
    lock_risk_types?: string[];
    lock_reason?: string | null;
    recent_window_size?: number;
    lock_count?: number;
    alert_count?: number;
    dedup_skipped_count?: number;
    blocked_input_count?: number;
    blocked_paste_count?: number;
    blocked_copy_count?: number;
    blocked_click_count?: number;
    pending_alert_count?: number;
    backend_alert_status?: string;
    observer_running?: boolean;
    lock_guards_installed?: boolean;
    local_queue_total?: number;
  }

  interface HxTgBridge {
    openEnvironment(env: HxWaEnvironment): Promise<{
      opened: boolean;
      reused?: boolean;
      error?: string;
      platform?: string;
    }>;
    /** 回到 TG 会话时调用：不存在则重建，存在则强制露出（防白屏） */
    ensure?(env: HxWaEnvironment): Promise<{ ok?: boolean; error?: string }>;
    closeEnvironment(input?: { account_env_id?: string }): Promise<{ ok?: boolean }>;
    setBounds(r: HxBounds): void;
    setVisible(v: boolean): void;
    /** 开发态打开当前 Telegram WebContents DevTools（detach） */
    openDevTools?(): void;
    reload(): Promise<{ ok?: boolean; error?: string; needs_reopen?: boolean } | void> | void;
    getStatus(): Promise<{
      state: string;
      urlHost: string;
      title: string;
      session_ready?: boolean;
      errorCode?: number;
      errorDesc?: string;
      proxyConfigured?: boolean;
      platform?: string;
    }>;
    getActiveConversation(): Promise<{
      ok: boolean;
      conversation_id?: string;
      peer_name?: string | null;
      chat_type?: "direct" | "group";
      reason?: string;
    }>;
    enabled(): Promise<{ enabled?: boolean }>;
    syncPartitionSnapshot?(env: HxWaEnvironment): Promise<{ ok: boolean; error?: string }>;
    listCachedEnvironments?(): Promise<{
      ok?: boolean;
      environments?: Array<{ account_env_id: string; partition: string; environment_hash: string }>;
    }>;
    exportPartitionSnapshot?(env: HxWaEnvironment): Promise<
      | { ok: true; path?: string; canceled?: boolean }
      | { ok: false; error: string }
    >;
    pickEnvBundle?(): Promise<HxPickEnvBundleResult>;
    downloadEnvBundle?(input: {
      remote_partition_random_key: string;
      access_token?: string;
      api_base_url?: string;
    }): Promise<HxPickEnvBundleResult>;
    importPartitionSnapshot?(env: HxWaEnvironment): Promise<
      | {
          ok: true;
          canceled?: boolean;
          skipped?: boolean;
          idb_bytes?: number;
          format?: HxEnvBundleFormat;
          path?: string;
          partition?: string;
          fingerprint?: Record<string, unknown>;
          proxy?: Record<string, unknown>;
        }
      | { ok: false; error: string }
    >;
    onPartitionSnapshotStatus?(cb: (s: { state: string; reason?: string }) => void): HxUnsubscribe;
    onStatus(
      cb: (s: {
        state: string;
        urlHost: string;
        title: string;
        errorCode?: number;
        errorDesc?: string;
        platform?: string;
      }) => void
    ): HxUnsubscribe;
    translation: {
      collectVisible(input: HxTranslationCollectInput): Promise<{
        targets?: Array<{
          trace_id: string;
          message_id: string;
          redacted_text: string;
          direction?: string;
          conversation_fingerprint_hash: string;
          message_fingerprint_hash: string;
          redacted_char_count: number;
          unsafe?: boolean;
          locked?: boolean;
        }>;
        requested?: number;
        skipped?: number;
      }>;
      applyResults(results: unknown[]): Promise<HxJsonOrError>;
      restore(): Promise<HxJsonOrError>;
      status(): Promise<HxJsonOrError>;
      configureOutbound?(input: Partial<HxOutboundConfigInput> & { enabled?: boolean }): Promise<HxJsonOrError>;
      configureBlockedTerms?(input: HxBlockedTermsInput): Promise<HxJsonOrError>;
      drainMediaRequests?(): Promise<HxJsonOrError>;
      drainMediaCancels?(): Promise<HxJsonOrError>;
      setMediaBusy?(input: HxMediaBusyInput): Promise<HxJsonOrError>;
      applyMediaResults?(results: unknown[]): Promise<HxJsonOrError>;
      resetStuckMedia?(): Promise<HxJsonOrError>;
      ensureMediaButtons?(): Promise<HxJsonOrError>;
      showToast?(input: { message: string; ms?: number; tone?: HxToastTone }): Promise<HxJsonOrError>;
      clearToast?(): Promise<HxJsonOrError>;
    };
    sendGuard?: {
      enable(input?: { target_lang?: string; source_lang?: string }): Promise<Record<string, unknown>>;
      disable(): Promise<Record<string, unknown>>;
      status(): Promise<Record<string, unknown>>;
      refreshPolicies?(): Promise<Record<string, unknown>>;
    };
    recentDlp?: {
      enable(): Promise<Record<string, unknown>>;
      disable(): Promise<Record<string, unknown>>;
      status(): Promise<Record<string, unknown>>;
      diag?(): Promise<Record<string, unknown>>;
      scan?(): Promise<Record<string, unknown>>;
      unlock(role: string): Promise<Record<string, unknown>>;
    };
    redaction?: {
      enable(): Promise<Record<string, unknown>>;
      disable(): Promise<Record<string, unknown>>;
    };
    archiveTrace?: {
      start(input: HxArchiveTraceInput): Promise<Record<string, unknown> | HxOkOrError>;
      stop(): Promise<Record<string, unknown> | HxOkOrError>;
      status(): Promise<Record<string, unknown> | HxOkOrError>;
    };
    presence?: {
      start(input: {
        account_env_id: string;
        access_token: string;
        api_base_url?: string;
      }): Promise<{ ok?: boolean; error?: string }>;
    };
    onOutboundTranslatePreview?(cb: (p: { text: string; error?: string }) => void): HxUnsubscribe;
    onOutboundTranslatePreviewDismiss?(cb: () => void): HxUnsubscribe;
    onOutboundComposeChanged?(cb: (p: { text: string }) => void): HxUnsubscribe;
    setOutboundConfirmDismissCatcher?(input: {
      enabled: boolean;
      bottom_reserve_px?: number;
    }): Promise<Record<string, unknown>>;
    setOutboundConfirmSession?(input: { enabled: boolean }): Promise<Record<string, unknown>>;
    measureComposeAnchor?(): Promise<{
      ok?: boolean;
      error?: string;
      width?: number;
      height?: number;
      window_x?: number;
      window_y?: number;
      window_bottom?: number;
      platform?: string;
    }>;
    sendTranslatedText?(input: {
      text: string;
      original_text?: string;
    }): Promise<Record<string, unknown>>;
  }

  interface Window {
    hx?: {
      appName: string;
      stage: string;
      platform: string;
      wa: HxWaBridge;
      tg?: HxTgBridge;
      materials?: HxMaterialsBridge;
      tts?: HxTtsBridge;
      updates?: HxUpdatesBridge;
      auth?: {
        syncAccessToken(access_token: string, reason?: string): Promise<HxOkOrError>;
        syncOperatorCtx(input: {
          user_id?: string;
          role?: string;
          tenant_id?: string;
          delete_unrestricted?: boolean;
          username?: string;
          nickname?: string;
        }): Promise<HxOkOrError & { delete_unrestricted?: boolean; user_id?: string }>;
        writeMonitorSession(input: {
          state: "logged_in" | "logged_out";
          reason: string;
          user?: {
            user_id: string;
            username: string;
            nickname?: string;
            role: string;
            tenant_id: string;
          };
        }): Promise<HxOkOrError>;
        onTokenStale(cb: () => void): HxUnsubscribe;
      };
      crash?: {
        record(input: {
          type: "renderer_exception" | "renderer_rejection";
          error_name?: string;
          stack?: string;
        }): Promise<HxOkOrError>;
      };
      qaCrash?: {
        isEnabled(): Promise<{ enabled?: boolean }>;
        trigger(
          type:
            | "main_exception"
            | "main_rejection"
            | "renderer_crashed"
            | "child_process_gone"
            | "previous_run_crashed"
        ): Promise<HxOkOrError>;
      };
      takeover?: {
        getState(): Promise<{ ok?: boolean; data?: unknown }>;
        refresh(): Promise<{ ok?: boolean; data?: unknown }>;
        onState(cb: (p: unknown) => void): HxUnsubscribe;
      };
      presence?: {
        onSynced(
          cb: (p: { envs?: Array<{ env_id: string; synced_at: string }> }) => void
        ): HxUnsubscribe;
      };
      ui?: {
        setTheme(theme: "light" | "dark"): Promise<{ ok?: boolean; theme?: string; error?: string }>;
        setLocale(locale: "zh" | "en"): Promise<{ ok?: boolean; locale?: "zh" | "en"; error?: string }>;
        getLocale(): Promise<{ locale: "zh" | "en" }>;
        openThemePopup(input: {
          x: number;
          y: number;
          theme: "light" | "dark";
          width?: number;
          height?: number;
        }): Promise<{ ok?: boolean; error?: string }>;
        closeThemePopup(): Promise<{ ok?: boolean }>;
        raiseThemePopup(): Promise<{ ok?: boolean }>;
        onThemePicked(cb: (theme: "light" | "dark") => void): () => void;
        onThemePopupClosed(cb: () => void): () => void;
        openOutboundConfirm?(input: {
          bounds: { x: number; y: number; width: number; height: number };
          snap: unknown;
          platform?: "whatsapp" | "telegram";
        }): Promise<{
          ok?: boolean;
          error?: string;
          reused?: boolean;
          bounds?: { x: number; y: number; width: number; height: number };
        }>;
        updateOutboundConfirm?(input: {
          bounds?: { x: number; y: number; width: number; height: number };
          snap: unknown;
          platform?: "whatsapp" | "telegram";
        }): Promise<{
          ok?: boolean;
          error?: string;
          reused?: boolean;
          bounds?: { x: number; y: number; width: number; height: number };
        }>;
        closeOutboundConfirm?(): Promise<{ ok?: boolean }>;
        onOutboundConfirmAction?(cb: (p: { type: string; text?: string }) => void): () => void;
      };
      dlp?: {
        sessionLockStatus(): Promise<{
          locked?: boolean;
          wa_recent_dlp_locked?: boolean;
          wa_policy_locked?: boolean;
          tg_recent_dlp_locked?: boolean;
          backend_locked?: boolean;
        }>;
        applyRemoteUnlock(): Promise<{ ok?: boolean; applied?: boolean; reason?: string; count?: number; locked?: boolean; backend_locked?: boolean }>;
        onSessionLockChanged(
          cb: (st: {
            locked?: boolean;
            wa_recent_dlp_locked?: boolean;
            wa_policy_locked?: boolean;
            tg_recent_dlp_locked?: boolean;
            backend_locked?: boolean;
          }) => void
        ): () => void;
        onForceLogout(cb: (p: { reason?: string }) => void): () => void;
      };
      network?: {
        getLinkStatus(): Promise<{ online: boolean; locked: boolean }>;
        onLinkChanged(cb: (st: { online: boolean; locked: boolean }) => void): () => void;
      };
    };
  }
}
