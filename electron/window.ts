import electron from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { BrowserWindow } = electron;

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const APP_ICON = path.join(__dirname, '..', 'assets', 'icon.png');

export function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'ChatHub',
    icon: APP_ICON,
    backgroundColor: '#111b21',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.cjs'),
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
      win.loadURL(devUrl).catch(() => {
        if (retries++ < 40) setTimeout(load, 500);
      });
    };
    load();
  } else {
    win.loadFile(path.join(__dirname, '..', '..', 'renderer', 'dist', 'index.html'));
  }
  return win;
}
