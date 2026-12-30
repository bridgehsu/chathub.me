export interface Platform {
  id: number;
  key: string;
  name: string;
  color: string;
  url: string;
  sort_order: number;
}

export interface Group {
  id: number;
  platform_id: number;
  name: string;
  sort_order: number;
  created_at: string;
}

export type ProxyType = 'http' | 'https' | 'socks5';

export const PROXY_LABELS: Record<ProxyType, string> = {
  http: 'HTTP',
  https: 'HTTPS',
  socks5: 'SOCKS5',
};

// 已保存的代理配置，密码不会传到渲染层
export interface ProxyInfo {
  type: ProxyType;
  host: string;
  port: number;
  username: string;
  hasPassword: boolean;
}

export interface ProxyInput {
  type: ProxyType;
  host: string;
  port: number;
  username: string;
  // 缺省表示沿用已保存的密码
  password?: string;
}

export type ProxyTestResult = { ok: true; ms: number } | { ok: false; error: string };

export interface Account {
  id: number;
  platform_id: number;
  group_id: number | null;
  group_name: string | null;
  label: string;
  note: string;
  sort_order: number;
  created_at: string;
  platform_key: string;
  platform_name: string;
  platform_color: string;
  platform_url: string;
  proxy: ProxyInfo | null;
  proxy_version: number;
}

export interface AccountPatch {
  label?: string;
  note?: string;
  sortOrder?: number;
  groupId?: number | null;
  newGroupName?: string;
  proxy?: ProxyInput | null;
}

export interface ChathubApi {
  listPlatforms: () => Promise<Platform[]>;
  listGroups: () => Promise<Group[]>;
  addGroup: (platformId: number, name: string) => Promise<number>;
  renameGroup: (id: number, name: string) => Promise<void>;
  deleteGroup: (id: number) => Promise<void>;
  listAccounts: () => Promise<Account[]>;
  addAccount: (
    platformId: number,
    label: string,
    note?: string,
    options?: Pick<AccountPatch, 'groupId' | 'newGroupName' | 'proxy'>,
  ) => Promise<number>;
  updateAccount: (id: number, patch: AccountPatch) => Promise<void>;
  deleteAccount: (id: number, partition: string) => Promise<void>;
  testProxy: (platformId: number, proxy: ProxyInput, accountId?: number) => Promise<ProxyTestResult>;
}

declare global {
  interface Window {
    chathub: ChathubApi;
  }
}

export function accountPartition(account: Pick<Account, 'platform_key' | 'id'>): string {
  return `persist:${account.platform_key}-${account.id}`;
}

// 代理变更后重建 webview
export function webviewKey(account: Account): string {
  return `${accountPartition(account)}#${account.proxy_version ?? 0}`;
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
