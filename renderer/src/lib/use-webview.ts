import { useCallback, useRef, useState } from 'react';
import type { Account } from '@/lib/chathub';
import { accountPartition, webviewKey } from '@/lib/chathub';
import { readPref, writePref } from '@/lib/storage';

// Electron <webview> 上用到的方法，dom-ready 之前调用会抛错
interface WebviewElement extends HTMLElement {
  canGoBack?: () => boolean;
  canGoForward?: () => boolean;
  goBack?: () => void;
  goForward?: () => void;
  reload?: () => void;
  stop?: () => void;
  loadURL?: (url: string) => Promise<void>;
  setZoomFactor?: (factor: number) => void;
}

export const ZOOM_LEVELS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

interface WebviewState {
  ready: boolean;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  error: string | null;
  crashed: boolean;
  zoom: number;
}

const INITIAL: WebviewState = {
  ready: false,
  loading: false,
  canGoBack: false,
  canGoForward: false,
  error: null,
  crashed: false,
  zoom: 1,
};

export const zoomKey = (account: Account) => `zoom:${accountPartition(account)}`;

function savedZoom(key: string) {
  const value = readPref(key, 1);
  return ZOOM_LEVELS.includes(value) ? value : 1;
}

interface Instance {
  el: WebviewElement;
  ready: boolean;
  zoom: number;
}

// 每个打开的标签对应一个常驻的 webview，这里集中管理它们的状态
export function useWebviews(active: Account | null) {
  const instances = useRef(new Map<string, Instance>());
  const [states, setStates] = useState<Record<string, WebviewState>>({});
  const [attempts, setAttempts] = useState<Record<string, number>>({});

  const instanceOf = (account: Account) => {
    const key = webviewKey(account);
    return `${key}:${attempts[key] ?? 0}`;
  };

  // 挂载 webview 并开始加载，返回卸载时的清理函数
  const attach = useCallback((instance: string, el: HTMLElement, partition: string, url: string) => {
    const view = el as WebviewElement;
    const entry: Instance = { el: view, ready: false, zoom: savedZoom(`zoom:${partition}`) };
    instances.current.set(instance, entry);

    const sync = (patch: Partial<WebviewState> = {}) => {
      const next: Partial<WebviewState> = {
        ...patch,
        ready: entry.ready,
        zoom: entry.zoom,
        canGoBack: entry.ready && !!view.canGoBack?.(),
        canGoForward: entry.ready && !!view.canGoForward?.(),
      };
      setStates((prev) => ({ ...prev, [instance]: { ...(prev[instance] ?? INITIAL), ...next } }));
    };
    sync();

    const handlers: Record<string, (e: Event) => void> = {
      'did-fail-load': (e) => {
        const { errorCode, errorDescription, isMainFrame } = e as Event & {
          errorCode: number;
          errorDescription: string;
          isMainFrame: boolean;
        };
        // -3 为主动中止，不算失败
        if (isMainFrame && errorCode !== -3) sync({ error: errorDescription || String(errorCode) });
      },
      // 后台页面崩溃时给出重试入口，避免切回来只看到空白
      'render-process-gone': (e) => {
        const reason = (e as Event & { details?: { reason?: string } }).details?.reason;
        if (reason === 'clean-exit') return;
        entry.ready = false;
        sync({ loading: false, crashed: true, error: `render-process-gone: ${reason ?? 'unknown'}` });
      },
      'dom-ready': () => {
        entry.ready = true;
        view.setZoomFactor?.(entry.zoom);
        sync();
      },
      'did-start-loading': () => sync({ loading: true, error: null, crashed: false }),
      'did-stop-loading': () => sync({ loading: false }),
      'did-navigate': () => sync(),
      'did-navigate-in-page': () => sync(),
    };
    for (const [name, fn] of Object.entries(handlers)) view.addEventListener(name, fn);

    // 以下属性必须先于 src 设置：后台不降速，登录态绑定到正确的独立会话
    if (!view.hasAttribute('partition')) {
      view.setAttribute('webpreferences', 'backgroundThrottling=no');
      view.setAttribute('partition', partition);
    }
    view.setAttribute('src', url);

    return () => {
      for (const [name, fn] of Object.entries(handlers)) view.removeEventListener(name, fn);
      instances.current.delete(instance);
      setStates((prev) => {
        const { [instance]: _removed, ...rest } = prev;
        return rest;
      });
    };
  }, []);

  const controllerFor = (account: Account | null) => {
    const instance = account ? instanceOf(account) : null;
    const state = (instance && states[instance]) || INITIAL;
    const { zoom } = state;
    const zoomIndex = ZOOM_LEVELS.indexOf(zoom);
    const view = () => (instance ? instances.current.get(instance)?.el : undefined);

    const setZoom = (value: number) => {
      if (!account || !instance) return;
      writePref(zoomKey(account), value === 1 ? undefined : value);
      const entry = instances.current.get(instance);
      if (!entry) return;
      entry.zoom = value;
      if (entry.ready) entry.el.setZoomFactor?.(value);
      setStates((prev) => ({ ...prev, [instance]: { ...(prev[instance] ?? INITIAL), zoom: value } }));
    };

    return {
      instance,
      retry: () => {
        if (!account) return;
        const key = webviewKey(account);
        setAttempts((prev) => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }));
      },
      ...state,
      setZoom,
      canZoomIn: zoomIndex < ZOOM_LEVELS.length - 1,
      canZoomOut: zoomIndex > 0,
      zoomIn: () => setZoom(ZOOM_LEVELS[Math.min(zoomIndex + 1, ZOOM_LEVELS.length - 1)]),
      zoomOut: () => setZoom(ZOOM_LEVELS[Math.max(zoomIndex - 1, 0)]),
      resetZoom: () => setZoom(1),
      goBack: () => view()?.goBack?.(),
      goForward: () => view()?.goForward?.(),
      reload: () => view()?.reload?.(),
      stop: () => view()?.stop?.(),
      goHome: () => {
        if (account) view()?.loadURL?.(account.platform_url)?.catch(() => {});
      },
    };
  };

  return { attach, controllerFor, active: controllerFor(active) };
}

export type WebviewManager = ReturnType<typeof useWebviews>;
export type WebviewController = WebviewManager['active'];
