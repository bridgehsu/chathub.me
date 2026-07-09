export type Role = "Admin" | "Manager" | "Agent";
export type Capability =
  | "USERS_READ" | "USERS_CREATE" | "USERS_UPDATE" | "USERS_DISABLE"
  | "PERMISSIONS_READ" | "AUDIT_READ" | "SETTINGS_READ" | "SETTINGS_UPDATE"
  | "SENSITIVE_VIEW" | "ACCOUNT_ENV_ASSIGN" | "BUBBLE_REPLACEMENT_CONTROL"
  | "DLP_POLICY_READ" | "DLP_POLICY_WRITE" | "DLP_ALERT_READ" | "DLP_ALERT_ACK"
  // MVP5.6 翻译质量 / 术语表 / 保护词 / 黑名单词
  | "TRANSLATION_GLOSSARY_READ" | "TRANSLATION_GLOSSARY_WRITE"
  | "TRANSLATION_TERMS_READ" | "TRANSLATION_TERMS_WRITE"
  | "TRANSLATION_QUALITY_READ"
  // TTS 文字转语音
  | "TTS_SETTINGS_READ" | "TTS_SETTINGS_WRITE" | "TTS_USE";

/** 角色 × 能力（对接 MVP4_RBAC_SPEC）。USERS_READ/AUDIT_READ 为"有能力"，作用域(self/team/global)在 handler 内细化。 */
export const CAPABILITY_MATRIX: Record<Capability, Record<Role, boolean>> = {
  USERS_READ:                { Admin: true,  Manager: true,  Agent: true },  // Agent 仅 self
  USERS_CREATE:              { Admin: true,  Manager: false, Agent: false },
  USERS_UPDATE:              { Admin: true,  Manager: false, Agent: false },
  USERS_DISABLE:             { Admin: true,  Manager: false, Agent: false },
  PERMISSIONS_READ:          { Admin: true,  Manager: true,  Agent: true },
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
  // TTS：Admin 全权；Manager 只读+绑定；Agent 仅使用（handler 内校验模板绑定）
  TTS_SETTINGS_READ:         { Admin: true,  Manager: true,  Agent: false },
  TTS_SETTINGS_WRITE:        { Admin: true,  Manager: false, Agent: false },
  TTS_USE:                   { Admin: true,  Manager: true,  Agent: true }
};

export const ALL_CAPABILITIES = Object.keys(CAPABILITY_MATRIX) as Capability[];

export function hasCapability(role: Role, cap: Capability): boolean {
  return CAPABILITY_MATRIX[cap]?.[role] ?? false;
}
