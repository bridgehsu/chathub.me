/*
 * 管理端实时通道：连接 backend GET /realtime（WS）。
 * 接收 dlp.alert.created 等租户级事件。
 */
import { apiClient } from "./apiClient.js";

export interface AdminRealtimeEvent {
  event: string;
  data: Record<string, unknown>;
}

export interface AdminRealtimeHandle {
  close: () => void;
}

function wsUrl(): string | null {
  const token = apiClient.tokens.getAccess();
  if (!token) return null;
  const base = apiClient.baseUrl.replace(/^http/i, "ws");
  return `${base}/realtime?token=${encodeURIComponent(token)}`;
}

export function openAdminRealtime(
  onEvent: (e: AdminRealtimeEvent) => void,
  onStatus?: (s: "open" | "closed") => void
): AdminRealtimeHandle {
  let ws: WebSocket | null = null;
  let closedByUs = false;
  let retry = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const connect = () => {
    const url = wsUrl();
    if (!url) {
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
        onEvent(JSON.parse(ev.data as string) as AdminRealtimeEvent);
      } catch {
        /* ignore */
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
