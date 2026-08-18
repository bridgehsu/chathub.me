export type Role = "Admin" | "Manager" | "Agent";
export type Capability =
  | "USERS_READ" | "USERS_CREATE" | "USERS_UPDATE" | "USERS_DISABLE"
  | "PERMISSIONS_READ" | "PERMISSIONS_WRITE" | "AUDIT_READ" | "SETTINGS_READ" | "SETTINGS_UPDATE"
  | "SENSITIVE_VIEW" | "ACCOUNT_ENV_ASSIGN" | "BUBBLE_REPLACEMENT_CONTROL"
  | "DLP_POLICY_READ" | "DLP_POLICY_WRITE" | "DLP_ALERT_READ" | "DLP_ALERT_ACK"
  // MVP5.6 翻译质量 / 术语表 / 保护词 / 黑名单词
  | "TRANSLATION_GLOSSARY_READ" | "TRANSLATION_GLOSSARY_WRITE"
  | "TRANSLATION_TERMS_READ" | "TRANSLATION_TERMS_WRITE"
  | "TRANSLATION_QUALITY_READ"
  // TTS 文字转语音
  | "TTS_SETTINGS_READ" | "TTS_SETTINGS_WRITE" | "TTS_USE"
  // 桌面端 WA/TG「工具与安全」面板
  | "DESKTOP_SAFETY_TOOLS_READ"
  // MVP15 内部 IM：全员可用（会话内 owner/admin/member 在会话层判定，不在此）
  | "IM_ACCESS"
  // MVP10 客服顺序分配 · 来源追踪
  | "ASSIGNMENT_READ" | "ASSIGNMENT_WRITE" | "CUSTOMER_READ" | "CUSTOMER_INTAKE"
  | "CUSTOMER_PROFILE_READ" | "CUSTOMER_PROFILE_WRITE" | "CUSTOMER_PROFILE_DETAIL_READ"
  // MVP11/18 版本发布 · 强制更新
  | "RELEASE_READ" | "RELEASE_PUBLISH"
  // MVP7 客户留痕 · 聊天归档
  | "ARCHIVE_INGEST" | "ARCHIVE_READ" | "ARCHIVE_EXPORT" | "ARCHIVE_RETENTION_WRITE"
  // MVP8 管理员接管：设备绑定 + 接管控制
  | "DEVICE_READ" | "DEVICE_BIND" | "TAKEOVER_CONTROL"
  | "MONITOR_READ" | "MONITOR_COMMAND_WRITE" | "MONITOR_DEVICE_DELETE" | "MONITOR_APP_CONTROL_WRITE"
  // 素材管理
  | "MEDIA_READ" | "MEDIA_WRITE";

/** 角色 × 能力（对接 MVP4_RBAC_SPEC）。USERS_READ/AUDIT_READ 为"有能力"，作用域(self/team/global)在 handler 内细化。 */
export const CAPABILITY_MATRIX: Record<Capability, Record<Role, boolean>> = {
  USERS_READ:                { Admin: true,  Manager: true,  Agent: true },  // Agent 仅 self
  USERS_CREATE:              { Admin: true,  Manager: false, Agent: false },
  USERS_UPDATE:              { Admin: true,  Manager: false, Agent: false },
  USERS_DISABLE:             { Admin: true,  Manager: false, Agent: false },
  PERMISSIONS_READ:          { Admin: true,  Manager: true,  Agent: true },
  PERMISSIONS_WRITE:         { Admin: true,  Manager: false, Agent: false },
  AUDIT_READ:                { Admin: true,  Manager: true,  Agent: true },  // 作用域 M4.6 细化
  SETTINGS_READ:             { Admin: true,  Manager: true,  Agent: true },
  SETTINGS_UPDATE:           { Admin: true,  Manager: false, Agent: false },
  SENSITIVE_VIEW:            { Admin: true,  Manager: true,  Agent: false },
  ACCOUNT_ENV_ASSIGN:        { Admin: true,  Manager: true,  Agent: false },
  BUBBLE_REPLACEMENT_CONTROL:{ Admin: true,  Manager: true,  Agent: true },
  // M3.11 DLP：Admin 全权配置；Manager 只读规则+报警；Agent 不可见规则/不可改/不可解 L1
  DLP_POLICY_READ:           { Admin: true,  Manager: true,  Agent: false },
  DLP_POLICY_WRITE:          { Admin: true,  Manager: false, Agent: false },
  DLP_ALERT_READ:            { Admin: true,  Manager: true,  Agent: false },
  DLP_ALERT_ACK:             { Admin: true,  Manager: true,  Agent: false },
  // MVP5.6 翻译质量 / 术语表 / 保护词 / 黑名单词
  TRANSLATION_GLOSSARY_READ: { Admin: true,  Manager: true,  Agent: false },
  TRANSLATION_GLOSSARY_WRITE:{ Admin: true,  Manager: false, Agent: false },
  TRANSLATION_TERMS_READ:    { Admin: true,  Manager: true,  Agent: false },
  TRANSLATION_TERMS_WRITE:   { Admin: true,  Manager: false, Agent: false },
  TRANSLATION_QUALITY_READ:  { Admin: true,  Manager: true,  Agent: false },
  // TTS：Admin / Manager 可配置；Agent 仅使用（handler 内校验模板绑定）
  TTS_SETTINGS_READ:         { Admin: true,  Manager: true,  Agent: false },
  TTS_SETTINGS_WRITE:        { Admin: true,  Manager: true,  Agent: false },
  TTS_USE:                   { Admin: true,  Manager: true,  Agent: true },
  // 桌面端：Admin / Manager 可见「工具与安全」；Agent 不可见
  DESKTOP_SAFETY_TOOLS_READ: { Admin: true,  Manager: true,  Agent: false },
  // MVP15 内部 IM：三角色皆可用
  IM_ACCESS:                 { Admin: true,  Manager: true,  Agent: true },
  // MVP10 分配 · 来源：Agent 只读自己的客户，不能配置/改派
  ASSIGNMENT_READ:           { Admin: true,  Manager: true,  Agent: false },
  ASSIGNMENT_WRITE:          { Admin: true,  Manager: true,  Agent: false },
  CUSTOMER_READ:             { Admin: true,  Manager: true,  Agent: true },  // Agent 仅自己（handler 细化）
  CUSTOMER_INTAKE:           { Admin: true,  Manager: true,  Agent: true },
  CUSTOMER_PROFILE_READ:     { Admin: true,  Manager: true,  Agent: true },
  CUSTOMER_PROFILE_WRITE:    { Admin: true,  Manager: true,  Agent: true },
  // 画像详情：仅 Admin/Manager（可在权限页对 Manager 关闭）
  CUSTOMER_PROFILE_DETAIL_READ: { Admin: true,  Manager: true,  Agent: false },
  // MVP11/18 版本发布：Admin 发布/回滚，Manager 只读
  RELEASE_READ:              { Admin: true,  Manager: true,  Agent: false },
  RELEASE_PUBLISH:           { Admin: true,  Manager: false, Agent: false },
  // MVP7 聊天归档：Agent 上行，Admin/Manager 查看/导出，Admin 改保留期
  ARCHIVE_INGEST:            { Admin: true,  Manager: true,  Agent: true },
  ARCHIVE_READ:              { Admin: true,  Manager: true,  Agent: false },
  ARCHIVE_EXPORT:            { Admin: true,  Manager: true,  Agent: false },
  ARCHIVE_RETENTION_WRITE:   { Admin: true,  Manager: false, Agent: false },
  // MVP8 管理员接管：接管仅 Admin；设备绑定 Admin+Manager；设备只读 Agent 仅自己（handler 细化）
  DEVICE_READ:               { Admin: true,  Manager: true,  Agent: true },
  DEVICE_BIND:               { Admin: true,  Manager: true,  Agent: false },
  TAKEOVER_CONTROL:          { Admin: true,  Manager: false, Agent: false },
  // 终端监控：管理员可删除设备与配置启动拦截；管理员/主管可查看并下一键清除。
  MONITOR_READ:              { Admin: true,  Manager: true,  Agent: false },
  MONITOR_COMMAND_WRITE:     { Admin: true,  Manager: true,  Agent: false },
  MONITOR_DEVICE_DELETE:     { Admin: true,  Manager: false, Agent: false },
  MONITOR_APP_CONTROL_WRITE: { Admin: true, Manager: false, Agent: false },
  // 素材管理：三角色默认均开放，可在权限页单独关闭
  MEDIA_READ:                { Admin: true,  Manager: true,  Agent: true },
  MEDIA_WRITE:               { Admin: true,  Manager: true,  Agent: true }
};

export const ALL_CAPABILITIES = Object.keys(CAPABILITY_MATRIX) as Capability[];

export function hasCapability(role: Role, cap: Capability): boolean {
  return CAPABILITY_MATRIX[cap]?.[role] ?? false;
}

/** 职级：数值越大权限越高。同级不可互管（如 Admin 不能停用 Admin）。 */
export const ROLE_RANK: Record<Role, number> = {
  Admin: 3,
  Manager: 2,
  Agent: 1
};

export function isRole(value: string): value is Role {
  return value === "Admin" || value === "Manager" || value === "Agent";
}

/** 仅可管理严格低于自己职级的账号。 */
export function canManageUserRole(actorRole: string, targetRole: string): boolean {
  if (!isRole(actorRole) || !isRole(targetRole)) return false;
  return ROLE_RANK[actorRole] > ROLE_RANK[targetRole];
}
