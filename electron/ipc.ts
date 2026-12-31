import electron from 'electron';

const { ipcMain, session, webContents } = electron;
import type { ChatHubDb, AccountPatch, StoredProxy } from './db.js';
import {
  applyProxy, decryptPassword, encryptPassword, normalizeProxy, testProxy,
  type NormalizedProxy,
} from './proxy.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

export const partitionOf = (row: Row) => `persist:${row.platform_key}-${row.id}`;

async function storedProxy(row: Row | null): Promise<NormalizedProxy | null> {
  if (!row?.proxy_type) return null;
  return {
    type: row.proxy_type,
    host: row.proxy_host,
    port: row.proxy_port,
    username: row.proxy_username,
    password: await decryptPassword(row.proxy_password),
  };
}

// password 缺省表示沿用已保存的密码；仅在服务器和用户名都没变时沿用，避免把旧密码发给别的服务器
function canReusePassword(input: NormalizedProxy, row: Row | null): boolean {
  return !!row?.proxy_password && input.password === undefined &&
    input.host === row.proxy_host && input.port === row.proxy_port && input.username === row.proxy_username;
}

async function toStored(input: unknown, row: Row | null = null): Promise<StoredProxy | null> {
  const proxy = normalizeProxy(input as Partial<NormalizedProxy>);
  if (!proxy) return null;
  const { password, ...rest } = proxy;
  const encryptedPassword = canReusePassword(proxy, row) ? row!.proxy_password : await encryptPassword(password ?? '');
  return { ...rest, encryptedPassword };
}

function sameProxy(next: StoredProxy | null, row: Row): boolean {
  if (!next) return !row.proxy_type;
  return next.type === row.proxy_type && next.host === row.proxy_host && next.port === row.proxy_port &&
    next.username === row.proxy_username && next.encryptedPassword === row.proxy_password;
}

// 业务错误以结果对象返回，避免渲染层拿到 IPC 包装后的报错文本
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function handle(channel: string, fn: (...args: any[]) => unknown) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
}

export function registerIpc(db: ChatHubDb) {
  ipcMain.handle('platforms:list', () => db.listPlatforms());
  ipcMain.handle('accounts:list', () => db.listAccounts());
  ipcMain.handle('groups:list', () => db.listGroups());

  handle('groups:add', (platformId: number, name: string) => db.addGroup(platformId, name));
  handle('groups:rename', (id: number, name: string) => db.renameGroup(id, name));
  handle('groups:delete', (id: number) => db.deleteGroup(id));

  // 代理在返回前生效，保证 webview 的第一个请求就走代理
  handle('accounts:add', async (platformId: number, label: string, note: string, options: {
    groupId?: number | null;
    newGroupName?: string;
    proxy?: unknown;
  } = {}) => {
    const proxy = await toStored(options.proxy);
    const id = db.addAccount(platformId, label, note, {
      groupId: options.groupId ?? null, newGroupName: options.newGroupName, proxy,
    });
    const row = db.getAccountRaw(id);
    try {
      await applyProxy(partitionOf(row!), await storedProxy(row));
    } catch (err) {
      db.deleteAccount(id);
      throw err;
    }
    return id;
  });

  handle('accounts:update', async (id: number, patch: {
    label?: string;
    note?: string;
    sortOrder?: number;
    groupId?: number | null;
    newGroupName?: string;
    proxy?: unknown;
  } = {}) => {
    const row = db.getAccountRaw(id);
    if (!row) throw new Error('账号不存在');
    const { proxy: rawProxy, ...rest } = patch;
    const next: AccountPatch = { ...rest };
    if (rawProxy !== undefined) {
      const proxy = await toStored(rawProxy, row);
      next.proxy = sameProxy(proxy, row) ? undefined : proxy;
    }
    db.updateAccount(id, next);
    if (next.proxy !== undefined) await applyProxy(partitionOf(row), await storedProxy(db.getAccountRaw(id)));
  });

  ipcMain.handle('accounts:delete', async (_e, id: number) => {
    const row = db.getAccountRaw(id);
    if (!row) return;
    db.deleteAccount(id);
    // 清除该账号独立 partition 中的 cookie / 本地存储（登录态）
    const ses = session.fromPartition(partitionOf(row));
    for (const contents of webContents.getAllWebContents()) {
      if (contents.getType() === 'webview' && contents.session === ses) contents.close();
    }
    await ses.clearData();
    await applyProxy(partitionOf(row), null);
  });

  handle('proxy:test', async (platformId: number, input: unknown, accountId?: number) => {
    const platform = db.getPlatform(platformId);
    const proxy = normalizeProxy(input as Partial<NormalizedProxy>);
    if (!platform || !proxy) throw new Error('请先填写代理配置');
    const row = accountId ? db.getAccountRaw(accountId) : null;
    const password = canReusePassword(proxy, row) ? await decryptPassword(row!.proxy_password) : (proxy.password ?? '');
    return testProxy({ ...proxy, password }, platform.url);
  });
}

// 启动时为所有已保存代理的账号恢复 session 代理
export async function applyStoredProxies(db: ChatHubDb) {
  for (const row of db.listAccountsRaw()) {
    if (row.proxy_type) await applyProxy(partitionOf(row), await storedProxy(row));
  }
}
