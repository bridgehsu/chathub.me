import type { FastifyInstance } from "fastify";
import type { WebSocket } from "ws";
import { getPrisma } from "../common/db.js";
import { computeUpdateCheck, isValidSemver, normalizeReleasePlatform } from "./check.js";
import { registerUpdateWatch, unregisterUpdateWatch, type UpdateWatchConn } from "./hub.js";

const PUSH_INTERVAL_MS = 60_000;

/*
 * GET /updates/stream（WebSocket，免鉴权）
 * 查询参数：platform=mac_arm64|mac_x64|win_x64 & current_version=x.y.z & channel=stable（可选）
 * 推送：update.check（完整判定）、update.changed（后台发布/回滚触发）
 */
export async function updateStreamRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  app.get("/updates/stream", { websocket: true }, (socket: WebSocket, req) => {
    const q = req.query as { platform?: string; current_version?: string; channel?: string } | undefined;
    const platformRaw = q?.platform ?? "";
    const current = q?.current_version ?? "";
    const channel = q?.channel ?? "stable";
    const platform = normalizeReleasePlatform(platformRaw);

    if (!platform || !isValidSemver(current)) {
      socket.close(1008, "invalid_query");
      return;
    }

    let closed = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    let lastPayload = "";

    const pushCheck = async (event: "update.check" | "update.changed" = "update.check") => {
      if (closed) return;
      try {
        const data = await computeUpdateCheck(prisma, platform, current, channel);
        const frame = JSON.stringify({ event, data });
        if (event === "update.check" && frame === lastPayload) return;
        if (event === "update.check") lastPayload = frame;
        socket.send(frame);
      } catch {
        /* 忽略单次推送失败 */
      }
    };

    const conn: UpdateWatchConn = {
      platform,
      channel,
      currentVersion: current,
      send: (payload) => {
        if (closed) return;
        socket.send(JSON.stringify(payload));
        if (typeof payload === "object" && payload && (payload as { event?: string }).event === "update.changed") {
          void pushCheck("update.changed");
        }
      }
    };

    registerUpdateWatch(conn);
    void pushCheck("update.check");
    timer = setInterval(() => {
      void pushCheck("update.check");
    }, PUSH_INTERVAL_MS);

    socket.on("close", () => {
      closed = true;
      if (timer) clearInterval(timer);
      unregisterUpdateWatch(conn);
    });
  });
}
