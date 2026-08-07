export type FingerprintProbe = {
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

export type FingerprintRuntimeStatus = {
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

export type WaStatus = {
  state: string;
  urlHost: string;
  title: string;
  errorCode?: number;
  errorDesc?: string;
  proxyConfigured?: boolean;
  fingerprint_runtime?: FingerprintRuntimeStatus | null;
};

export type ArchiveTraceStatus = {
  enabled?: boolean;
  installed?: boolean;
  last_error?: string | null;
  captured_message_count?: number;
  synced_message_count?: number;
  synced_operation_count?: number;
  synced_group_count?: number;
  failed_sync_count?: number;
};

export type ArchiveTraceHint = {
  deferred?: boolean;
  reason?: string;
  message?: string;
};

export type ArchiveTraceStartResult = {
  ok?: boolean;
  deferred?: boolean;
  reason?: string;
  error?: string;
  missing?: string[];
  status?: ArchiveTraceStatus;
};
