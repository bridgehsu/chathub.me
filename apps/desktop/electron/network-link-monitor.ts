/**
 * 操作系统链路监测（与 DLP / 接管锁定完全独立）。
 * - 断开：立即判定 offline
 * - 恢复：防抖后再 online，避免 Wi-Fi 抖动误解锁
 */
import { net } from "electron";
import { networkInterfaces } from "os";

export type NetworkLinkStatus = {
  online: boolean;
  locked: boolean;
};

type LinkListener = (status: NetworkLinkStatus) => void;

const VIRTUAL_IFACE =
  /vethernet|hyper-v|vmware|virtualbox|vbox|docker|br-|veth|utun|awdl|llw|tailscale|clash|meta|loopback|lo\d*$/i;

const POLL_MS = 2000;
const UNLOCK_DEBOUNCE_MS = 1500;

let currentOnline = true;
let unlockTimer: ReturnType<typeof setTimeout> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let started = false;
const listeners = new Set<LinkListener>();

/** 是否存在非内部、非虚拟的网卡地址（拔线/关 Wi-Fi 后通常为空）。 */
export function hasPhysicalIfaceAddress(): boolean {
  const ifaces = networkInterfaces();
  for (const [name, list] of Object.entries(ifaces)) {
    if (!list?.length) continue;
    if (VIRTUAL_IFACE.test(name)) continue;
    if (list.some((entry) => !entry.internal)) return true;
  }
  return false;
}

export function computeNetworkLinkOnline(): boolean {
  try {
    if (typeof net.isOnline === "function" && !net.isOnline()) return false;
  } catch {
    /* ignore */
  }
  return hasPhysicalIfaceAddress();
}

function statusFromOnline(online: boolean): NetworkLinkStatus {
  return { online, locked: !online };
}

function notify(online: boolean): void {
  if (online === currentOnline) return;
  currentOnline = online;
  const st = statusFromOnline(currentOnline);
  for (const fn of listeners) {
    try {
      fn(st);
    } catch {
      /* ignore listener errors */
    }
  }
}

function clearUnlockTimer(): void {
  if (!unlockTimer) return;
  clearTimeout(unlockTimer);
  unlockTimer = null;
}

function evaluateLink(): void {
  const next = computeNetworkLinkOnline();
  if (!next) {
    clearUnlockTimer();
    notify(false);
    return;
  }
  if (currentOnline) return;
  if (unlockTimer) return;
  unlockTimer = setTimeout(() => {
    unlockTimer = null;
    if (computeNetworkLinkOnline()) notify(true);
  }, UNLOCK_DEBOUNCE_MS);
}

export function getNetworkLinkStatus(): NetworkLinkStatus {
  return statusFromOnline(currentOnline);
}

export function onNetworkLinkChange(fn: LinkListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function startNetworkLinkMonitor(): void {
  if (started) return;
  started = true;
  // 先写入真实状态，再强制推一次，保证启动即 offline 时 Renderer 能立刻收到
  currentOnline = computeNetworkLinkOnline();
  const st = statusFromOnline(currentOnline);
  for (const fn of listeners) {
    try {
      fn(st);
    } catch {
      /* ignore */
    }
  }
  pollTimer = setInterval(() => {
    evaluateLink();
  }, POLL_MS);
}

export function stopNetworkLinkMonitor(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  clearUnlockTimer();
  started = false;
}
