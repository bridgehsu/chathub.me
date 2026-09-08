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
  pagination?: MediaPagination;
}

export interface MediaPagination {
  page: number;
  page_size: number;
  returned: number;
  total: number;
}

export type MediaFileType = "image" | "video" | "text" | "file";

export interface MediaFile {
  id: string;
  name: string;
  type: MediaFileType;
  mime_type: string;
  size: number;
  bucket_key: string;
  access_mode: "public" | "presigned";
  status: "active" | "deleted";
  uploaded_by: string;
  remark: string | null;
  created_at: string;
  updated_at: string;
}

export interface MediaFileUrl {
  url: string;
  access_mode: "public" | "presigned";
  expires_in: number | null;
}

/** /auth/me 返回形态（user_id）。 */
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

/** /auth/login 返回的 user 形态（字段名 id，与 /auth/me 的 user_id 不同）。 */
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

/** GET /updates/check 响应（免鉴权）。 */
export interface UpdateCheckResult {
  update_available: boolean;
  must_update: boolean;
  latest_version?: string;
  download_url?: string;
  sha256?: string;
  file_size?: number | null;
  release_notes?: string | null;
}

export type CapabilityMatrix = Record<string, Record<Role, boolean>>;
