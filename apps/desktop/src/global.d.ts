export {};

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

interface HxWaBridge {
  openEnvironment(env: {
    tenant_id: string;
    user_id: string;
    role?: string;
    account_env_id?: string;
    access_token?: string;
    api_base_url?: string;
    /** 会话环境复制码：主进程将基于此码计算 partition，使复制环境共享本机登录态。 */
    protocol_account_id?: string;
    /** 显式绑定本机 partition（环境包恢复用，优先于 protocol）。 */
    partition_persist_key?: string;
    fingerprint?: object;
    proxy?: object;
  }): Promise<{
    opened: boolean;
    reused?: boolean;
    environment_hash?: string;
    error?: string;
    fingerprint_runtime?: FingerprintRuntimeStatus | null;
  }>;
  syncLoginState(env: {
    tenant_id: string;
    user_id: string;
    account_env_id?: string;
    access_token?: string;
    api_base_url?: string;
    protocol_account_id?: string;
  }): Promise<{ ok: boolean; error?: string }>;
  syncPartitionSnapshot(env: {
    tenant_id: string; user_id: string; account_env_id?: string; access_token?: string; api_base_url?: string; protocol_account_id?: string;
  }): Promise<{ ok: boolean; error?: string }>;
  /** 手动导出环境包：meta + fingerprint + partition（对齐 example）。 */
  exportPartitionSnapshot(env: {
    tenant_id: string;
    user_id: string;
    account_env_id?: string;
    protocol_account_id?: string;
    fingerprint?: object;
    proxy?: object;
    session_name?: string;
  }): Promise<
    | { ok: true; canceled?: false; path: string; bytes: number }
    | { ok: true; canceled: true }
    | { ok: false; error: string }
  >;
  /** 选择环境包并读取指纹/代理（不写入 partition；新增会话「从环境包恢复」）。 */
  pickEnvBundle(): Promise<
    | {
        ok: true;
        canceled?: false;
        path: string;
        format: "partition-only" | "env-bundle";
        has_fingerprint: boolean;
        fingerprint?: Record<string, unknown> | null;
        proxy?: Record<string, unknown> | null;
      }
    | { ok: true; canceled: true }
    | { ok: false; error: string }
  >;
  /** 从本地环境包 / partition 快照导入到当前会话（对齐 example 导入）。 */
  importPartitionSnapshot(env: {
    tenant_id: string;
    user_id: string;
    account_env_id?: string;
    protocol_account_id?: string;
    partition_persist_key?: string;
    /** 已选文件路径时跳过二次选文件对话框 */
    source_path?: string;
  }): Promise<
    | {
        ok: true;
        canceled?: false;
        format: "partition-only" | "env-bundle";
        path: string;
        partition?: string;
        idb_bytes?: number;
        has_fingerprint: boolean;
        fingerprint?: Record<string, unknown> | null;
        proxy?: Record<string, unknown> | null;
      }
    | { ok: true; canceled: true }
    | { ok: false; error: string }
  >;
  onPartitionSnapshotStatus(cb: (value: { state: string }) => void): () => void;
  rebuildEnvironment(env: {
    tenant_id: string;
    user_id: string;
    role?: string;
    account_env_id?: string;
    fingerprint?: object;
    proxy?: object;
  }): Promise<{
    rebuilt: boolean;
    environment_hash?: string;
    error?: string;
    fingerprint_runtime?: FingerprintRuntimeStatus | null;
  }>;
  testProxy(proxy: {
    enabled: boolean;
    type?: string;
    host?: string;
    port?: string;
    username?: string;
    password?: string;
  }): Promise<{ ok: boolean; ms?: number; error?: string; status?: number }>;
  probeFingerprint(): Promise<{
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
    error?: string;
  }>;
  closeEnvironment(reason?: string): Promise<{ closed: boolean }>;
  setBounds(r: { x: number; y: number; width: number; height: number }): void;
  setVisible(v: boolean): void;
  /** 聊天区全屏：主进程在 WA 焦点下拦截 Esc 并通知退出 */
  setChromeExpanded?(expanded: boolean): void;
  onExitExpand?(cb: () => void): () => void;
  reload(): void;
  openDevTools(): void;
  clearSession(): Promise<{ cleared: boolean; need_reopen?: boolean; error?: string }>;
  deletePartitionStorage(env: {
    tenant_id: string;
    user_id: string;
    account_env_id?: string;
    protocol_account_id?: string;
  }): Promise<{ deleted: boolean; error?: string }>;
  restartAfterPartitionCleanup(): Promise<{ restarting: boolean }>;
  getStatus(): Promise<{
    state: string;
    urlHost: string;
    title: string;
    errorCode?: number;
    errorDesc?: string;
    proxyConfigured?: boolean;
    fingerprint_runtime?: FingerprintRuntimeStatus | null;
  }>;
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
    status(): Promise<{ replacement_enabled?: boolean; processed_count?: number; restored_count?: number; rejected_count?: number; last_scan_at?: string | null; last_restore_at?: string | null; overlay_detected?: boolean; external_translation_block_detected?: boolean; send_guard_status?: string }>;
  };
  translation: {
    collectVisible(input: { target_lang?: string; source_lang?: string; limit?: number }): Promise<{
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
    applyResults(results: Array<{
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
    }>): Promise<Record<string, unknown> | { error: string }>;
    restore(): Promise<Record<string, unknown> | { error: string }>;
    status(): Promise<Record<string, unknown> | { error: string }>;
    drainMediaRequests(): Promise<{
      requests?: Array<{
        message_id: string;
        kind: "image" | "audio";
        mime_type: string;
        content_base64: string;
        media_fingerprint_hash: string;
        message_fingerprint_hash: string;
        byte_length: number;
      }>;
      errors?: Array<{ message_id: string; kind: string; error: string }>;
      cancels?: Array<{ message_id: string; kind: "image" | "audio" }>;
      deferred_login?: boolean;
      error?: string;
    }>;
    drainMediaCancels(): Promise<{
      cancels?: Array<{ message_id: string; kind: "image" | "audio" }>;
    } | { error: string }>;
    setMediaBusy(input: { message_id: string; kind: "image" | "audio"; busy: boolean }): Promise<Record<string, unknown> | { error: string }>;
    applyMediaResults(results: Array<{
      message_id: string;
      kind: "image" | "audio";
      ok: boolean;
      recognized_text?: string;
      translated_text?: string;
      skipped_same_language?: boolean;
      error_safe_message?: string;
      error_code?: string;
      quiet?: boolean;
    }>): Promise<Record<string, unknown> | { error: string }>;
    resetStuckMedia(): Promise<{ reset?: number } | { error: string }>;
    showToast(input: { message: string; ms?: number; tone?: "info" | "danger" }): Promise<Record<string, unknown> | { error: string }>;
    configureOutbound(input: { enabled: boolean; target_lang?: string; source_lang?: string; access_token?: string | null }): Promise<Record<string, unknown> | { error: string }>;
    configureBlockedTerms(input: {
      terms: Array<{ term: string; match_type?: string; term_hash?: string }>;
    }): Promise<Record<string, unknown> | { error: string }>;
  };
  sendGuard: {
    enable(): Promise<SendGuardStatus | { error: string }>;
    disable(): Promise<SendGuardStatus | { error: string }>;
    status(): Promise<SendGuardStatus | { error: string }>;
    diag(): Promise<Record<string, unknown> | { error: string }>;
    refreshPolicies(): Promise<Record<string, unknown> | { error: string }>;
  };
  recentDlp: {
    enable(): Promise<RecentDlpStatus | { error: string }>;
    disable(): Promise<RecentDlpStatus | { error: string }>;
    status(): Promise<RecentDlpStatus | { error: string }>;
    diag(): Promise<Record<string, unknown> | { error: string }>;
    scan(): Promise<Record<string, unknown> | { error: string }>;
    unlock(role: string): Promise<Record<string, unknown> | { error: string }>;
  };
  archiveTrace: {
    start(input: { tenant_id: string; user_id: string; role?: string; account_env_id: string; access_token: string; api_base_url?: string }): Promise<Record<string, unknown> | { ok?: boolean; error?: string }>;
    stop(): Promise<Record<string, unknown> | { ok?: boolean; error?: string }>;
    status(): Promise<Record<string, unknown> | { ok?: boolean; error?: string }>;
  };
  onStatus(cb: (p: { state: string; urlHost: string; title: string }) => void): () => void;
  readComposeText(): Promise<{ ok?: boolean; text?: string; has_compose?: boolean; error?: string; reason?: string }>;
  clearComposeText(): Promise<{ ok?: boolean; cleared?: boolean; error?: string; reason?: string }>;
  sendTranslatedText(input: { text: string; original_text?: string }): Promise<{ ok?: boolean; error?: string; reason?: string; replaced?: boolean; send_clicked?: boolean }>;
  onOutboundTranslatePreview(cb: (p: { text: string; error?: string }) => void): () => void;
}

interface HxMaterialsBridge {
  list(): Promise<{ folder?: string; items?: Array<{ id: string; name: string; mimeType: string; sizeBytes: number; thumbnailDataUrl: string }>; error?: string }>;
  getFolder(): Promise<{ folder?: string; error?: string }>;
  pickFolder(): Promise<{ folder?: string; items?: Array<{ id: string; name: string; mimeType: string; sizeBytes: number; thumbnailDataUrl: string }>; cancelled?: boolean; error?: string }>;
  sendToWhatsApp(input: { id: string; account_env_id?: string }): Promise<{ ok?: boolean; sent?: boolean; attached?: boolean; reason?: string; error?: string }>;
  sendRemoteToWhatsApp(input: {
    media_id: string;
    type: string;
    name: string;
    mime_type: string;
    file_url?: string;
    access_token?: string;
    api_base_url?: string;
    account_env_id?: string;
  }): Promise<{ ok?: boolean; sent?: boolean; attached?: boolean; reason?: string; error?: string; status?: number }>;
  sendRemoteToTelegram?(input: {
    media_id: string;
    type: string;
    name: string;
    mime_type: string;
    file_url?: string;
    access_token?: string;
    api_base_url?: string;
    account_env_id?: string;
  }): Promise<{ ok?: boolean; sent?: boolean; attached?: boolean; reason?: string; error?: string; status?: number }>;
}

interface HxUpdatesBridge {
  getAppMeta(): Promise<{ version: string; release_platform: "mac_arm64" | "mac_x64" | "win_x64" | null }>;
  openDownload(url: string): Promise<{ ok?: boolean; error?: string; will_quit?: boolean }>;
}

interface HxTtsBridge {
  sendAudioToWhatsApp(input: {
    audio_url: string;
    account_env_id?: string;
    clear_compose?: boolean;
  }): Promise<{ ok?: boolean; sent?: boolean; attached?: boolean; reason?: string; error?: string; send_mode?: string }>;
  sendAudioToTelegram?(input: {
    audio_url: string;
    account_env_id?: string;
    clear_compose?: boolean;
  }): Promise<{ ok?: boolean; sent?: boolean; attached?: boolean; reason?: string; error?: string; send_mode?: string }>;
  onProgress(cb: (p: { phase: string; percent: number }) => void): () => void;
}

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
    openEnvironment(env: {
      tenant_id: string;
      user_id: string;
      role?: string;
      account_env_id?: string;
      access_token?: string;
      api_base_url?: string;
      fingerprint?: object;
      proxy?: object;
    }): Promise<{ opened: boolean; error?: string; platform?: string }>;
    closeEnvironment(input?: { account_env_id?: string }): Promise<{ ok?: boolean }>;
    setBounds(r: { x: number; y: number; width: number; height: number }): void;
    setVisible(v: boolean): void;
    reload(): Promise<{ ok: boolean } | void> | void;
    getStatus(): Promise<{
      state: string;
      urlHost: string;
      title: string;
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
    onStatus(cb: (s: {
      state: string;
      urlHost: string;
      title: string;
      errorCode?: number;
      errorDesc?: string;
      platform?: string;
    }) => void): () => void;
    translation: {
      collectVisible(input: { target_lang?: string; source_lang?: string; limit?: number }): Promise<{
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
      applyResults(results: unknown[]): Promise<Record<string, unknown> | { error: string }>;
      restore(): Promise<Record<string, unknown> | { error: string }>;
      status(): Promise<Record<string, unknown> | { error: string }>;
      configureOutbound?(input: {
        enabled?: boolean;
        target_lang?: string;
        source_lang?: string;
        access_token?: string | null;
      }): Promise<Record<string, unknown> | { error: string }>;
      configureBlockedTerms?(input: {
        terms: Array<{ term: string; match_type?: string; term_hash?: string }>;
      }): Promise<Record<string, unknown> | { error: string }>;
      drainMediaRequests?(): Promise<Record<string, unknown> | { error: string }>;
      drainMediaCancels?(): Promise<Record<string, unknown> | { error: string }>;
      setMediaBusy?(input: { message_id: string; kind: "image" | "audio"; busy: boolean }): Promise<Record<string, unknown> | { error: string }>;
      applyMediaResults?(results: unknown[]): Promise<Record<string, unknown> | { error: string }>;
      resetStuckMedia?(): Promise<Record<string, unknown> | { error: string }>;
      ensureMediaButtons?(): Promise<Record<string, unknown> | { error: string }>;
      showToast?(input: { message: string; ms?: number; tone?: "info" | "danger" }): Promise<Record<string, unknown> | { error: string }>;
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
      start(input: {
        tenant_id: string;
        user_id: string;
        role?: string;
        account_env_id: string;
        access_token: string;
        api_base_url?: string;
      }): Promise<Record<string, unknown> | { ok?: boolean; error?: string }>;
      stop(): Promise<Record<string, unknown> | { ok?: boolean; error?: string }>;
      status(): Promise<Record<string, unknown> | { ok?: boolean; error?: string }>;
    };
    presence?: {
      start(input: {
        account_env_id: string;
        access_token: string;
        api_base_url?: string;
      }): Promise<{ ok?: boolean; error?: string }>;
    };
    onOutboundTranslatePreview?(cb: (p: { text: string; error?: string }) => void): () => void;
    sendTranslatedText?(input: { text: string; original_text?: string }): Promise<Record<string, unknown>>;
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
        syncAccessToken(access_token: string, reason?: string): Promise<{ ok?: boolean; error?: string }>;
        onTokenStale(cb: () => void): () => void;
      };
      crash?: {
        record(input: { type: "renderer_exception" | "renderer_rejection"; error_name?: string; stack?: string }): Promise<{ ok?: boolean; error?: string }>;
      };
      qaCrash?: {
        isEnabled(): Promise<{ enabled?: boolean }>;
        trigger(type: "main_exception" | "main_rejection" | "renderer_crashed" | "child_process_gone" | "previous_run_crashed"): Promise<{ ok?: boolean; error?: string }>;
      };
      takeover?: {
        getState(): Promise<{ ok?: boolean; data?: unknown }>;
        refresh(): Promise<{ ok?: boolean; data?: unknown }>;
        onState(cb: (p: unknown) => void): () => void;
      };
      presence?: {
        onSynced(cb: (p: { envs?: Array<{ env_id: string; synced_at: string }> }) => void): () => void;
      };
    };
  }
}
