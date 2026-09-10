/*
 * 统一 API 错误。code 用于 UI 决策（403 友好提示 / 5xx 服务异常 / 网络断开）。
 * 红线：message 仅承载非敏感的错误码/状态——绝不放 token、密码、聊天原文或敏感原文。
 * message 存中文原文（i18n key）；展示层用 t(error.message)。
 */
export type ApiErrorCode =
  | "unauthorized" // 401（refresh 也失败 → 回登录）
  | "forbidden" // 403（权限不足）
  | "not_found" // 404
  | "conflict" // 409（用户名占用 / 最后一个管理员保护）
  | "invalid_credentials" // 登录失败
  | "bad_request" // 400
  | "server_error" // 5xx
  | "network" // fetch 失败 / 后端不可达
  | "unknown";

const FRIENDLY_ZH: Record<ApiErrorCode, string> = {
  unauthorized: "账号已在其他地方登录或登录态已失效，请重新登录。",
  forbidden: "权限不足：当前角色无权执行该操作。",
  not_found: "资源不存在或已被移除。",
  conflict: "操作冲突：用户名已被占用，或受最后一个管理员保护。",
  invalid_credentials: "用户名或密码错误。",
  bad_request: "请求参数不合法。",
  server_error: "服务异常，请稍后重试。",
  network: "无法连接服务，请检查后端是否已启动。",
  unknown: "发生未知错误。",
};

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly reasonCode?: string;

  constructor(code: ApiErrorCode, status = 0, reasonCode?: string, messageOverride?: string) {
    super(messageOverride ?? FRIENDLY_ZH[code] ?? FRIENDLY_ZH.unknown);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.reasonCode = reasonCode;
  }
}

/** HTTP status → 稳定的错误 code。 */
export function codeFromStatus(status: number, serverError?: string): ApiErrorCode {
  if (status === 400) return "bad_request";
  if (status === 401)
    return serverError === "invalid_credentials" ? "invalid_credentials" : "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status >= 500) return "server_error";
  return "unknown";
}
