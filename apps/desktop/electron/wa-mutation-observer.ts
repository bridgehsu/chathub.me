import { ensureVRStore } from "./wa-visible-redaction.js";

/*
 * M3.7.3 — 可见脱敏 MutationObserver。
 * 监听 #main / #pane-side / body（覆盖 header / drawer-right / group / member / search / popover）子树变化，
 * debounce + throttle(rate-limit) 合并突发变更后回调 onMutate（由控制器做幂等增量脱敏）。
 * 句柄存于 window.__hxVR（注入间持久化），故后续注入可 stop/status。
 * 红线：observer 只触发"对可见 surface 重新脱敏"，绝不发送/插入/点击发送按钮。
 */

type ScanCallback = () => void;

export function startVisibleRedactionObserver(
  onMutate: ScanCallback,
  opts?: { debounceMs?: number; minIntervalMs?: number; roots?: string[] }
): boolean {
  if (typeof MutationObserver === "undefined") return false;
  const store = ensureVRStore();
  if (store.observer) return true; // 已运行（幂等）
  const debounceMs = (opts && opts.debounceMs) || 150;
  const minIntervalMs = (opts && opts.minIntervalMs) || 500;
  const rootSelectors = (opts && opts.roots) || ["#main", "#pane-side", "body"];
  const targets: Element[] = [];
  for (const s of rootSelectors) {
    const el = document.querySelector(s);
    if (el && targets.indexOf(el) < 0) targets.push(el);
  }
  if (!targets.length) return false;
  store.observerLastRun = 0;
  store.observerScheduled = false;
  const trigger = (): void => {
    if (store.observerScheduled) return; // batch merge：突发变更只排一次
    const now = Date.now();
    const since = now - (store.observerLastRun || 0);
    const wait = Math.max(debounceMs, minIntervalMs - since); // debounce + rate-limit
    store.observerScheduled = true;
    store.observerTimer = setTimeout(() => {
      store.observerScheduled = false;
      store.observerLastRun = Date.now();
      try { onMutate(); } catch { /* 控制器负责熔断/诊断 */ }
    }, wait > 0 ? wait : 0);
  };
  const obs = new MutationObserver(trigger);
  for (const t of targets) obs.observe(t, { childList: true, subtree: true, characterData: true });
  store.observer = obs;
  store.observerRoots = rootSelectors;
  return true;
}

export function stopVisibleRedactionObserver(): void {
  const store = ensureVRStore();
  if (store.observerTimer) { clearTimeout(store.observerTimer); store.observerTimer = null; }
  if (store.observer) { store.observer.disconnect(); store.observer = null; }
  store.observerScheduled = false;
}

export function isVisibleRedactionObserverRunning(): boolean {
  return !!ensureVRStore().observer;
}
