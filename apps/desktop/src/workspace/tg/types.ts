export type TgStatus = {
  state: string;
  urlHost: string;
  title: string;
  /** true=已登录（有聊天列表），false=未登录（二维码/登录页） */
  session_ready?: boolean;
  errorCode?: number;
  errorDesc?: string;
  proxyConfigured?: boolean;
  platform?: string;
};

export type ArchiveTraceStatus = {
  enabled?: boolean;
  installed?: boolean;
  last_error?: string | null;
  captured_message_count?: number;
  synced_message_count?: number;
  synced_operation_count?: number;
  failed_sync_count?: number;
  last_scan_peer?: string | null;
  last_scan_bubble_count?: number;
  last_scan_queued?: number;
  last_scan_at?: string | null;
};

export type ArchiveTraceHint = {
  message: string;
};

export type ArchiveTraceStartResult = {
  ok?: boolean;
  error?: string;
  status?: ArchiveTraceStatus;
};

export type GuardStatus = {
  enabled?: boolean;
  button_mounted?: boolean;
  outbound_translation_enabled?: boolean;
  blocked_count?: number;
  placeholder?: string;
  backend_policy_count?: number;
  backend_policy_configured?: boolean;
  policy_rule_count?: number;
  policy_keyword_rule_count?: number;
  local_queue_total?: number;
  pending_alert_count?: number;
};

export type DlpStatus = {
  enabled?: boolean;
  locked?: boolean;
  lock_count?: number;
  alert_count?: number;
  blocked_input_count?: number;
  local_queue_total?: number;
};

export type RedactionStatus = {
  ok?: boolean;
  enabled?: boolean;
  redacted_nodes?: number;
};
