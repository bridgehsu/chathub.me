/*
 * Desktop Token 存储。
 *
 * ⚠️ MVP4.8 临时方案（见 docs/MVP4_8_TOKEN_STORAGE_NOTE.md）：
 *   - access token：仅保存在内存（进程内变量）。重启即丢失，靠 refresh 恢复。
 *   - refresh token：勾选「记住登录」时写入 localStorage；未勾选时仅驻留内存，关闭应用即失效。
 *     localStorage 不是生产级安全存储。上线前需迁移到 Electron safeStorage /
 *     macOS Keychain / Windows Credential Manager。迁移点集中在本文件。
 *
 * 红线：token 只读写，绝不 console.log / 不进普通日志 / 不进 evidence / 不进截图。
 */

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface TokenSetOptions {
  /** 是否持久化 refresh；默认 true（与「记住登录」勾选一致）。 */
  remember?: boolean;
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
  private access: string | null = null;
  private refreshMemory: string | null = null;
  /** 当前会话是否将 refresh 写入持久化存储。 */
  private remember = true;
  private store: KeyValueStore;

  constructor(store: KeyValueStore = defaultStore()) {
    this.store = store;
  }

  getAccess(): string | null {
    return this.access;
  }

  getRefresh(): string | null {
    return this.refreshMemory ?? this.store.getItem(REFRESH_KEY);
  }

  set(access: string, refresh: string, opts?: TokenSetOptions): void {
    this.access = access;
    if (opts?.remember !== undefined) this.remember = opts.remember;
    this.refreshMemory = refresh;
    if (this.remember) {
      this.store.setItem(REFRESH_KEY, refresh);
    } else {
      this.store.removeItem(REFRESH_KEY);
    }
  }

  setAccess(access: string): void {
    this.access = access;
  }

  clear(): void {
    this.access = null;
    this.refreshMemory = null;
    this.remember = true;
    this.store.removeItem(REFRESH_KEY);
  }

  /** 启动恢复判据：仅当持久化的 refresh 存在时尝试 /auth/me + refresh。 */
  hasPersistedSession(): boolean {
    return !!this.store.getItem(REFRESH_KEY);
  }

  /** 当前进程内是否仍持有可用登录态（含未勾选的临时会话）。 */
  hasActiveSession(): boolean {
    return !!this.access || !!this.getRefresh();
  }

  /** @deprecated 使用 hasPersistedSession；保留别名避免遗漏调用点。 */
  hasSession(): boolean {
    return this.hasPersistedSession();
  }
}
