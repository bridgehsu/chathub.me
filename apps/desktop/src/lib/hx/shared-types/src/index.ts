/** 共享类型（T1：仅 UI 与 mock 所需的最小集合，无业务逻辑）。 */

export type Role = "Admin" | "Manager" | "Agent";

export type Platform =
  | "whatsapp"
  | "telegram"
  | "line"
  | "messenger"
  | "instagram"
  | "facebook"
  | "zalo"
  | "chrome";

export interface PlatformMeta {
  key: Platform;
  label: string;
  /** T1：仅 whatsapp 为 active，其余 placeholder（灰显占位）。 */
  status: "active" | "placeholder";
}

export interface NavItem {
  key: string;
  label: string;
  /** planned = 第二版规划项，灰显不可进入。 */
  status: "active" | "planned";
}

/** 发送保护状态机（仅类型，T1 无真实发送）。 */
export type SendGuardState = "draft" | "preview" | "inserted" | "sent";

export interface MockConversation {
  id: string;
  peerName: string;
  envName: string;
  lastMessage: string;
  time: string;
  unread: number;
}

/** 演示用气泡（原文 / 译文 / 是否含脱敏），不来自任何真实平台。 */
export interface MockBubble {
  id: string;
  direction: "incoming" | "outgoing";
  rawMasked: string;
  translated: string;
  time: string;
  readState?: "sent" | "delivered" | "read";
  redacted?: boolean;
}

export interface MockSubAccount {
  id: string;
  name: string;
  role: Role;
  team: string;
  status: "online" | "offline" | "disabled";
  boundAccounts: number;
}

export interface MockAuditLog {
  id: string;
  time: string;
  actor: string;
  role: Role;
  action: string;
  target: string;
  result: "allow" | "deny";
  reasonCode?: string;
}

export interface MockMetric {
  key: string;
  label: string;
  value: string;
  mock: true;
}

export interface MockAiSuggestion {
  id: string;
  text: string;
}

/* ───────── T2 静态 UI 追加类型（全部 mock，无真实业务）───────── */

export interface Group {
  id: string;
  name: string;
  isDefault?: boolean;
}

export interface SessionEnv {
  id: string;
  groupId: string;
  name: string;
  platform: Platform;
  /** 所属 HX 账号用户名（内部标识） */
  owner: string;
  /** 侧边栏 @ 后展示的昵称（最多 8 字符） */
  nickname: string;
  loginStatus: "online" | "offline" | "logged_out";
  proxyOn: boolean;
  fingerprintOn: boolean;
  /** 本环境最近一次把会话信息同步到后台的时间 */
  lastSyncAt: string;
}

export interface ConversationListItem {
  id: string;
  envId: string;
  platform: Platform;
  avatar: string;
  peerName: string;
  lastMessage: string;
  time: string;
  unread: number;
  tags: string[];
}

/** 客户画像（敏感字段以已脱敏字符串存储；MVP1 不实现真实脱敏逻辑）。 */
export interface Profile {
  name: string;
  region: string;
  language: string;
  phoneMasked: string;
  emailMasked: string;
  summary: string;
  tags: string[];
  rechargeHistoryPlaceholder: string;
  source: string;
  risk: string;
  aiSummary: string;
  followUps: string[];
  agentNote: string;
}

/** 客户画像 AI 初始化状态（预留 AI 接入）。 */
export type CustomerProfileAiInitStatus = "none" | "pending" | "done" | "manual";

/** 后端/API 客户画像记录（snake_case 字段与 Profile 对齐）。 */
export interface CustomerProfileRecord {
  id?: string;
  env_id: string;
  platform: "whatsapp" | "telegram";
  conversation_id: string;
  conversation_id_masked?: string;
  peer_name?: string | null;
  name: string;
  region: string;
  language: string;
  phone_masked: string;
  email_masked: string;
  summary: string;
  tags: string[];
  recharge_history_placeholder: string;
  source: string;
  risk: string;
  ai_summary: string;
  follow_ups: string[];
  agent_note: string;
  ai_init_status: CustomerProfileAiInitStatus;
  ai_init_at?: string | null;
  updated_by_user_id?: string | null;
  updated_by_username?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface TranslationSettings {
  recvOn: boolean;
  sendOn: boolean;
  channel: string;
  sendLang: string;
  recvLang: string;
  autoDetect: boolean;
  failMode: string;
}

export type PermissionCap = "viewRawSensitive" | "send" | "export" | "configProxy";

export interface PermissionMatrix {
  caps: { key: PermissionCap; label: string }[];
  grants: Record<Role, Record<PermissionCap, boolean>>;
}

export interface SystemSettings {
  defaultChannel: string;
  redactionOn: boolean;
  auditOn: boolean;
  /** 固定 true 且 UI 禁用，不可关闭。 */
  aiNoAutoSend: true;
}
