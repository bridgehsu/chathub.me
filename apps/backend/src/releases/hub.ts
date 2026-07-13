/** 客户端版本推送 WS 连接注册表（单进程内存；多实例需换 pub/sub）。 */

export interface UpdateWatchConn {
  platform: string;
  channel: string;
  currentVersion: string;
  send: (payload: unknown) => void;
}

const connections = new Set<UpdateWatchConn>();

export function registerUpdateWatch(conn: UpdateWatchConn): void {
  connections.add(conn);
}

export function unregisterUpdateWatch(conn: UpdateWatchConn): void {
  connections.delete(conn);
}

/** 发布/回滚后通知同平台订阅者重新拉取判定。 */
export function notifyReleaseChanged(platform: string, channel = "stable"): void {
  const payload = { event: "update.changed", data: { platform, channel } };
  for (const conn of connections) {
    if (conn.platform !== platform) continue;
    if (conn.channel !== channel) continue;
    safeSend(conn, payload);
  }
}

function safeSend(conn: UpdateWatchConn, payload: unknown): void {
  try {
    conn.send(payload);
  } catch {
    /* 单连接失败忽略 */
  }
}

/** 仅测试用。 */
export function _resetUpdateHub(): void {
  connections.clear();
}
