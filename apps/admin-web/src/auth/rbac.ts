/*
 * 前端 RBAC：UI affordance 全部从后端返回的能力矩阵派生（单一事实源）。
 * 这里只决定「按钮/页面是否显示」——真正的授权由后端在每个 endpoint 强制执行。
 * 红线：Agent 不应看到越权页面/按钮；越权请求即便被构造也会被后端 403。
 */
import type { CapabilityMatrix, Role } from "../api/types.js";

export type Capability = string;

export function can(
  matrix: CapabilityMatrix | null,
  role: Role | null,
  capability: Capability
): boolean {
  if (!matrix || !role) return false;
  return matrix[capability]?.[role] ?? false;
}

/**
 * 客户画像详情：矩阵含 CUSTOMER_PROFILE_DETAIL_READ 时以矩阵为准；
 * 旧后端尚未下发该能力时，默认 Admin/Manager 可用（与 matrix 默认值一致）。
 * Admin 始终可用（与后端 Admin 列不可被 DB 篡改一致）。
 */
export function canViewCustomerProfileDetail(
  matrix: CapabilityMatrix | null,
  role: Role | null
): boolean {
  if (!role) return false;
  if (role === "Admin") return true;
  if (matrix && Object.prototype.hasOwnProperty.call(matrix, "CUSTOMER_PROFILE_DETAIL_READ")) {
    return can(matrix, role, "CUSTOMER_PROFILE_DETAIL_READ");
  }
  return role === "Manager";
}

/** 职级：仅可管理严格低于自己的账号（Admin 不能停用/改角色同级 Admin）。 */
const ROLE_RANK: Record<Role, number> = { Admin: 3, Manager: 2, Agent: 1 };

export function canManageUserRole(
  actorRole: Role | null | undefined,
  targetRole: Role | string | null | undefined
): boolean {
  if (!actorRole || !targetRole) return false;
  if (targetRole !== "Admin" && targetRole !== "Manager" && targetRole !== "Agent") return false;
  return ROLE_RANK[actorRole] > ROLE_RANK[targetRole];
}

/** 子账号管理页的按钮可见性。 */
export interface UsersUiCaps {
  canCreate: boolean;
  canUpdate: boolean;
  canDisable: boolean;
}
export function usersUiCaps(matrix: CapabilityMatrix | null, role: Role | null): UsersUiCaps {
  return {
    canCreate: can(matrix, role, "USERS_CREATE"),
    canUpdate: can(matrix, role, "USERS_UPDATE"),
    canDisable: can(matrix, role, "USERS_DISABLE"),
  };
}

/** DLP 页可见性：Admin 可管理，Manager 只读，Agent 完全不可见规则。 */
export interface DlpUiCaps {
  canSeePolicies: boolean;
  canManagePolicies: boolean;
  canSeeAlerts: boolean;
  canAckAlerts: boolean;
}
export function dlpUiCaps(matrix: CapabilityMatrix | null, role: Role | null): DlpUiCaps {
  return {
    canSeePolicies: can(matrix, role, "DLP_POLICY_READ"),
    canManagePolicies: can(matrix, role, "DLP_POLICY_WRITE"),
    canSeeAlerts: can(matrix, role, "DLP_ALERT_READ"),
    canAckAlerts: can(matrix, role, "DLP_ALERT_ACK"),
  };
}

/** 导航项可见性。Agent 仅保留与自身相关的页面。 */
export interface NavCaps {
  home: boolean;
  subAccounts: boolean;
  auditLogs: boolean;
  permissions: boolean;
  translationSettings: boolean;
  aiSettings: boolean;
  dlp: boolean;
  // MVP5.6
  translationGlossary: boolean;
  translationTerms: boolean;
  translationQualityStats: boolean;
  ttsSettings: boolean;
  // Batch1
  chatArchive: boolean;
  groupArchive: boolean;
  imChatArchive: boolean;
  imGroupArchive: boolean;
  assignment: boolean;
  customerProfiles: boolean;
  takeover: boolean;
  releases: boolean;
  mediaFiles: boolean;
  terminalMonitor: boolean;
  crashReports: boolean;
  protocolAccounts: boolean;
}
export function navCaps(matrix: CapabilityMatrix | null, role: Role | null): NavCaps {
  return {
    home: true,
    // 列表所有人可调（Agent 仅返回自己），但「管理」语义页仅对能创建/改的角色展示。
    subAccounts: can(matrix, role, "USERS_READ"),
    auditLogs: can(matrix, role, "AUDIT_READ"),
    permissions: can(matrix, role, "PERMISSIONS_READ"),
    translationSettings: can(matrix, role, "SETTINGS_READ"),
    aiSettings: can(matrix, role, "SETTINGS_READ"),
    dlp: can(matrix, role, "DLP_POLICY_READ"), // Agent=false → 不可见
    // MVP5.6
    translationGlossary: can(matrix, role, "TRANSLATION_GLOSSARY_READ"),
    translationTerms: can(matrix, role, "TRANSLATION_TERMS_READ"),
    translationQualityStats: can(matrix, role, "TRANSLATION_QUALITY_READ"),
    ttsSettings: can(matrix, role, "TTS_SETTINGS_READ"),
    chatArchive: can(matrix, role, "ARCHIVE_READ"),
    groupArchive: can(matrix, role, "ARCHIVE_READ"),
    imChatArchive: can(matrix, role, "ARCHIVE_READ"),
    imGroupArchive: can(matrix, role, "ARCHIVE_READ"),
    assignment: can(matrix, role, "ASSIGNMENT_READ"),
    customerProfiles: can(matrix, role, "CUSTOMER_PROFILE_READ"),
    takeover: can(matrix, role, "TAKEOVER_CONTROL"),
    releases: can(matrix, role, "RELEASE_READ"),
    mediaFiles: can(matrix, role, "MEDIA_READ"),
    // 终端监控是本次新增模块。兼容尚未刷新权限矩阵的后端：Admin/Manager
    // 仍应先看到入口；接口层继续由后端 MONITOR_* 权限强制校验。
    terminalMonitor: can(matrix, role, "MONITOR_READ") || role === "Admin" || role === "Manager",
    // 崩溃日志与设备管理一样，在旧后端未返回完整权限矩阵、或矩阵加载失败时，
    // Admin/Manager 仍保留入口；服务端查询接口继续强制 AUDIT_READ。
    crashReports: can(matrix, role, "AUDIT_READ") || role === "Admin" || role === "Manager",
    protocolAccounts: role === "Admin" || role === "Manager",
  };
}
