import telegram from './telegram/telegram.js';
import discord from './discord/discord.js';
import whatsapp from './whatsapp/whatsapp.js';

export interface PlatformDef {
  key: string;
  name: string;
  color: string;
  url: string;
}

// 平台注册表：key 为唯一标识，新平台在此登记并在 platforms/ 下建文件
export const PLATFORMS: PlatformDef[] = [telegram, discord, whatsapp];

const byKey = new Map(PLATFORMS.map((p) => [p.key, p]));

export function getPlatform(key: string): PlatformDef | null {
  return byKey.get(key) ?? null;
}
