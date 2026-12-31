import type { PlatformDef } from '../index.js';

const whatsapp: PlatformDef = {
  key: 'whatsapp',
  name: 'WhatsApp',
  color: '#25D366',
  url: 'https://web.whatsapp.com',
  // WhatsApp 等站点无法识别带应用名和 Electron 标记的 UA，
  // 需要标准 Chrome 格式（由 main.ts 的 userAgentFallback 统一处理）
};

export default whatsapp;
