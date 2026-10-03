/*
 * Token 存储。
 *
 * ⚠️ MVP 临时方案（M4.7）：
 *   access / refresh token 暂存浏览器 localStorage。这便于演示与开发，但 localStorage
 *   可被同源 XSS 读取，不是生产级安全存储。后续（M4.x / 上线前）需迁移到更安全的方案：
 *   httpOnly + Secure + SameSite Cookie（由后端下发），或 Electron 主进程安全存储。
 *   迁移点集中在本文件，page/api 层不直接触碰存储。
 *
 * 红线：token 只读写，绝不 console.log / 不进普通日志 / 不进 evidence。
 */

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const ACCESS_KEY = "hx_admin_access";
const REFRESH_KEY = "hx_admin_refresh";

/** SSR / 测试 / 隐私模式下 localStorage 不可用时的内存兜底。 */
function memoryStore(): KeyValueStore {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

function defaultStore(): KeyValueStore {
  try {
    if (typeof localStorage !== "undefined") {
      const probe = "__hx_probe__";
      localStorage.setItem(probe, "1");
      localStorage.removeItem(probe);
      return localStorage;
    }
  } catch {
    /* localStorage 被禁用 → 内存兜底 */
  }
  return memoryStore();
}

export class TokenStore {
  private store: KeyValueStore;

  constructor(store: KeyValueStore = defaultStore()) {
    this.store = store;
  }

  getAccess(): string | null {
    return this.store.getItem(ACCESS_KEY);
  }
  getRefresh(): string | null {
    return this.store.getItem(REFRESH_KEY);
  }
  set(access: string, refresh: string): void {
    this.store.setItem(ACCESS_KEY, access);
    this.store.setItem(REFRESH_KEY, refresh);
  }
  setAccess(access: string): void {
    this.store.setItem(ACCESS_KEY, access);
  }
  clear(): void {
    this.store.removeItem(ACCESS_KEY);
    this.store.removeItem(REFRESH_KEY);
  }
  hasSession(): boolean {
    return !!this.getAccess() && !!this.getRefresh();
  }
}
