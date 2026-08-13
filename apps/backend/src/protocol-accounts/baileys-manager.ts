import makeWASocket, { BufferJSON, fetchLatestBaileysVersion, initAuthCreds, type AuthenticationState, type SignalDataSet, type SignalKeyStore, type WASocket } from "@whiskeysockets/baileys";
import type { PrismaClient } from "@prisma/client";
import { HttpsProxyAgent } from "https-proxy-agent";
import { decryptJson, encryptJson } from "../common/utils/encryption.js";

type StoredAuth = { serialized: string };
type MemoryKeys = Record<string, Record<string, unknown>>;
type LiveSession = { socket: WASocket; state: AuthenticationState; keys: MemoryKeys };

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function disconnectCode(error: unknown): string {
  const candidate = error as { output?: { statusCode?: unknown }; message?: unknown } | undefined;
  const status = candidate?.output?.statusCode;
  if (typeof status === "number" || typeof status === "string") return `wa_disconnect_${status}`;
  const message = typeof candidate?.message === "string" ? candidate.message : "closed";
  return /timeout/i.test(message) ? "wa_disconnect_timeout" : "wa_disconnect_closed";
}

function isRestartRequired(error: unknown): boolean {
  const candidate = error as { output?: { statusCode?: unknown } } | undefined;
  return candidate?.output?.statusCode === 515;
}

/** 配对成功的第一阶段会写入 me/account；registered 要在重连成功后才会变为 true。 */
function hasAuthorizedSession(creds: AuthenticationState["creds"]): boolean {
  return Boolean(creds.me?.id && creds.account);
}

function phoneFromJid(jid: string | null | undefined): string | null {
  const user = jid?.split("@")[0]?.split(":")[0] ?? "";
  return /^\d{8,15}$/.test(user) ? user : null;
}

/**
 * Baileys 建立 socket 是异步的；刚创建时 requestPairingCode 会因底层 WebSocket
 * 尚未打开而抛出 "Connection Closed"。只重试这一瞬态连接错误，其他 WA 拒绝
 * （例如号码未注册或被限流）必须原样失败，不能被掩盖或绕过。
 */
async function requestPairingCodeWhenReady(socket: WASocket, phone: string): Promise<string> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      return await socket.requestPairingCode(phone);
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      if (!/connection closed/i.test(message) || attempt === 29) throw error;
      await delay(250);
    }
  }
  throw lastError;
}

function loadAuth(raw: string | null): { creds: AuthenticationState["creds"]; keys: MemoryKeys } {
  if (!raw) return { creds: initAuthCreds(), keys: {} };
  const saved = decryptJson<StoredAuth>(raw);
  return JSON.parse(saved.serialized, BufferJSON.reviver) as { creds: AuthenticationState["creds"]; keys: MemoryKeys };
}

function makeState(value: { creds: AuthenticationState["creds"]; keys: MemoryKeys }, save: () => Promise<void>): AuthenticationState {
  const store: SignalKeyStore = {
    get: async (type, ids) => Object.fromEntries(ids.filter((id) => value.keys[type]?.[id] != null).map((id) => [id, value.keys[type][id]])) as never,
    set: async (data: SignalDataSet) => {
      for (const [type, entries] of Object.entries(data)) {
        if (!entries) continue;
        value.keys[type] ||= {};
        for (const [id, item] of Object.entries(entries)) {
          if (item == null) delete value.keys[type][id]; else value.keys[type][id] = item;
        }
      }
      await save();
    }
  };
  return { creds: value.creds, keys: store };
}

export class ProtocolBaileysManager {
  private readonly live = new Map<string, LiveSession>();
  // 只在内存中保存最新二维码，绝不写入数据库或日志。
  private readonly liveQr = new Map<string, string>();
  private readonly proxyAgent: HttpsProxyAgent<string> | undefined;

  constructor(private readonly prisma: PrismaClient) {
    // Node 的 HTTP_PROXY/HTTPS_PROXY 不会自动作用于 Baileys 的 ws 客户端；
    // 仅在显式设置 WA_PROXY_URL 时为 WhatsApp 连接注入代理。
    const proxyUrl = process.env.WA_PROXY_URL?.trim();
    this.proxyAgent = proxyUrl ? new HttpsProxyAgent(proxyUrl) : undefined;
  }

  /**
   * Baileys 在首次关联后会先要求以 515 重连；不同版本中 `open` 与
   * `creds.update(registered)` 的到达先后并不完全一致。两者任一确认
   * 已授权时都应收敛为在线，避免管理端长期停留在“配对中”。
   */
  private async markOnline(id: string): Promise<void> {
    await this.prisma.protocolAccount.update({
      where: { id },
      data: { status: "online", lastConnectedAt: new Date(), lastErrorCode: null }
    });
  }

  private async createSocket(auth: AuthenticationState): Promise<WASocket> {
    // WhatsApp Web 的协议版本会变化。优先使用 Baileys 获取的当前版本；
    // 外网暂时不可用时在 5 秒后回退到库内版本，不能阻塞管理端。
    const latest = await fetchLatestBaileysVersion({ signal: AbortSignal.timeout(5_000) }).catch(() => null);
    return makeWASocket({
      auth,
      syncFullHistory: false,
      agent: this.proxyAgent,
      fetchAgent: this.proxyAgent,
      ...(latest ? { version: latest.version } : {})
    });
  }

  async startPairing(tenantId: string, id: string): Promise<{ code: string } | null> {
    const row = await this.prisma.protocolAccount.findFirst({ where: { id, tenantId } });
    if (!row || row.status === "revoked") return null;
    const phone = decryptJson<{ phone: string }>(row.phoneEncrypted).phone;
    const restored = loadAuth(row.authEncrypted);
    const persist = async () => {
      const serialized = JSON.stringify({ creds: restored.creds, keys: restored.keys }, BufferJSON.replacer);
      await this.prisma.protocolAccount.update({ where: { id: row.id }, data: { authEncrypted: encryptJson({ serialized }) } });
    };
    const state = makeState(restored, persist);
    const socket = await this.createSocket(state);
    this.live.get(row.id)?.socket.end(undefined);
    this.live.set(row.id, { socket, state, keys: restored.keys });
    socket.ev.on("creds.update", (update) => {
      Object.assign(restored.creds, update);
      void persist();
      if (hasAuthorizedSession(restored.creds) && restored.creds.registered) void this.markOnline(row.id);
    });
    socket.ev.on("connection.update", (update) => {
      if (update.connection === "open") void this.markOnline(row.id);
      if (update.connection === "close") {
        // 新设备注册成功后，WhatsApp 会以 515 要求客户端携带刚保存的凭据重连。
        if (isRestartRequired(update.lastDisconnect?.error) && hasAuthorizedSession(restored.creds)) {
          void (async () => { await persist(); await delay(150); await this.resume(tenantId, row.id); })();
          return;
        }
        void this.prisma.protocolAccount.update({ where: { id: row.id }, data: { status: "offline" } });
      }
    });
    await this.prisma.protocolAccount.update({ where: { id: row.id }, data: { status: "pairing", lastErrorCode: null } });
    const code = await requestPairingCodeWhenReady(socket, phone.replace(/\D/g, ""));
    return { code };
  }

  /** 生成一次性扫码关联内容；二维码本身不落库、不写日志。 */
  async startQrPairing(tenantId: string, id: string): Promise<{ qr: string } | null> {
    const row = await this.prisma.protocolAccount.findFirst({ where: { id, tenantId } });
    if (!row || row.status === "revoked") return null;
    const expectedPhone = decryptJson<{ phone: string }>(row.phoneEncrypted).phone.replace(/\D/g, "");
    const restored = loadAuth(row.authEncrypted);
    // 失败/中断的首次配对会留下 me/account，但在真正打开连接前并不是可用会话。
    // 对从未上线的记录重新扫码时必须清空它，否则 Baileys 不会产生新的 QR。
    if (!row.lastConnectedAt || !hasAuthorizedSession(restored.creds)) {
      restored.creds = initAuthCreds();
      restored.keys = {};
    }
    const persist = async () => {
      const serialized = JSON.stringify({ creds: restored.creds, keys: restored.keys }, BufferJSON.replacer);
      await this.prisma.protocolAccount.update({ where: { id: row.id }, data: { authEncrypted: encryptJson({ serialized }) } });
    };
    const state = makeState(restored, persist);
    const socket = await this.createSocket(state);
    this.live.get(row.id)?.socket.end(undefined);
    this.liveQr.delete(row.id);
    this.live.set(row.id, { socket, state, keys: restored.keys });
    let scannedPhoneMismatch = false;
    socket.ev.on("creds.update", (update) => {
      Object.assign(restored.creds, update);
      const scannedPhone = phoneFromJid(restored.creds.me?.id);
      // QR 可以被任意 WhatsApp 主账号扫描；必须与创建记录时登记的号码一致。
      if (scannedPhone && scannedPhone !== expectedPhone) {
        scannedPhoneMismatch = true;
        void this.prisma.protocolAccount.update({ where: { id: row.id }, data: { status: "failed", lastErrorCode: "scanned_phone_mismatch", authEncrypted: null } });
        this.liveQr.delete(row.id);
        socket.end(new Error("scanned_phone_mismatch"));
        return;
      }
      void persist();
      if (hasAuthorizedSession(restored.creds) && restored.creds.registered) void this.markOnline(row.id);
    });
    socket.ev.on("connection.update", (update) => {
      if (scannedPhoneMismatch) return;
      if (update.qr) this.liveQr.set(row.id, update.qr);
      if (update.connection === "open") void this.markOnline(row.id);
      if (update.connection === "open" || update.connection === "close") this.liveQr.delete(row.id);
      if (update.connection === "close") {
        // QR 扫描成功后 515 是“用新会话重连”的指令，不是扫码失败。
        if (isRestartRequired(update.lastDisconnect?.error) && hasAuthorizedSession(restored.creds)) {
          void (async () => { await persist(); await delay(150); await this.resume(tenantId, row.id); })();
          return;
        }
        const paired = hasAuthorizedSession(restored.creds);
        void this.prisma.protocolAccount.update({ where: { id: row.id }, data: paired ? { status: "offline" } : { status: "failed", lastErrorCode: disconnectCode(update.lastDisconnect?.error) } });
      }
    });
    await this.prisma.protocolAccount.update({ where: { id: row.id }, data: { status: "pairing", lastErrorCode: null } });
    const qr = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("qr_generation_timeout")), 30_000);
      socket.ev.on("connection.update", (update) => {
        if (update.qr) {
          clearTimeout(timer);
          resolve(update.qr);
        }
        if (update.connection === "close") {
          clearTimeout(timer);
          reject(new Error("connection_closed_before_qr"));
        }
      });
    });
    return { qr };
  }

  async getCurrentQr(tenantId: string, id: string): Promise<string | null> {
    const row = await this.prisma.protocolAccount.findFirst({ where: { id, tenantId }, select: { id: true } });
    return row ? this.liveQr.get(id) ?? null : null;
  }

  /** 服务启动或桌面端选中协议号时恢复已有授权；不会生成新配对码。 */
  async resume(tenantId: string, id: string): Promise<boolean> {
    const row = await this.prisma.protocolAccount.findFirst({ where: { id, tenantId } });
    if (!row || row.status === "revoked" || !row.authEncrypted) return false;
    const restored = loadAuth(row.authEncrypted);
    if (!hasAuthorizedSession(restored.creds)) return false;
    const persist = async () => {
      const serialized = JSON.stringify({ creds: restored.creds, keys: restored.keys }, BufferJSON.replacer);
      await this.prisma.protocolAccount.update({ where: { id: row.id }, data: { authEncrypted: encryptJson({ serialized }) } });
    };
    const state = makeState(restored, persist);
    const socket = await this.createSocket(state);
    this.live.get(row.id)?.socket.end(undefined);
    this.live.set(row.id, { socket, state, keys: restored.keys });
    socket.ev.on("creds.update", (update) => {
      Object.assign(restored.creds, update);
      void persist();
      if (hasAuthorizedSession(restored.creds) && restored.creds.registered) void this.markOnline(row.id);
    });
    socket.ev.on("connection.update", (update) => {
      if (update.connection === "open") void this.markOnline(row.id);
      if (update.connection === "close") void this.prisma.protocolAccount.update({ where: { id: row.id }, data: { status: "offline" } });
    });
    // 不在发起恢复时预先写入 offline：socket 可能已在异步建连中触发 open，
    // 这条延迟写入会覆盖真实的 online 状态。状态只由 connection.update 决定。
    return true;
  }

  async resumeAll(): Promise<void> {
    // 未曾成功上线的旧配对残留不应在每次服务重启时自动抢占 WhatsApp 连接。
    const rows = await this.prisma.protocolAccount.findMany({ where: { authEncrypted: { not: null }, status: { not: "revoked" }, lastConnectedAt: { not: null } }, select: { id: true, tenantId: true } });
    await Promise.all(rows.map((row) => this.resume(row.tenantId, row.id).catch(() => false)));
  }

  async disconnect(tenantId: string, id: string): Promise<boolean> {
    const row = await this.prisma.protocolAccount.findFirst({ where: { id, tenantId } });
    if (!row) return false;
    this.live.get(id)?.socket.end(undefined);
    this.live.delete(id);
    await this.prisma.protocolAccount.update({ where: { id }, data: { status: "offline" } });
    return true;
  }
}
