import electron from 'electron';

const { app, BrowserWindow, ipcMain, session, webContents } = electron;
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChatHubDb } from './db.js';
import {
  applyProxy, decryptPassword, encryptPassword, hasProxy, normalizeProxy, proxyCredentials, testProxy,
} from './proxy.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const db = new ChatHubDb();

// 开发与安装包共用同一份数据目录，避免改显示名后找不到已有账号
app.setName('ChatHub');
app.setPath('userData', path.join(app.getPath('appData'), 'chathub.me'));

const APP_ICON = path.join(__dirname, 'assets', 'icon.png');

let mainWindow = null;

// WhatsApp 等站点无法识别带应用名和 Electron 标记的 UA，统一使用标准 Chrome 格式
const chromeMajor = process.versions.chrome.split('.')[0];
app.userAgentFallback = app.userAgentFallback
  .replace(/(\(KHTML, like Gecko\)) .*Chrome\/[\d.]+.*$/, `$1 Chrome/${chromeMajor}.0.0.0 Safari/537.36`);

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'ChatHub',
    icon: APP_ICON,
    backgroundColor: '#111b21',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      webviewTag: true,
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const devUrl = process.env.CHATHUB_DEV_URL;
  if (devUrl) {
    // dev 模式：加载 Vite dev server，带重试（Vite 可能还没就绪）
    let retries = 0;
    const load = () => {
      mainWindow.loadURL(devUrl).catch(() => {
        if (retries++ < 40) setTimeout(load, 500);
      });
    };
    load();
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'dist', 'index.html'));
  }
}

const partitionOf = (row) => `persist:${row.platform_key}-${row.id}`;

async function storedProxy(row) {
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
function canReusePassword(input, row) {
  return !!row?.proxy_password && input.password === undefined &&
    input.host === row.proxy_host && input.port === row.proxy_port && input.username === row.proxy_username;
}

async function toStored(input, row = null) {
  const proxy = normalizeProxy(input);
  if (!proxy) return null;
  const { password, ...rest } = proxy;
  const encryptedPassword = canReusePassword(proxy, row) ? row.proxy_password : await encryptPassword(password);
  return { ...rest, encryptedPassword };
}

function sameProxy(next, row) {
  if (!next) return !row.proxy_type;
  return next.type === row.proxy_type && next.host === row.proxy_host && next.port === row.proxy_port &&
    next.username === row.proxy_username && next.encryptedPassword === row.proxy_password;
}

// 业务错误以结果对象返回，避免渲染层拿到 IPC 包装后的报错文本
function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });
}

function registerIpc() {
  ipcMain.handle('platforms:list', () => db.listPlatforms());
  ipcMain.handle('accounts:list', () => db.listAccounts());
  ipcMain.handle('groups:list', () => db.listGroups());

  handle('groups:add', (platformId, name) => db.addGroup(platformId, name));
  handle('groups:rename', (id, name) => db.renameGroup(id, name));
  handle('groups:delete', (id) => db.deleteGroup(id));

  // 代理在返回前生效，保证 webview 的第一个请求就走代理
  handle('accounts:add', async (platformId, label, note, options = {}) => {
    const proxy = await toStored(options.proxy);
    const id = db.addAccount(platformId, label, note, {
      groupId: options.groupId ?? null, newGroupName: options.newGroupName, proxy,
    });
    const row = db.getAccountRaw(id);
    try {
      await applyProxy(partitionOf(row), await storedProxy(row));
    } catch (err) {
      db.deleteAccount(id);
      throw err;
    }
    return id;
  });

  handle('accounts:update', async (id, patch = {}) => {
    const row = db.getAccountRaw(id);
    if (!row) throw new Error('账号不存在');
    const next = { ...patch };
    if (patch.proxy !== undefined) {
      const proxy = await toStored(patch.proxy, row);
      next.proxy = sameProxy(proxy, row) ? undefined : proxy;
    }
    db.updateAccount(id, next);
    if (next.proxy !== undefined) await applyProxy(partitionOf(row), await storedProxy(db.getAccountRaw(id)));
  });

  ipcMain.handle('accounts:delete', async (_e, id) => {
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

  handle('proxy:test', async (platformId, input, accountId) => {
    const platform = db.getPlatform(platformId);
    const proxy = normalizeProxy(input);
    if (!platform || !proxy) throw new Error('请先填写代理配置');
    const row = accountId ? db.getAccountRaw(accountId) : null;
    const password = canReusePassword(proxy, row) ? await decryptPassword(row.proxy_password) : (proxy.password ?? '');
    return testProxy({ ...proxy, password }, platform.url);
  });
}

function registerProxyHooks() {
  const attempted = new Map();
  app.on('login', (event, webContents, details, authInfo, callback) => {
    if (!authInfo.isProxy || !webContents) return;
    const creds = proxyCredentials(webContents.session, authInfo);
    if (!creds) return;
    event.preventDefault();
    // 密码错误时 Chromium 会反复询问，短时间内只应答有限次数
    const key = `${authInfo.host}:${authInfo.port}:${creds.username}`;
    const now = Date.now();
    const recent = (attempted.get(key) ?? []).filter((t) => now - t < 10000);
    if (recent.length >= 20) return callback();
    attempted.set(key, [...recent, now]);
    callback(creds.username, creds.password);
  });

  app.on('web-contents-created', (_e, contents) => {
    // 后台标签页保持运行，持续接收消息
    if (contents.getType() === 'webview') contents.setBackgroundThrottling(false);
    // 走代理的会话禁止 WebRTC 绕过代理暴露真实 IP
    const apply = () => {
      if (hasProxy(contents.session)) contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    };
    apply();
    contents.on('did-start-navigation', apply);
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    await db.init(path.join(app.getPath('userData'), 'chathub.db'));
    app.dock?.setIcon(APP_ICON);
    registerProxyHooks();
    for (const row of db.listAccountsRaw()) {
      if (row.proxy_type) await applyProxy(partitionOf(row), await storedProxy(row));
    }
    registerIpc();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    db.close();
    if (process.platform !== 'darwin') app.quit();
  });
}
