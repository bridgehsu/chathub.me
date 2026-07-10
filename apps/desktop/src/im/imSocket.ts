/*
 * 内部 IM 实时客户端：连 backend GET /realtime（WS）。
 * 鉴权：浏览器 WebSocket 不能设 header，故用 ?token=<access>（后端两者都接受）。
 * 断线自动重连（指数退避），重连时重取最新 access token。
 */
import { apiClient } from "../api/apiClient.js";

export interface ImSocketEvent {
  event: string;
  data: Record<string, unknown>;
}

export interface ImSocketHandle {
  sendTyping: (conversationId: string) => void;
  close: () => void;
}

function wsUrl(): string | null {
  const token = apiClient.tokens.getAccess();
  if (!token) return null;
  const base = apiClient.baseUrl.replace(/^http/i, "ws");
  return `${base}/realtime?token=${encodeURIComponent(token)}`;
}

/** 打开自动重连的 IM WS。onEvent 收所有 im.* 事件；onStatus 报连接态。 */
export function openImSocket(
  onEvent: (e: ImSocketEvent) => void,
  onStatus?: (s: "open" | "closed") => void
): ImSocketHandle {
  let ws: WebSocket | null = null;
  let closedByUs = false;
  let retry = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const connect = () => {
    const url = wsUrl();
    if (!url) {
      // 尚无 access token（刷新中）→ 稍后再试
      reconnectTimer = setTimeout(connect, 800);
      return;
    }
    ws = new WebSocket(url);
    ws.onopen = () => {
      retry = 0;
      onStatus?.("open");
    };
    ws.onmessage = (ev) => {
      try {
        onEvent(JSON.parse(ev.data as string) as ImSocketEvent);
      } catch {
        /* 忽略非 JSON 帧 */
      }
    };
    ws.onclose = () => {
      onStatus?.("closed");
      if (closedByUs) return;
      retry += 1;
      const delay = Math.min(500 * 2 ** (retry - 1), 8000);
      reconnectTimer = setTimeout(connect, delay);
    };
    ws.onerror = () => {
      try {
        ws?.close();
      } catch {
        /* noop */
      }
    };
  };

  connect();

  return {
    sendTyping(conversationId: string) {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "im.typing", conversation_id: conversationId }));
      }
    },
    close() {
      closedByUs = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      try {
        ws?.close();
      } catch {
        /* noop */
      }
    }
  };
}
