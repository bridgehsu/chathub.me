import type { FastifyInstance } from "fastify";
import type { WebSocket } from "ws";
import { getPrisma } from "../common/db.js";
import { verifyAccess } from "../auth/tokens.js";
import { decryptJson } from "../common/utils/encryption.js";
import * as hub from "./hub.js";

/*
 * MVP15 内部 IM 实时通道 GET /realtime（WS）。
 * 鉴权：优先 Authorization: Bearer；浏览器无法设 header，故也接受 ?token= 查询参数。
 * 连接维护在线态（presence），并广播 im.presence；typing 受 SystemSetting `im.typing_enabled` 开关控制（默认关）。
 * 消息收发的 im.* 广播由 REST 路由在写库后经 hub 扇出（见 im/routes.ts）。
 */

async function readTypingEnabled(tenantId: string): Promise<boolean> {
  const prisma = getPrisma();
  const row = await prisma.systemSetting.findUnique({ where: { tenantId_key: { tenantId, key: "im.typing_enabled" } } });
  if (!row) return false;
  try {
    return !!decryptJson<{ enabled?: boolean }>(row.valueEncrypted).enabled;
  } catch {
    return false;
  }
}

export async function realtimeRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  app.get("/realtime", { websocket: true }, (socket: WebSocket, req) => {
    const q = req.query as { token?: string } | undefined;
    const header = req.headers.authorization;
    const token = q?.token ?? (header?.startsWith("Bearer ") ? header.slice(7) : undefined);
    let payload: { sub: string; tenant_id: string };
    try {
      if (!token) throw new Error("no_token");
      payload = verifyAccess(token);
    } catch {
      socket.close(1008, "unauthorized");
      return;
    }
    const userId = payload.sub;
    const tenantId = payload.tenant_id;
    const conn: hub.ImConn = { userId, tenantId, send: (p) => socket.send(JSON.stringify(p)) };

    const wasOnline = hub.isOnline(userId);
    hub.register(conn);
    void prisma.userPresence
      .upsert({ where: { userId }, create: { userId, tenantId, status: "online" }, update: { status: "online" } })
      .catch(() => {});
    if (!wasOnline) hub.sendToTenant(tenantId, "im.presence", { user_id: userId, status: "online" });
    socket.send(JSON.stringify({ event: "im.ready", data: { user_id: userId } }));

    socket.on("message", (raw: Buffer) => {
      void (async () => {
        let msg: { type?: string; conversation_id?: string } | null = null;
        try {
          msg = JSON.parse(raw.toString()) as { type?: string; conversation_id?: string };
        } catch {
          return;
        }
        if (msg?.type !== "im.typing" || typeof msg.conversation_id !== "string") return;
        if (!(await readTypingEnabled(tenantId))) return; // 开关关闭：忽略上行、不广播
        const mem = await prisma.imMembership.findUnique({
          where: { conversationId_userId: { conversationId: msg.conversation_id, userId } }
        });
        if (!mem || mem.leftAt) return;
        const others = (
          await prisma.imMembership.findMany({
            where: { conversationId: msg.conversation_id, leftAt: null, userId: { not: userId } },
            select: { userId: true }
          })
        ).map((m) => m.userId);
        hub.sendToUsers(others, "im.typing", { conversation_id: msg.conversation_id, user_id: userId });
      })();
    });

    socket.on("close", () => {
      hub.unregister(conn);
      if (!hub.isOnline(userId)) {
        void (async () => {
          // 桌面 WA 心跳仍在窗口内时保持 online，避免退出内聊后被误标离线。
          const cutoff = new Date(Date.now() - 90_000);
          const waAlive = await prisma.waLivePresence.findFirst({
            where: { userId, lastSeenAt: { gte: cutoff } },
            select: { id: true }
          });
          if (waAlive) {
            await prisma.userPresence
              .update({ where: { userId }, data: { status: "online" } })
              .catch(() => {});
            return;
          }
          await prisma.userPresence.update({ where: { userId }, data: { status: "offline" } }).catch(() => {});
          hub.sendToTenant(tenantId, "im.presence", { user_id: userId, status: "offline" });
        })().catch(() => {});
      }
    });
  });
}
