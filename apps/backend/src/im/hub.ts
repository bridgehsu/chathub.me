/*
 * 内部 IM 实时枢纽（进程内连接注册表 + 事件扇出）。
 * 单进程内存态；多实例部署时需换 Redis pub/sub 等（本轮单机）。
 * 事件负载与 API_CONTRACT_IM_DRAFT.md §4 一致：{ event: "im.*", data }。
 */

/** 一个已鉴权的 WS 连接。send 由 WS 路由注入（封装 socket.send(JSON)）。 */
export interface ImConn {
  userId: string;
  tenantId: string;
  send: (payload: unknown) => void;
}

const byUser = new Map<string, Set<ImConn>>();
const all = new Set<ImConn>();

export function register(conn: ImConn): void {
  all.add(conn);
  let set = byUser.get(conn.userId);
  if (!set) {
    set = new Set();
    byUser.set(conn.userId, set);
  }
  set.add(conn);
}

export function unregister(conn: ImConn): void {
  all.delete(conn);
  const set = byUser.get(conn.userId);
  if (set) {
    set.delete(conn);
    if (set.size === 0) byUser.delete(conn.userId);
  }
}

/** 该用户是否还有活跃连接（判定在线；用于 presence 去抖）。 */
export function isOnline(userId: string): boolean {
  return byUser.has(userId);
}

/** 发给指定用户集合（会话成员）。忽略不在线者。 */
export function sendToUsers(userIds: Iterable<string>, event: string, data: unknown): void {
  const payload = { event, data };
  for (const uid of userIds) {
    const set = byUser.get(uid);
    if (!set) continue;
    for (const c of set) safeSend(c, payload);
  }
}

/** 广播给同租户所有在线连接（如 presence 变更）。 */
export function sendToTenant(tenantId: string, event: string, data: unknown): void {
  const payload = { event, data };
  for (const c of all) {
    if (c.tenantId === tenantId) safeSend(c, payload);
  }
}

function safeSend(c: ImConn, payload: unknown): void {
  try {
    c.send(payload);
  } catch {
    // 单个连接发送失败不影响其他；断开会由 close 钩子清理。
  }
}

/** 仅测试用：清空注册表。 */
export function _resetHub(): void {
  byUser.clear();
  all.clear();
}
