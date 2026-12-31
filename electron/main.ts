import electron from 'electron';

const { app, BrowserWindow } = electron;
import path from 'node:path';
import { ChatHubDb } from './db.js';
import { hasProxy, proxyCredentials } from './proxy.js';
import { applyStoredProxies, registerIpc } from './ipc.js';
import { APP_ICON, createWindow } from './window.js';

const db = new ChatHubDb();

// 开发与安装包共用同一份数据目录，避免改显示名后找不到已有账号
app.setName('ChatHub');
app.setPath('userData', path.join(app.getPath('appData'), 'chathub.me'));

let mainWindow: Electron.BrowserWindow | null = null;

// WhatsApp 等站点无法识别带应用名和 Electron 标记的 UA（见 platforms/whatsapp.ts），
// 统一使用标准 Chrome 格式
const chromeMajor = process.versions.chrome.split('.')[0];
app.userAgentFallback = app.userAgentFallback
  .replace(/(\(KHTML, like Gecko\)) .*Chrome\/[\d.]+.*$/, `$1 Chrome/${chromeMajor}.0.0.0 Safari/537.36`);

const registerProxyHooks = () => {
  const attempted = new Map<string, number[]>();
  app.on('login', (event, wc, details, authInfo, callback) => {
    if (!authInfo.isProxy || !wc) return;
    const creds = proxyCredentials(wc.session, authInfo);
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
    await applyStoredProxies(db);
    registerIpc(db);
    mainWindow = createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
    });
  });

  app.on('window-all-closed', () => {
    db.close();
    if (process.platform !== 'darwin') app.quit();
  });
}
