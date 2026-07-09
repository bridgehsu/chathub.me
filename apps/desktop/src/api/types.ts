/*
 * Backend API DTO 类型（与 apps/backend 路由响应对齐）。
 * 红线：只声明「安全字段」——绝不包含 password_hash / token / 聊天原文 /
 * 手机号·邮箱·银行卡·加密地址·助记词·联系人姓名原文 / DOM HTML / 截图。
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
}

/** /auth/me 返回形态（user_id）。 */
export interface AuthUser {
  user_id: string;
  username: string;
  role: Role;
  tenant_id: string;
  status: UserStatus;
  permission_version: number;
}

/** /auth/login 返回的 user 形态（字段名 id，与 /auth/me 的 user_id 不同）。 */
export interface LoginUser {
  id: string;
  username: string;
  role: Role;
  tenant_id: string;
  status: UserStatus;
  permission_version: number;
}

export interface LoginResult {
  access: string;
  refresh: string;
  user: LoginUser;
}

export type CapabilityMatrix = Record<string, Record<Role, boolean>>;
