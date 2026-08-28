/**
 * 登录页「记住密码」本地缓存（MVP：renderer localStorage）。
 * 仅在本机保存账号/密码，便于下次自动填充；上线前应迁移 safeStorage / 系统凭据库。
 * 禁止 console.log / 日志 / evidence 输出明文密码。
 */

import { memoryStore, type KeyValueStore } from "../api/tokenStore.js";

const SAVED_LOGIN_KEY = "hx_desktop_saved_login";
const REMEMBER_PASSWORD_KEY = "hx_desktop_remember_password";

export interface SavedLoginCredential {
  account: string;
  password: string;
}

function kv(): KeyValueStore {
  try {
    if (typeof localStorage !== "undefined") {
      return localStorage as unknown as KeyValueStore;
    }
  } catch {
    /* */
  }
  return memoryStore();
}

export function loadRememberPasswordPreference(): boolean {
  return kv().getItem(REMEMBER_PASSWORD_KEY) === "1";
}

export function saveRememberPasswordPreference(enabled: boolean): void {
  const store = kv();
  if (enabled) store.setItem(REMEMBER_PASSWORD_KEY, "1");
  else store.removeItem(REMEMBER_PASSWORD_KEY);
}

export function loadSavedLoginCredential(): SavedLoginCredential | null {
  const raw = kv().getItem(SAVED_LOGIN_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SavedLoginCredential>;
    const account = String(parsed.account || "").trim();
    const password = String(parsed.password ?? "");
    if (!account || !password) return null;
    return { account, password };
  } catch {
    return null;
  }
}

export function saveLoginCredential(account: string, password: string): void {
  const trimmedAccount = account.trim();
  if (!trimmedAccount || !password) return;
  kv().setItem(
    SAVED_LOGIN_KEY,
    JSON.stringify({ account: trimmedAccount, password } satisfies SavedLoginCredential)
  );
}

export function clearSavedLoginCredential(): void {
  kv().removeItem(SAVED_LOGIN_KEY);
}

/** 登录成功后根据勾选状态写入或清除本地密码。 */
export function applyRememberPasswordAfterLogin(account: string, password: string, rememberPassword: boolean): void {
  saveRememberPasswordPreference(rememberPassword);
  if (rememberPassword) saveLoginCredential(account, password);
  else clearSavedLoginCredential();
}

/** 读取登录页初始表单（记住密码开启时回填）。 */
export function readInitialLoginForm(): {
  account: string;
  password: string;
  autoLogin: boolean;
  rememberPassword: boolean;
} {
  const rememberPassword = loadRememberPasswordPreference();
  const saved = rememberPassword ? loadSavedLoginCredential() : null;
  return {
    account: saved?.account ?? "admin",
    password: saved?.password ?? "",
    autoLogin: true,
    rememberPassword
  };
}
