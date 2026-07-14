import { randomUUID } from "node:crypto";
import * as fs from "node:fs";

type TicketEntry = {
  absPath: string;
  mimeType: string;
  expiresAt: number;
};

const tickets = new Map<string, TicketEntry>();
const TTL_MS = 30 * 60 * 1000;

function purgeExpired(): void {
  const now = Date.now();
  for (const [id, entry] of tickets) {
    if (entry.expiresAt <= now) tickets.delete(id);
  }
}

/** 签发短时预览票：供网关 /api 路径播放/下载，规避 /media 被 SPA 占用。 */
export function issuePreviewTicket(absPath: string, mimeType = "audio/mpeg"): string {
  purgeExpired();
  const id = randomUUID();
  tickets.set(id, { absPath, mimeType, expiresAt: Date.now() + TTL_MS });
  return id;
}

export function redeemPreviewTicket(id: string): TicketEntry | null {
  purgeExpired();
  const entry = tickets.get(id);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    tickets.delete(id);
    return null;
  }
  if (!fs.existsSync(entry.absPath)) {
    tickets.delete(id);
    return null;
  }
  return entry;
}

/** 网关对外 URL（经 /api 反代到后端 /tts/preview/:id）。 */
export function publicPreviewAudioUrl(ticketId: string, baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  return `${base}/api/tts/preview/${ticketId}`;
}
