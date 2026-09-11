/*
 * Backend API DTO 类型（与 apps/backend 路由响应对齐）。
 * 红线：这里只声明「安全字段」——绝不包含 password_hash / email_encrypted /
 * metadata_encrypted / 聊天原文 / 手机号·邮箱·银行卡·加密地址·助记词原文。
 */

export type Role = "Admin" | "Manager" | "Agent";
export type UserStatus = "active" | "disabled";

/** 后端统一信封：{ ok, data, ... } 或 { ok:false, error }。 */
export interface ApiEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: string;
  message?: string;
  reason_code?: string;
  reqId?: string;
  pagination?: Pagination;
  meta?: Record<string, unknown>;
}

export interface Pagination {
  page: number;
  page_size: number;
  returned: number;
  filtered_total: number;
}

export interface AuthUser {
  user_id: string;
  username: string;
  /** 展示昵称，最多 8 字符 */
  nickname: string;
  role: Role;
  tenant_id: string;
  status: UserStatus;
  permission_version: number;
  /** 是否开启翻译/译发确认；默认 true */
  translation_enabled: boolean;
  /** 是否放开删除限制；默认 false=限制开启 */
  delete_unrestricted: boolean;
  /** 译发允许的目标语；默认仅英语 */
  allowed_send_languages: string[];
}

/** /auth/login 返回的 user 形态（字段名与 /auth/me 略有差异：id vs user_id）。 */
export interface LoginUser {
  id: string;
  username: string;
  nickname: string;
  role: Role;
  tenant_id: string;
  status: UserStatus;
  permission_version: number;
  translation_enabled: boolean;
  delete_unrestricted: boolean;
  allowed_send_languages: string[];
}

export interface LoginResult {
  access: string;
  refresh: string;
  user: LoginUser;
  /** 本次登录踢掉的旧 refresh 会话数（单点登录）。 */
  sessions_revoked?: number;
}

export interface SafeUser {
  id: string;
  username: string;
  nickname: string;
  role: Role;
  status: UserStatus;
  tenant_id: string;
  permission_version: number;
  /** 是否开启翻译/译发确认；默认 true */
  translation_enabled: boolean;
  /** 是否放开删除限制；默认 false=限制开启 */
  delete_unrestricted: boolean;
  /** 译发允许的目标语；默认仅英语 */
  allowed_send_languages: string[];
  last_login_at: string | null;
  created_at: string;
}

/** 审计行：只含 metadata_summary（脱敏摘要），无 metadata_encrypted。 */
export interface AuditLogRow {
  id: string;
  created_at: string;
  user_id: string | null;
  role: string | null;
  action_type: string;
  resource_type: string | null;
  resource_id_hash: string | null;
  reason_code: string | null;
  platform: string | null;
  metadata_summary: Record<string, unknown>;
  ip_hash: string | null;
  user_agent_hash: string | null;
}

export type CapabilityMatrix = Record<string, Record<Role, boolean>>;

export interface MonitorDevice {
  id: string;
  machine_id: string;
  name: string;
  os: string | null;
  version: string | null;
  ip_address: string | null;
  status: "online" | "offline";
  last_seen_at: string;
  created_at: string;
  app_control_version: string | null;
  app_control_rule_count: number | null;
  app_control_applied_at: string | null;
  app_control_engine: "applocker" | "ntfs" | string | null;
  app_control_error: string | null;
  /** 是否存在进行中的 wipe_all（pending / running）。 */
  clear_in_progress?: boolean;
  clear_status?: "pending" | "running" | null;
  /** desktop 登录态：logged_in / logged_out */
  desktop_session_state?: "logged_in" | "logged_out" | string | null;
  last_desktop_user_id?: string | null;
  last_desktop_username?: string | null;
  last_desktop_nickname?: string | null;
  last_desktop_user_role?: string | null;
  desktop_user_updated_at?: string | null;
  desktop_logged_out_at?: string | null;
}
export interface MonitorSoftware {
  id: string;
  name: string;
  version: string | null;
  install_path: string | null;
  publisher: string | null;
  source: string | null;
  process_ids: number[];
  created_at?: string;
  updated_at: string;
}
export interface MonitorFile {
  id: string;
  path: string;
  name: string;
  kind: "file" | "dir" | string;
  size: number;
  modified_at: string | null;
  updated_at: string;
}
export interface MonitorCommand {
  id: string;
  device_id: string;
  type: "delete_paths" | "wipe_all" | "scan_software" | "scan_files" | "unsupported";
  paths: string[];
  status: "pending" | "running" | "success" | "failed";
  output: string | null;
  exit_code: number | null;
  created_at: string;
  updated_at: string;
}
export type MonitorActivityEventType =
  "app_focus" | "process_start" | "process_stop" | "user_idle" | "user_active";
export interface MonitorActivityEvent {
  id: string;
  event_id: string | null;
  device_id: string;
  event_type: MonitorActivityEventType;
  event_ts: string;
  app_name: string | null;
  window_title: string | null;
  process_id: number | null;
  detail: Record<string, unknown> | null;
  received_at: string;
}
export interface MonitorAppUsage {
  app_name: string;
  total_seconds: number;
  focus_count: number;
}
export type MonitorAppControlRuleType = "exe" | "msi" | "script";
export interface MonitorAppControlRule {
  id: string;
  action: "block" | "allow";
  rule_type: MonitorAppControlRuleType;
  publisher?: string;
  product_name?: string;
  file_name?: string;
  path?: string;
}
export interface MonitorAppControlPolicy {
  id: string;
  name: string;
  description: string | null;
  version: string;
  enabled: boolean;
  rules: MonitorAppControlRule[];
  created_at: string;
  updated_at: string;
}
export interface ClientCrashReport {
  id: string;
  occurred_at: string;
  received_at: string;
  user_id: string;
  type: string;
  process: string;
  error_name: string | null;
  reason: string | null;
  /** Sanitized stack frames (file:line); no Error.message. */
  stack: string | null;
  exit_code: number | null;
  app_version: string;
  platform: string;
  electron_version: string;
}
export interface ProtocolAccount {
  id: string;
  name: string;
  protocol_code: string | null;
  phone_masked: string;
  status: string;
  last_error_code: string | null;
  last_connected_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface DlpPolicy {
  id: string;
  name: string;
  description: string | null;
  level: string;
  rule_type: string;
  enabled: boolean;
  priority: number;
  conditions: Record<string, unknown>;
  actions: string[];
  placeholder: string | null;
  applies_to_roles: string[];
  applies_to_platforms: string[];
  scan_direction: string;
  recent_window_size: number;
  created_at: string;
  updated_at: string;
}

export interface DlpAlert {
  id: string;
  severity: string;
  status: string;
  source: string;
  user_id?: string | null;
  username?: string | null;
  role: string | null;
  platform: string | null;
  conversation_hash: string | null;
  rule_ids: string[];
  action_taken: string | null;
  metadata: Record<string, unknown>;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  created_at: string;
  telegram_notify_status?: string | null;
  telegram_notify_at?: string | null;
}

export interface DlpSessionLock {
  id: string;
  user_id: string;
  username: string | null;
  role: string | null;
  platform: string | null;
  account_env_id: string | null;
  conversation_hash: string | null;
  lock_source: string;
  status: string;
  rule_ids: string[];
  lock_reason: string | null;
  /** 锁定时挂在会话锁上的待豁免出站 message id（列表接口返回，页面可不展示）。 */
  pending_exclusion_message_ids?: string[];
  pending_exclusion_count?: number;
  metadata: Record<string, unknown>;
  alert_id: string | null;
  locked_at: string;
  unlocked_at: string | null;
  unlocked_by: string | null;
  unlock_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface Paginated<T> {
  data: T[];
  pagination: {
    page: number;
    page_size: number;
    returned: number;
    filtered_total: number;
  };
}

export interface DlpStats {
  today_level1_locks: number;
  today_level2_replaces: number;
  today_level3_alerts: number;
  yesterday_level1_locks: number;
  yesterday_level2_replaces: number;
  yesterday_level3_alerts: number;
  total_level1_locks: number;
  total_level2_replaces: number;
  total_level3_alerts: number;
  pending_alerts: number;
  by_policy: { policy_id: string; count: number }[];
  no_chat_text_logged: boolean;
}

export interface DlpNotifySettings {
  enabled: boolean;
  endpoint_url: string;
  request_body: Record<string, unknown>;
  bot_token_configured: boolean;
  template_variables: string[];
  safety: { no_token_plaintext_returned: boolean; encrypted_at_rest: boolean };
}

export interface DlpNotifySettingsPatch {
  enabled?: boolean;
  endpoint_url?: string;
  bot_token?: string;
  clear_bot_token?: boolean;
  request_body?: Record<string, unknown>;
}

export interface DlpModelReviewSettings {
  enabled: boolean;
  endpoint_url: string;
  default_region: string;
  api_key_configured: boolean;
  safety: { no_token_plaintext_returned: boolean; encrypted_at_rest: boolean };
}

export interface DlpModelReviewSettingsPatch {
  enabled?: boolean;
  endpoint_url?: string;
  api_key?: string;
  clear_api_key?: boolean;
  default_region?: string;
}

export type AiProvider = "openai" | "claude_code" | "anthropic" | "custom";
export type MultiAgentStrategy = "sequential" | "parallel" | "supervisor";

export interface AiProviderSummary {
  configured: boolean;
  model: string;
  base_url?: string | null;
  command?: string | null;
}

export interface TranslationAiConfig {
  enabled: boolean;
  provider: AiProvider;
  model: string;
  model_version: string;
}

export interface MultiAgentConfig {
  enabled: boolean;
  strategy: MultiAgentStrategy;
  agents: Array<{
    id: string;
    name: string;
    provider: AiProvider;
    model: string;
    role: string;
    enabled: boolean;
  }>;
}

export interface IntegrationSettings {
  translation: {
    provider: "google";
    google: {
      configured: boolean;
      effective_configured: boolean;
      env_fallback_configured: boolean;
      updated_at: string | null;
    };
    ai_translator: TranslationAiConfig;
  };
  ai: {
    active_provider: AiProvider;
    providers: Record<AiProvider, AiProviderSummary>;
    multi_agent: MultiAgentConfig;
  };
  safety: {
    no_key_plaintext_returned: true;
    encrypted_at_rest: true;
  };
}

export type TranslationProvider = "mock" | "google";

export interface TranslationAdminSettings {
  provider: TranslationProvider;
  enabled: boolean;
  default_source_lang: string;
  default_target_lang: string;
  fallback_provider: "mock" | "none";
  fallback_enabled: boolean;
  timeout_ms: number;
  retry_limit: number;
  rate_limit_per_minute?: number;
  daily_quota_chars?: number;
  monthly_quota_chars?: number;
  alert_threshold_percent?: number;
  quota: {
    daily_used_chars?: number;
    monthly_used_chars?: number;
    daily_quota_exceeded: boolean;
    monthly_quota_exceeded: boolean;
    rate_limit_exceeded: boolean;
    quota_exceeded: boolean;
  };
  role_scope: "tenant" | "self_policy_limited";
  can_update: boolean;
  updated_at: string | null;
  media?: {
    image_ocr: {
      enabled: boolean;
      provider: "none" | "google_vision" | "openai_vision";
    };
    speech_to_text: {
      enabled: boolean;
      provider: "none" | "google_speech" | "openai_audio";
    };
    no_media_payload_uploaded: true;
    no_screenshot_uploaded: true;
  };
  safety: {
    no_key_plaintext_returned: true;
    provider_key_encrypted_or_env_only: true;
    no_chat_text_logged: true;
    no_sensitive_value_logged: true;
  };
}

export interface TranslationSettingsPatch {
  provider?: TranslationProvider;
  enabled?: boolean;
  default_source_lang?: string;
  default_target_lang?: string;
  fallback_provider?: "mock" | "none";
  fallback_enabled?: boolean;
  timeout_ms?: number;
  retry_limit?: number;
  rate_limit_per_minute?: number;
  daily_quota_chars?: number;
  monthly_quota_chars?: number;
  alert_threshold_percent?: number;
  media_ocr_enabled?: boolean;
  media_ocr_provider?: "none" | "google_vision" | "openai_vision";
  media_speech_enabled?: boolean;
  media_speech_provider?: "none" | "google_speech" | "openai_audio";
}

export interface TranslationUsageRow {
  id: string;
  created_at: string;
  user_id: string | null;
  role: string | null;
  platform: string | null;
  account_env_id: string | null;
  provider: string;
  direction: string;
  source_lang: string | null;
  target_lang: string;
  char_count: number;
  request_count: number;
  cache_hit: boolean;
  safe_payload_confirmed: boolean;
  status: string;
  trace_id_hash: string | null;
  message_fingerprint_hash: string | null;
  conversation_fingerprint_hash: string | null;
}

export interface TranslationStats {
  total_chars: number;
  request_count: number;
  success_count: number;
  failed_count: number;
  cache_hit_count: number;
  scope: "tenant" | "self";
  no_chat_text_logged: true;
  no_sensitive_value_logged: true;
}

export interface TranslationQuotaAlert {
  id: string;
  provider: string;
  quota_type: "daily" | "monthly";
  threshold_percent: number;
  used_chars: number;
  quota_chars: number;
  status: "open" | "acked";
  created_at: string;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
}

// MVP5.6 翻译质量 / 术语表 / 保护词 / 黑名单词

export interface GlossaryTermRow {
  id: string;
  source_lang: string;
  target_lang: string;
  category: string;
  priority: number;
  enabled: boolean;
  source_term_hash: string;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProtectedTermRow {
  id: string;
  term: string;
  match_type: "exact" | "contains" | "regex";
  category: string;
  enabled: boolean;
  term_hash: string;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface BlockedTermRow {
  id: string;
  term: string;
  match_type: "exact" | "contains" | "regex";
  severity: "low" | "medium" | "high";
  enabled: boolean;
  term_hash: string;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface TranslationQualityStats {
  total_events: number;
  low_quality_count: number;
  avg_score: number;
  blocked_term_hits: number;
  protected_term_missing_count: number;
  provider_breakdown: Record<string, { count: number; avg_score: number }>;
  today_counts: { total: number; low_quality: number; blocked_term_hits: number };
  no_chat_text_logged: true;
  no_translation_text_stored: true;
}

// ─── #5 客服顺序分配 / 客户来源 ───────────────────────────────────────────────
export type SourcePlatform = "whatsapp" | "telegram" | "instagram" | "other";

export interface AssignmentConfig {
  mode: "round_robin";
  scope: "env" | "team";
  skip_offline: boolean;
  per_platform: boolean;
}

export interface CustomerRow {
  id: string;
  platform: SourcePlatform;
  source: string;
  ref_masked: string;
  display_name_masked: string | null;
  assigned_user_id: string | null;
  assigned_at: string | null;
  first_seen_at: string;
  status: "active" | "closed";
}

// ─── #8 版本发布 ──────────────────────────────────────────────────────────────
import type { ReleasePlatform } from "./releasePlatforms.js";

export type { ReleasePlatform };

export interface ReleaseArtifact {
  id: string;
  platform: ReleasePlatform;
  filename: string;
  bucket_key: string;
  download_url: string;
  sha256: string;
  file_size: number;
  mime_type: string;
  uploaded_by: string;
  created_at: string;
  /** 是否已被任一版本记录关联（关联中不可删除） */
  in_use?: boolean;
}

export interface AppRelease {
  id: string;
  platform: ReleasePlatform;
  version: string;
  channel: string;
  download_url: string;
  file_size: number | null;
  sha256: string;
  mandatory: boolean;
  min_supported_version: string | null;
  release_notes: string | null;
  status: "draft" | "published" | "rolled_back";
  published_by: string | null;
  published_at: string;
  artifact_id?: string | null;
}

// ─── #2 聊天归档 ──────────────────────────────────────────────────────────────
export type ChatType = "group" | "direct";
export type MsgDir = "in" | "out";
export type MsgType =
  "text" | "image" | "video" | "file" | "voice" | "emoji" | "sticker" | "system";

export interface ArchiveExportOperator {
  operator_user_id: string;
  operator_name: string | null;
  /** 外联归档：whatsapp | telegram；IM 浏览为 im 或 null */
  platform?: string | null;
  message_count: number;
  conversation_count: number;
  last_captured_at: string | null;
}

/** 聊天归档浏览：客服/账号卡片（与导出运营商字段兼容） */
export type ArchiveBrowseOperator = ArchiveExportOperator;

export interface ArchiveExportConversation {
  conversation_ref: string;
  chat_type: ChatType;
  title: string;
  operator_user_id?: string;
  operator_name?: string | null;
  platform?: string | null;
  self_name: string | null;
  peer_name: string | null;
  self_account: string | null;
  peer_account: string | null;
  group_name: string | null;
  message_count: number;
  last_at: string | null;
}

export interface ArchiveBrowseConversation extends ArchiveExportConversation {
  subtitle?: string | null;
  /** 合并后的全部 conversation_ref（历史 id 漂移时用于一次拉齐消息） */
  conversation_refs?: string[];
}

export interface ArchiveBrowseMessage {
  id: string;
  operator_user_id: string | null;
  operator_name?: string | null;
  env_id: string | null;
  platform?: string | null;
  chat_type: ChatType;
  direction: MsgDir;
  type: MsgType;
  self_account: string | null;
  self_name: string | null;
  peer_account: string | null;
  peer_name: string | null;
  group_name: string | null;
  sender_name: string | null;
  body: string | null;
  pre_send_body?: string | null;
  edited: boolean;
  edit_count: number;
  deleted: boolean;
  sent_at: string | null;
  captured_at: string;
}

export interface ArchiveBrowseMessagesResult {
  messages: ArchiveBrowseMessage[];
  has_more: boolean;
  next_before_sent_at: string | null;
  next_before_id: string | null;
}

export interface ArchiveExportRevision {
  revision: number;
  op: string;
  operator_user_id: string | null;
  content: string | null;
  occurred_at: string;
}

export interface ArchiveExportMessage {
  id: string;
  direction: MsgDir;
  type: MsgType;
  sender_name: string;
  body: string | null;
  deleted: boolean;
  edited: boolean;
  edit_count?: number;
  sent_at: string | null;
  captured_at: string;
  /** 编辑/删除时间线；收起时只看 body（最终态） */
  revisions?: ArchiveExportRevision[];
}

export interface ArchiveExportPayload {
  title: string;
  chat_type: ChatType;
  operator_user_id: string;
  operator_name?: string | null;
  conversation_ref: string;
  self_name: string | null;
  peer_name: string | null;
  group_name: string | null;
  messages: ArchiveExportMessage[];
}

export interface ArchivedMessageRow {
  id: string;
  operator_user_id: string | null;
  /** 操作客服用户名（HX username） */
  operator_name?: string | null;
  env_id: string | null;
  chat_type: ChatType;
  direction: MsgDir;
  type: MsgType;
  self_account: string | null;
  self_name: string | null;
  peer_account: string | null;
  peer_name: string | null;
  // backward-compatible fields for older backend responses
  self_masked?: string | null;
  peer_masked?: string | null;
  group_name: string | null;
  body: string;
  pre_send_body?: string | null;
  preview?: string;
  edited: boolean;
  edit_count: number;
  deleted: boolean;
  sent_at: string | null;
  captured_at: string;
}

export interface RevisionRow {
  revision: number;
  op: "create" | "edit" | "delete";
  operator_user_id: string | null;
  content: string | null;
  occurred_at: string;
  captured_at: string;
}

// ─── #4 群聊创建/解散留痕 ──────────────────────────────────────────────────────
export type GroupArchiveStatus = "active" | "dissolved";

export interface ArchivedGroupRow {
  id: string;
  operator_user_id: string | null;
  /** 操作客服用户名（HX username） */
  operator_name?: string | null;
  /** 外联：whatsapp | telegram */
  platform?: string | null;
  env_id: string | null;
  title: string | null;
  group_id: string | null;
  group_masked?: string | null;
  creator: string | null;
  creator_name: string | null;
  creator_masked?: string | null;
  member_count: number | null;
  status: GroupArchiveStatus;
  created_at_src: string | null;
  updated_at_src: string | null;
  dissolved_at: string | null;
  captured_at: string;
}

export interface ArchivedGroupEventRow {
  event: string;
  operator_user_id: string | null;
  /** 操作客服用户名（HX username） */
  operator_name?: string | null;
  member_count: number | null;
  title: string | null;
  occurred_at: string;
  captured_at: string;
}

/** 群成员导出：仅可读字段，无 hash */
export interface ArchivedGroupMemberRow {
  display_name: string | null;
  account: string | null;
  phone: string | null;
  role: string | null;
  is_admin: boolean;
  joined_at: string | null;
  left_at: string | null;
  status: "active" | "left";
}

export interface ArchivedGroupMembersPayload {
  group_id: string;
  title: string | null;
  member_count: number;
  members: ArchivedGroupMemberRow[];
}

// ─── #3 管理员接管 ────────────────────────────────────────────────────────────
export interface DeviceRow {
  id: string;
  user_id: string;
  fingerprint: string;
  name: string | null;
  platform: string | null;
  status: "bound" | "revoked";
  bound_by_user_id: string | null;
  bound_at: string | null;
  last_seen_at: string | null;
}

export interface TakeoverSessionRow {
  id: string;
  target_user_id: string;
  target_username?: string | null;
  by_user_id: string;
  by_username?: string | null;
  env_id: string | null;
  wa_account_hash: string | null;
  wa_account?: string | null;
  conversation_ref: string | null;
  conversation_id?: string | null;
  chat_type: string | null;
  peer_name?: string | null;
  peer_account?: string | null;
  status: "active" | "released";
  reason_code: string | null;
  started_at: string;
  released_at: string | null;
}

export interface MyTakeoverState {
  taken_over: boolean;
  controlling?: boolean;
  by_user_id: string | null;
  by_username?: string | null;
  env_id: string | null;
  since: string | null;
  wa_account_hash?: string | null;
  conversation_ref?: string | null;
  chat_type?: string | null;
  sessions?: Array<{
    session_id: string;
    role?: "target" | "admin";
    by_user_id: string;
    by_username?: string | null;
    target_user_id?: string;
    target_username?: string | null;
    env_id: string | null;
    wa_account_hash: string | null;
    wa_account?: string | null;
    conversation_ref: string | null;
    conversation_id?: string | null;
    chat_type: string | null;
    peer_name?: string | null;
    peer_account?: string | null;
    since: string;
  }>;
  controlling_sessions?: Array<{
    session_id: string;
    role?: "target" | "admin";
    by_user_id: string;
    by_username?: string | null;
    target_user_id?: string;
    target_username?: string | null;
    env_id: string | null;
    wa_account_hash: string | null;
    wa_account?: string | null;
    conversation_ref: string | null;
    conversation_id?: string | null;
    chat_type: string | null;
    peer_name?: string | null;
    peer_account?: string | null;
    since: string;
  }>;
}

export interface TakeoverWorkspaceChat {
  conversation_ref: string;
  chat_type: string;
  peer_name: string | null;
  peer_account: string | null;
  source: "live" | "archive";
  last_seen_at: string;
  can_takeover: boolean;
  takeover_session_id: string | null;
  platform?: "whatsapp" | "telegram";
}

export interface TakeoverWorkspaceAccount {
  wa_account_hash: string;
  wa_account: string | null;
  env_id: string | null;
  platform?: "whatsapp" | "telegram";
  chats: TakeoverWorkspaceChat[];
}

export interface TakeoverWorkspaceAgent {
  user_id: string;
  username: string;
  role: string;
  is_self: boolean;
  online: boolean;
  last_seen_at: string | null;
  wa_accounts: TakeoverWorkspaceAccount[];
}

export interface TakeoverWorkspace {
  generated_at: string;
  live_ttl_ms: number;
  agents: TakeoverWorkspaceAgent[];
}

// ─── 素材管理 ─────────────────────────────────────────────────────────────────
export type MediaFileType = "image" | "video" | "text" | "file";
export type MediaAccessMode = "public" | "presigned";

export interface MediaFile {
  id: string;
  name: string;
  type: MediaFileType;
  mime_type: string;
  size: number;
  bucket_key: string;
  access_mode: MediaAccessMode;
  status: "active" | "deleted";
  uploaded_by: string;
  remark: string | null;
  created_at: string;
  updated_at: string;
}

export interface MediaFileUrl {
  url: string;
  access_mode: MediaAccessMode;
  expires_in: number | null;
}

export interface MediaSizeConfig {
  image: number;
  video: number;
  text: number;
  file: number;
}
