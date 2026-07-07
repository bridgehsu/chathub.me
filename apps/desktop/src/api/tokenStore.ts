/*
 * Desktop Token 存储。
 *
 * ⚠️ MVP4.8 临时方案（见 docs/MVP4_8_TOKEN_STORAGE_NOTE.md）：
 *   - access token：仅保存在内存（进程内变量）。重启即丢失，靠 refresh 恢复。
 *   - refresh token：保存在 renderer localStorage（Electron 渲染进程）。这便于开发/演示，
 *     但 localStorage 不是生产级安全存储。上线前需迁移到 Electron safeStorage /
 *     macOS Keychain / Windows Credential Manager。迁移点集中在本文件。
 *
 * 红线：token 只读写，绝不 console.log / 不进普通日志 / 不进 evidence / 不进截图。
 */

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const REFRESH_KEY = "hx_desktop_refresh";

/** SSR / 测试 / 隐私模式下 localStorage 不可用时的内存兜底。 */
export function memoryStore(initial: Record<string, string> = {}): KeyValueStore {
  const m = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k)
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
  /** access token 只驻留内存。MVP 临时方案：重启后靠 refresh 恢复。 */
  private access: string | null = null;
  private store: KeyValueStore;

  constructor(store: KeyValueStore = defaultStore()) {
    this.store = store;
  }

  getAccess(): string | null {
    return this.access;
  }
  getRefresh(): string | null {
    return this.store.getItem(REFRESH_KEY);
  }
  set(access: string, refresh: string): void {
    this.access = access;
    this.store.setItem(REFRESH_KEY, refresh);
  }
  setAccess(access: string): void {
    this.access = access;
  }
  clear(): void {
    this.access = null;
    this.store.removeItem(REFRESH_KEY);
  }
  /** 启动恢复判据：持久化的 refresh 存在即可尝试 /auth/me + refresh。 */
  hasSession(): boolean {
    return !!this.getRefresh();
  }
}
