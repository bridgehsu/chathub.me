import { apiClient } from "./apiClient.js";
import type { UpdateCheckResult } from "./types.js";
import type { ReleasePlatform } from "./updatesApi.js";

export interface UpdateSocketEvent {
  event: "update.check" | "update.changed";
  data: UpdateCheckResult;
}

export interface UpdateSocketHandle {
  close: () => void;
}

const POLL_FALLBACK_MS = 60_000;

function resolveHttpBaseUrl(): string {
  const base = apiClient.baseUrl.replace(/\/+$/, "");
  if (/^https?:\/\//i.test(base)) return base;
  if (typeof window !== "undefined") return `${window.location.origin}${base.startsWith("/") ? base : `/${base}`}`;
  return "http://127.0.0.1:4000";
}

function buildStreamUrl(platform: ReleasePlatform, currentVersion: string, channel = "stable"): string {
  const wsBase = resolveHttpBaseUrl().replace(/^http/i, "ws");
  const qs = new URLSearchParams({
    platform,
    current_version: currentVersion,
    channel
  });
  return `${wsBase}/updates/stream?${qs.toString()}`;
}

/**
 * 版本检测：优先 WebSocket 即时推送；连接不可用时降级为 REST 轮询（默认 60s）。
 */
export function openUpdateWatch(
  input: { platform: ReleasePlatform; currentVersion: string; channel?: string },
  onResult: (result: UpdateCheckResult) => void,
  onTransport?: (mode: "websocket" | "polling") => void
): UpdateSocketHandle {
  let closedByUs = false;
  let ws: WebSocket | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let retry = 0;

  const applyEvent = (ev: UpdateSocketEvent) => {
    if (ev.event === "update.check" || ev.event === "update.changed") {
      onResult(ev.data);
    }
  };

  const stopPolling = () => {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const startPolling = () => {
    if (pollTimer || closedByUs) return;
    onTransport?.("polling");
    void pollOnce();
    pollTimer = setInterval(() => {
      void pollOnce();
    }, POLL_FALLBACK_MS);
  };

  const pollOnce = async () => {
    try {
      const { checkForUpdates } = await import("./updatesApi.js");
      onResult(await checkForUpdates({
        platform: input.platform,
        currentVersion: input.currentVersion,
        channel: input.channel
      }));
    } catch {
      /* 轮询失败忽略，下次再试 */
    }
  };

  const connectWs = () => {
    if (closedByUs) return;
    try {
      ws = new WebSocket(buildStreamUrl(input.platform, input.currentVersion, input.channel));
    } catch {
      startPolling();
      return;
    }

    ws.onopen = () => {
      retry = 0;
      stopPolling();
      onTransport?.("websocket");
    };

    ws.onmessage = (ev) => {
      try {
        applyEvent(JSON.parse(ev.data as string) as UpdateSocketEvent);
      } catch {
        /* ignore */
      }
    };

    ws.onerror = () => {
      try {
        ws?.close();
      } catch {
        /* noop */
      }
    };

    ws.onclose = () => {
      ws = null;
      if (closedByUs) return;
      startPolling();
      retry += 1;
      const delay = Math.min(1000 * 2 ** (retry - 1), 30_000);
      reconnectTimer = setTimeout(connectWs, delay);
    };
  };

  connectWs();

  return {
    close() {
      closedByUs = true;
      stopPolling();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      try {
        ws?.close();
      } catch {
        /* noop */
      }
    }
  };
}
