/**
 * Telegram WebContentsView 生命周期（Phase 1–3）。
 * 与 WA 视图缓存隔离；归档 / 心跳 / 媒体译由 main 侧注入驱动。
 */
import { WebContentsView, type BrowserWindow, type Session, type WebContents } from "electron";
import * as path from "node:path";
import { telegramPlugin, isPlatformEnabled } from "./platforms";
import {
  applySessionPermissionPolicy,
  applySessionPortScanProtection,
  buildFingerprintRuntime,
  buildPrivacyApiInjection,
  buildWebRtcPolicyInjection,
  environmentUserAgent,
  fingerprintConfigDigest,
  type FingerprintRuntime
} from "./wa-fingerprint-policy.js";
import { TG_WIDE_LAYOUT_CSS, TG_WIDE_LAYOUT_JS } from "./tg-wide-layout";
import { TG_UI_PROBE_JS } from "./tg-adapter";
import { partitionTelegramLocalAuthReady } from "./partition-snapshot-tg.js";
import {
  buildTgApplyTranslationResultsInjection,
  buildTgCollectTranslationTargetsInjection,
  buildTgRestoreTranslationInjection,
  buildTgTranslationDomStatusInjection,
  buildTgConfigureBlockedTermsInjection,
  type TgTranslationApplyResult
} from "./tg-translation-dom";
import {
  buildTgSendGuardEnableInjection,
  buildTgSendGuardDisableInjection,
  buildTgOutboundConfigInjection,
  buildTgReadComposeInjection,
  buildTgSendTranslatedTextInjection,
  buildTgSendGuardStatusInjection,
  buildTgSendGuardDrainInjection,
  buildTgSendGuardPolicyInstallInjection
} from "./tg-send-guard";
import {
  buildTgRecentDlpEnableInjection,
  buildTgRecentDlpDisableInjection,
  buildTgRecentDlpUnlockInjection,
  buildTgRecentDlpStatusInjection,
  buildTgRecentDlpDrainInjection,
  buildTgRecentDlpDiagInjection,
  buildTgRecentDlpScanInjection
} from "./tg-recent-dlp";
import {
  buildTgAutoRedactionEnableInjection,
  buildTgAutoRedactionDisableInjection
} from "./tg-auto-redaction";
import {
  buildTgEnsureMediaButtonsInjection,
  buildTgDrainMediaTranslationRequestsInjection,
  buildTgMediaBusyInjection,
  buildTgApplyMediaResultsInjection,
  buildTgDrainMediaCancelsInjection,
  buildTgResetStuckMediaInjection,
  buildTgShowToastInjection
} from "./tg-media-translation";
import { buildTgSendTextInjection } from "./tg-text-send";
import { buildTgSendMediaInjection, type TgMaterialSendPayload } from "./tg-material-send";
import { buildTgSendVoiceNoteInjection, type TgVoiceNoteSendPayload } from "./tg-voice-send";
import {
  buildTelegramThemeInjection,
  getPreferredWebTheme,
  webThemeViewBackground,
  type HxWebTheme
} from "./web-theme";

export type TgEnvProxyConfig = {
  enabled: boolean;
  type: string;
  host: string;
  port: string;
  username: string;
  password: string;
};

type CachedTgView = {
  view: WebContentsView;
  partition: string;
  environmentHash: string;
  accountEnvId: string;
  createdAt: number;
  lastActivatedAt: number;
  lastLoadError: { code: number; desc: string } | null;
  fingerprintDigest: string;
  fingerprintRuntime: FingerprintRuntime | null;
  proxyConfigured: boolean;
  detachedFromHierarchy?: boolean;
  /** 最近一次探测到的登录态（用于状态展示/诊断） */
  sessionReady?: boolean;
  /** 布局策略版本；变更时硬刷以清掉 insertCSS 残留 */
  layoutEpoch?: string;
  /** 最近一次 insertCSS 的 key，便于替换而不是叠加 */
  layoutCssKey?: string;
  /** close() 前清理 loginWatch 等定时器，避免回调触达正在销毁的 WebContents */
  cleanup?: () => void;
  /** 销毁后置 true，所有原生访问点必须先检查 */
  dead?: boolean;
  /**
   * 此 view 是否已成功加载过一次有效 TG URL（did-finish-load + isTelegramDocumentUrl）。
   * false = 新建 view 尚未完成首次加载，openTelegramEnvironment 不立即 setVisible，
   * 让 React 占位符（"正在加载 Telegram Web…"）可见，避免首次加载期间显示黑色背景。
   * did-finish-load 成功后置 true，并由 restoreTelegramNativeView 露出视图。
   */
  hasLoadedOnce?: boolean;
};

/** 气泡保持；顶/底 inset；bubbles 仅 max-width（防虚拟列表丢气泡） */
const TG_LAYOUT_EPOCH = "bubbles-maxwidth-only-v10";







export type TgViewStatus = {
  state: string;
  urlHost: string;
  title: string;
  /** true=已登录（有聊天列表），false=未登录（二维码/登录页） */
  session_ready?: boolean;
  errorCode?: number;
  errorDesc?: string;
  proxyConfigured?: boolean;
  fingerprint_runtime?: FingerprintRuntime | null;
  platform: "telegram";
};

type Deps = {
  getMainWindow: () => BrowserWindow | null;
  diagLog: (action: string, extra?: Record<string, string | number | boolean>) => void;
  applySessionProxy: (ses: Session, proxy: TgEnvProxyConfig | null) => Promise<boolean>;
  getSendGuardPolicyRules?: () => import("./wa-send-guard.js").SendGuardPolicyRule[];
  getAuditContext?: () => {
    user_id?: string;
    role?: string;
    tenant_id?: string;
    account_env_id?: string;
  };
  ensureTgSafetyDrains?: () => void;
};

const cachedTgViews = new Map<string, CachedTgView>();
const inflightTgCreates = new Map<string, Promise<CachedTgView | null>>();
let tgView: WebContentsView | null = null;
/** 隐藏/销毁后递增；与 WA waBoundsEpoch 同目的，丢弃迟到的 bounds IPC */
let tgBoundsEpoch = 0;
/** 渲染进程最近一次有效区域（hide 会写成 -10000，show 时需恢复） */
let lastGoodTgBounds: { x: number; y: number; width: number; height: number } | null = null;
/** 隐藏态收到的正尺寸 bounds（setVisible(true) 前到达时暂存，避免抽屉关闭后白屏） */
let pendingTgBounds: { x: number; y: number; width: number; height: number } | null = null;
/** 渲染进程最近一次期望可见性（抽屉/弹层会请求 false） */
let tgViewDesiredVisible = false;
/** TTS 发送期间强制露出 TG，避免弹层 setVisible(false) 打断 sendFile */
let tgTtsSendForceVisible = false;

/** 与 WA sendGuardDesired 同模式：登录/重载后自动重注入 译发 */
let tgSafetyDesired: {
  enabled: boolean;
  target_lang: string;
  source_lang: string;
} = { enabled: false, target_lang: "en", source_lang: "auto" };

export function setTgSafetyDesired(opts: {
  enabled: boolean;
  target_lang?: string;
  source_lang?: string;
}): void {
  tgSafetyDesired.enabled = opts.enabled;
  if (typeof opts.target_lang === "string" && opts.target_lang.trim()) {
    tgSafetyDesired.target_lang = opts.target_lang.trim();
  }
  if (typeof opts.source_lang === "string" && opts.source_lang.trim()) {
    tgSafetyDesired.source_lang = opts.source_lang.trim();
  }
}

export function getTgSafetyDesired(): typeof tgSafetyDesired {
  return { ...tgSafetyDesired };
}
let currentTgEnvironmentHash: string | null = null;
let currentTgAccountEnvId: string | null = null;
let statusListener: ((status: TgViewStatus) => void) | null = null;

function isTelegramDocumentUrl(url: string): boolean {
  try {
    const u = new URL(url);
    // 兼容 web.telegram.org/k/ 和 /a/（Telegram 内部会硬跳）
    return (
      u.protocol === "https:" &&
      /(^|\.)(telegram\.org|web\.telegram\.org)$/i.test(u.hostname)
    );
  } catch {
    return false;
  }
}

function setCurrentTgView(entry: CachedTgView | null): void {
  tgView = entry?.view ?? null;
  currentTgEnvironmentHash = entry?.environmentHash ?? null;
  currentTgAccountEnvId = entry?.accountEnvId ?? null;
}

/** 当前指针仍指向缓存内存活视图时才可碰 setBounds/setVisible（防 close 后 use-after-free）。 */
function isCurrentTgViewLive(): boolean {
  if (!tgView || !currentTgEnvironmentHash) return false;
  const entry = cachedTgViews.get(currentTgEnvironmentHash);
  if (!entry || entry.dead || entry.view !== tgView) return false;
  try {
    return !entry.view.webContents.isDestroyed();
  } catch {
    return false;
  }
}

/** 安全探测 entry 是否仍可碰 webContents（销毁中访问会抛 / 原生崩溃）。 */
function isTgEntryLive(entry: CachedTgView | null | undefined): boolean {
  if (!entry || entry.dead || !entry.view) return false;
  try {
    return !entry.view.webContents.isDestroyed();
  } catch {
    return false;
  }
}

/** 取存活 WebContents；失败返回 null（绝不抛）。 */
function safeTgEntryWebContents(entry: CachedTgView | null | undefined): WebContents | null {
  if (!isTgEntryLive(entry)) return null;
  try {
    return entry!.view.webContents;
  } catch {
    return null;
  }
}

function safeTgViewSetVisible(view: WebContentsView | null | undefined, visible: boolean): void {
  if (!view) return;
  try {
    if (view.webContents.isDestroyed()) return;
    view.setVisible(visible);
  } catch {
    /* ignore — native teardown 可能已开始 */
  }
}

function safeTgViewSetBounds(
  view: WebContentsView,
  bounds: { x: number; y: number; width: number; height: number }
): void {
  try {
    if (view.webContents.isDestroyed()) return;
    view.setBounds(bounds);
  } catch {
    /* ignore */
  }
}

function hideCachedTgView(entry: CachedTgView): void {
  safeTgViewSetVisible(entry.view, false);
  safeTgViewSetBounds(entry.view, { x: -10000, y: -10000, width: 0, height: 0 });
  const win = depsRef?.getMainWindow();
  if (process.platform === "darwin" && win && !win.isDestroyed()) {
    try {
      win.contentView.removeChildView(entry.view);
      entry.detachedFromHierarchy = true;
    } catch {
      entry.detachedFromHierarchy = true;
    }
  }
}

/**
 * 对齐 destroyCachedWaView：先摘缓存/清当前指针，再 hide → removeChild → stop/close。
 * 禁止先 close() 再留给 IPC 去碰残留 tgView（会导致主进程 SIGSEGV）。
 */
function destroyCachedTgView(entry: CachedTgView, opts?: { crashed?: boolean }): void {
  tgBoundsEpoch += 1;
  entry.dead = true; // 标记死亡：所有后续 isTgEntryLive / safeTgEntryWebContents 直接 false
  if (cachedTgViews.get(entry.environmentHash) === entry) {
    cachedTgViews.delete(entry.environmentHash);
  }
  entry.cleanup?.();
  entry.cleanup = undefined;
  const wasCurrent = tgView === entry.view || currentTgEnvironmentHash === entry.environmentHash;
  if (wasCurrent) {
    tgView = null;
    currentTgEnvironmentHash = null;
    currentTgAccountEnvId = null;
  }
  // render-process-gone 后尽量少碰 setBounds/setVisible，只卸层级
  if (!opts?.crashed) hideCachedTgView(entry);
  const win = depsRef?.getMainWindow();
  if (win && !win.isDestroyed()) {
    try {
      win.contentView.removeChildView(entry.view);
    } catch {
      /* ignore */
    }
  }
  entry.detachedFromHierarchy = true;
  try {
    const wc = safeTgEntryWebContents(entry);
    if (wc) {
      if (!opts?.crashed) wc.stop();
      wc.close({ waitForBeforeUnload: false });
    }
  } catch {
    /* ignore */
  }
}

function attachCachedTgView(entry: CachedTgView): void {
  const win = depsRef?.getMainWindow();
  if (!win || win.isDestroyed()) return;
  try {
    const attached = win.contentView.children.includes(entry.view);
    if (!attached) win.contentView.addChildView(entry.view);
    entry.detachedFromHierarchy = false;
  } catch {
    /* ignore */
  }
}

function resolveTgViewState(entry: CachedTgView, wc: WebContents): string {
  if (entry.lastLoadError) return "error";
  if (wc.isLoading()) return "loading";
  const url = wc.getURL();
  if (!isTelegramDocumentUrl(url)) return "error";
  return "loaded";
}

function buildStatus(entry: CachedTgView | null, sessionReady?: boolean): TgViewStatus {
  const wc = safeTgEntryWebContents(entry);
  if (!wc) {
    return { state: "disabled", urlHost: "", title: "", platform: "telegram" };
  }
  const state = resolveTgViewState(entry!, wc);
  let urlHost = "";
  try {
    urlHost = new URL(wc.getURL() || telegramPlugin.url).host;
  } catch {
    urlHost = "";
  }
  return {
    state,
    urlHost,
    title: wc.getTitle() || "",
    session_ready: sessionReady ?? entry?.sessionReady,
    errorCode: entry?.lastLoadError?.code,
    errorDesc: entry?.lastLoadError?.desc,
    proxyConfigured: entry?.proxyConfigured,
    fingerprint_runtime: entry?.fingerprintRuntime,
    platform: "telegram"
  };
}

function sendTgStatus(state?: string): void {
  const entry = currentTgEnvironmentHash ? cachedTgViews.get(currentTgEnvironmentHash) ?? null : null;
  const status = buildStatus(entry);
  if (state) status.state = state;
  statusListener?.(status);
}

let depsRef: Deps | null = null;

export function initTelegramViewModule(deps: Deps): void {
  depsRef = deps;
}

export function onTelegramStatus(listener: (status: TgViewStatus) => void): void {
  statusListener = listener;
}

export function isTelegramEnabled(): boolean {
  return isPlatformEnabled(telegramPlugin);
}

/**
 * Partition 仅认本机绑定名 `partition_persist_key`（hx-telegram-<32hex>）。
 * 与 WA 对齐：不再用 tenant|user|env 哈希推导分区。
 */
export function normalizeTelegramEnvironmentPayload(payload: unknown): {
  partition: string;
  environmentHash: string;
  accountEnvId: string;
  fingerprint?: Record<string, unknown>;
  proxy?: TgEnvProxyConfig;
} | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  const tenantId = typeof p.tenant_id === "string" ? p.tenant_id.trim() : "";
  const userId = typeof p.user_id === "string" ? p.user_id.trim() : "";
  const accountEnvId =
    typeof p.account_env_id === "string" && p.account_env_id.trim() ? p.account_env_id.trim() : "default";
  if (!tenantId || !userId) return null;

  const persistKeyRaw =
    typeof p.partition_persist_key === "string" ? p.partition_persist_key.trim() : "";
  if (!persistKeyRaw) return null;
  const name = persistKeyRaw.startsWith("persist:")
    ? persistKeyRaw.slice("persist:".length)
    : persistKeyRaw;
  if (!name) return null;

  const environmentHash = name.startsWith("hx-telegram-")
    ? name.slice("hx-telegram-".length)
    : name.startsWith("hx-whatsapp-")
      ? name.slice("hx-whatsapp-".length)
      : name;

  const proxyRaw = p.proxy && typeof p.proxy === "object" ? (p.proxy as Record<string, unknown>) : null;
  const proxy: TgEnvProxyConfig | undefined = proxyRaw
    ? {
      enabled: proxyRaw.enabled === true,
      type: typeof proxyRaw.type === "string" ? proxyRaw.type : "http",
      host: typeof proxyRaw.host === "string" ? proxyRaw.host : "",
      port: typeof proxyRaw.port === "string" ? proxyRaw.port : "",
      username: typeof proxyRaw.username === "string" ? proxyRaw.username : "",
      password: typeof proxyRaw.password === "string" ? proxyRaw.password : ""
    }
    : undefined;
  return {
    partition: `persist:${name}`,
    environmentHash: environmentHash || name,
    accountEnvId,
    fingerprint: p.fingerprint && typeof p.fingerprint === "object" ? (p.fingerprint as Record<string, unknown>) : undefined,
    proxy
  };
}

/** 将外壳主题同步到全部已缓存 TG Web 视图（含底色）。 */
export function applyTelegramWebTheme(theme: HxWebTheme = getPreferredWebTheme()): void {
  const bg = webThemeViewBackground(theme);
  const js = buildTelegramThemeInjection(theme);
  for (const entry of cachedTgViews.values()) {
    const view = entry.view;
    const wc = view?.webContents;
    if (!wc || wc.isDestroyed()) continue;
    try {
      view.setBackgroundColor(bg);
    } catch {
      /* ignore */
    }
    void wc.executeJavaScript(js, true).catch(() => undefined);
  }
  // 主题注入可能触发 TG reload；立刻按期望可见性把视图挂回，避免白屏占位。
  restoreTelegramNativeView("theme_apply");
}

/** 仍存活的 TG WebContentsView（定时上传用）。 */
export function listCachedTelegramEnvironments(): Array<{
  account_env_id: string;
  partition: string;
  environment_hash: string;
}> {
  return [...cachedTgViews.values()]
    .filter((e) => e.view && !e.view.webContents.isDestroyed())
    .map((e) => ({
      account_env_id: e.accountEnvId,
      partition: e.partition.replace(/^persist:/, ""),
      environment_hash: e.environmentHash
    }));
}

export function findCachedTelegramByAccountEnvId(accountEnvId: string): CachedTgView | undefined {
  const id = accountEnvId.trim();
  if (!id) return undefined;
  return [...cachedTgViews.values()].find((e) => e.accountEnvId === id);
}

export function findCachedTelegramByPartition(partition: string): CachedTgView | undefined {
  const norm = partition.startsWith("persist:") ? partition : `persist:${partition}`;
  return [...cachedTgViews.values()].find((e) => e.partition === norm);
}

export function getCachedTelegramByEnvironmentHash(environmentHash: string): CachedTgView | undefined {
  return cachedTgViews.get(environmentHash);
}

/** 导入前销毁占用同 partition 的 TG 视图。 */
export function destroyTelegramViewsForImport(opts: {
  environmentHash?: string;
  partition?: string;
  accountEnvId?: string;
}): boolean {
  let destroyed = false;
  const partition = opts.partition?.startsWith("persist:")
    ? opts.partition
    : opts.partition
      ? `persist:${opts.partition}`
      : undefined;
  for (const entry of [...cachedTgViews.values()]) {
    const match =
      (opts.environmentHash && entry.environmentHash === opts.environmentHash) ||
      (partition && entry.partition === partition) ||
      (opts.accountEnvId && entry.accountEnvId === opts.accountEnvId);
    if (!match) continue;
    destroyCachedTgView(entry);
    destroyed = true;
  }
  return destroyed;
}

async function createTelegramView(
  partition: string,
  environmentHash: string,
  accountEnvId: string,
  fingerprint?: Record<string, unknown>,
  proxy?: TgEnvProxyConfig
): Promise<CachedTgView | null> {
  if (!isTelegramEnabled() || !depsRef) return null;
  const win = depsRef.getMainWindow();
  if (!win || win.isDestroyed()) return null;

  const existing = cachedTgViews.get(environmentHash);
  if (existing) return existing;
  const inflight = inflightTgCreates.get(environmentHash);
  if (inflight) return inflight;

  const createPromise = (async (): Promise<CachedTgView | null> => {
    const raced = cachedTgViews.get(environmentHash);
    if (raced) return raced;

    // 对齐 WA：用 webPreferences.partition 建视图，避免先 session.fromPartition()
    // 缓存空/旧 Session，随后把刚导入的 IndexedDB 登录态冲掉。
    const ua = environmentUserAgent(fingerprint ?? null);
    const digest = fingerprintConfigDigest(fingerprint);
    const runtime = buildFingerprintRuntime({
      partitionHash: environmentHash,
      fingerprint,
      uaApplied: ua,
      rebuildRequired: false
    });
    const again = cachedTgViews.get(environmentHash);
    if (again) return again;

    const view = new WebContentsView({
      webPreferences: {
        partition,
        preload: path.join(__dirname, telegramPlugin.preloadFileName),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true
      }
    });
    const ses = view.webContents.session;
    ses.setUserAgent(ua);
    applySessionPermissionPolicy(ses, fingerprint);
    applySessionPortScanProtection(ses, fingerprint);
    const proxyConfigured = await depsRef!.applySessionProxy(ses, proxy ?? null);

    const entry: CachedTgView = {
      view,
      partition,
      environmentHash,
      accountEnvId,
      createdAt: Date.now(),
      lastActivatedAt: 0,
      lastLoadError: null,
      fingerprintDigest: digest,
      fingerprintRuntime: runtime,
      proxyConfigured,
      // 创建时即标记，避免 openTelegramEnvironment 再 hard loadURL 打断首屏读登录态。
      layoutEpoch: TG_LAYOUT_EPOCH
    };
    const stale = cachedTgViews.get(environmentHash);
    if (stale && stale.view !== view) {
      destroyTelegramViewsForImport({ environmentHash });
    }
    cachedTgViews.set(environmentHash, entry);
    win.contentView.addChildView(view);
    // 初始 bounds 用缓存的有效区域（重建场景），避免 0x0 白屏窗口期；
    // 没有缓存则用主窗口内容区兜底，随后渲染层 syncNativeBounds 会精确校准。
    const initialBounds =
      lastGoodTgBounds && lastGoodTgBounds.width >= 32 && lastGoodTgBounds.height >= 32
        ? { ...lastGoodTgBounds }
        : (() => {
            try {
              const [w, h] = win.getContentSize();
              return { x: 0, y: 0, width: Math.max(0, w), height: Math.max(0, h) };
            } catch {
              return { x: 0, y: 0, width: 0, height: 0 };
            }
          })();
    view.setBounds(initialBounds);
    view.setVisible(false);
    try {
      view.setBackgroundColor(webThemeViewBackground(getPreferredWebTheme()));
    } catch {
      /* ignore */
    }

    const wc = view.webContents;
    // 拒绝弹窗，避免多窗口泄漏（与 WA 同策略）
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    const webrtcInjection = buildWebRtcPolicyInjection(runtime.webrtc_policy);
    const privacyInjection = buildPrivacyApiInjection(fingerprint ?? null);
    const injectFingerprintPolicies = (): void => {
      if (wc.isDestroyed()) return;
      void wc.executeJavaScript(webrtcInjection, true).catch(() => undefined);
      void wc.executeJavaScript(privacyInjection, true).catch(() => undefined);
    };
    wc.on("did-start-navigation", (_e, _url, _isInPlace, isMainFrame) => {
      if (isMainFrame) injectFingerprintPolicies();
    });
    wc.on("dom-ready", () => {
      injectFingerprintPolicies();
    });

    const sendCurrentStatus = (state: string): void => {
      if (currentTgEnvironmentHash === environmentHash) sendTgStatus(state);
    };

    wc.on("did-start-loading", () => {
      entry.lastLoadError = null;
      // 导航期间 Chromium 会把视图刷成默认白色；重设底色，避免 reload 时白屏闪烁
      try {
        view.setBackgroundColor(webThemeViewBackground(getPreferredWebTheme()));
      } catch {
        /* ignore */
      }
      sendCurrentStatus("loading");
    });
    let loginWatchTimer: ReturnType<typeof setInterval> | null = null;
    const clearLoginWatch = (): void => {
      if (loginWatchTimer) {
        clearInterval(loginWatchTimer);
        loginWatchTimer = null;
      }
    };
    // destroyCachedTgView 在 close() 前调用，防止 loginWatchTimer 回调触达已销毁 WebContents。
    entry.cleanup = clearLoginWatch;
    const enablePostLoginSafetyIfNeeded = async (reason: string): Promise<void> => {
      if (currentTgEnvironmentHash !== environmentHash || wc.isDestroyed()) return;
      const ctx = depsRef?.getAuditContext?.();
      const policyRules = depsRef?.getSendGuardPolicyRules?.();
      const safetyOpts = {
        target_lang: tgSafetyDesired.target_lang,
        source_lang: tgSafetyDesired.source_lang,
        ctx,
        policyRules
      };
      if (!tgSafetyDesired.enabled) {
        // 未由渲染层显式 enable 时，仍至少装一次默认 译发（登录后）
        try {
          await tgEnablePostLoginSafety(safetyOpts);
          tgSafetyDesired.enabled = true;
          depsRef?.ensureTgSafetyDrains?.();
          depsRef?.diagLog("tg_post_login_safety_enabled", { reason, no_chat_text_logged: true });
        } catch (e) {
          depsRef?.diagLog("tg_post_login_safety_error", {
            reason,
            error: String(e).slice(0, 120),
            no_chat_text_logged: true
          });
        }
        return;
      }
      try {
        await tgEnablePostLoginSafety(safetyOpts);
        depsRef?.ensureTgSafetyDrains?.();
        depsRef?.diagLog("tg_post_login_safety_reenabled", { reason, no_chat_text_logged: true });
      } catch (e) {
        depsRef?.diagLog("tg_post_login_safety_error", {
          reason,
          error: String(e).slice(0, 120),
          no_chat_text_logged: true
        });
      }
    };
    const scheduleLoginWatch = (): void => {
      clearLoginWatch();
      let ticks = 0;
      loginWatchTimer = setInterval(() => {
        ticks += 1;
        if (wc.isDestroyed() || ticks > 180) {
          clearLoginWatch();
          return;
        }
        void wc.executeJavaScript(TG_UI_PROBE_JS, true).then(async (probe: unknown) => {
          const p = probe && typeof probe === "object" ? (probe as Record<string, unknown>) : {};
          if (!p.sessionReady) return;
          clearLoginWatch();
          depsRef?.diagLog("tg_login_completed_enable_safety", {
            tick: ticks,
            hasChatlist: Boolean(p.hasChatlist),
            hasBubbles: Boolean(p.hasBubbles),
            no_chat_text_logged: true
          });
          await enablePostLoginSafetyIfNeeded("login_watch");
        }).catch(() => undefined);
      }, 2000);
    };

    wc.on("did-finish-load", () => {
      const url = wc.getURL();
      if (!isTelegramDocumentUrl(url)) {
        if (!entry.lastLoadError) entry.lastLoadError = { code: -2, desc: "ERR_FAILED" };
        sendCurrentStatus("error");
        return;
      }
      entry.lastLoadError = null;
      // 首次成功加载后标记：openTelegramEnvironment 对新 view 不立即 setVisible，
      // 由此处的 restoreTelegramNativeView 完成首次露出，避免加载期显示黑色背景。
      entry.hasLoadedOnce = true;
      sendCurrentStatus("loaded");
      void applyTgWideLayout(wc);
      void wc
        .executeJavaScript(buildTelegramThemeInjection(getPreferredWebTheme()), true)
        .catch(() => undefined);
      // 主题切换触发的 reload，以及首次加载完成：按期望可见性恢复原生层。
      if (currentTgEnvironmentHash === environmentHash) {
        restoreTelegramNativeView("tg_did_finish_load");
      }
      void wc.executeJavaScript(TG_UI_PROBE_JS, true).then(async (probe: unknown) => {
        const p = probe && typeof probe === "object" ? (probe as Record<string, unknown>) : {};
        entry.sessionReady = Boolean(p.sessionReady);
    entry.sessionReady = Boolean(p.sessionReady);
    depsRef?.diagLog("tg_ui_probe", {
      loginLikely: Boolean(p.loginLikely),
      sessionReady: Boolean(p.sessionReady),
      hasChatlist: Boolean(p.hasChatlist),
      hasBubbles: Boolean(p.hasBubbles),
      hasQr: Boolean(p.hasQr),
      no_chat_text_logged: true
    });
        if (p.sessionReady && currentTgEnvironmentHash === environmentHash) {
          await enablePostLoginSafetyIfNeeded("did_finish_load");
        } else {
          scheduleLoginWatch();
        }
        // 登录页也要刷新状态（扫码页正常显示）
        if (currentTgEnvironmentHash === environmentHash) sendCurrentStatus("loaded");
      }).catch(() => {
        scheduleLoginWatch();
      });
    });
    wc.on("did-fail-load", (_e, code, desc, _url, isMainFrame) => {
      if (!isMainFrame || code === -3) return;
      entry.lastLoadError = { code, desc };
      depsRef?.diagLog("tg_load_failed", { code, desc });
      sendCurrentStatus("error");
    });
    wc.on("render-process-gone", (_e, details) => {
      depsRef?.diagLog("tg_render_gone", {
        reason: details.reason,
        exit_code: typeof details.exitCode === "number" ? details.exitCode : -1,
        no_chat_text_logged: true
      });
      const wasCurrent = currentTgEnvironmentHash === environmentHash || tgView === view;
      const live = cachedTgViews.get(environmentHash);
      if (live && live.view === view) destroyCachedTgView(live, { crashed: true });
      else if (wasCurrent) setCurrentTgView(null);
      if (wasCurrent) {
        // 明确告诉渲染层：视图已毁，需 openEnvironment 重建（reload 不够）
        sendTgStatus("crashed");
      }
    });
    wc.on("page-title-updated", () => {
      if (currentTgEnvironmentHash !== environmentHash) return;
      sendTgStatus(resolveTgViewState(entry, wc));
    });

    wc.setUserAgent(ua);
    void wc.loadURL(telegramPlugin.url);
    depsRef?.diagLog("tg_view_created", {
      environment_hash: environmentHash,
      fingerprint_digest: digest,
      no_chat_text_logged: true
    });
    return entry;
  })();

  inflightTgCreates.set(environmentHash, createPromise);
  try {
    return await createPromise;
  } finally {
    inflightTgCreates.delete(environmentHash);
  }
}

export async function openTelegramEnvironment(payload: unknown): Promise<{ ok: boolean; error?: string }> {
  if (!isTelegramEnabled()) return { ok: false, error: "telegram_disabled" };
  const env = normalizeTelegramEnvironmentPayload(payload);
  if (!env) return { ok: false, error: "invalid_environment" };

  // 隐藏其它 TG 缓存视图
  for (const [hash, entry] of cachedTgViews) {
    if (hash !== env.environmentHash) hideCachedTgView(entry);
  }

  let entry = cachedTgViews.get(env.environmentHash) ?? null;
  // 已销毁的旧视图必须重建（render-process-gone 后 cache 仍可能有残留）
  if (entry && !isTgEntryLive(entry)) {
    destroyCachedTgView(entry);
    entry = null;
  }
  const nextDigest = fingerprintConfigDigest(env.fingerprint);
  if (entry && entry.fingerprintDigest !== nextDigest) {
    // open 路径：本机已有 TG auth_key 时默认保留；故意改指纹走重建 API。
    if (partitionTelegramLocalAuthReady(env.partition)) {
      entry.accountEnvId = env.accountEnvId;
    } else {
      destroyTelegramViewsForImport({ environmentHash: env.environmentHash });
      entry = null;
    }
  }
  if (!entry) {
    entry = await createTelegramView(
      env.partition,
      env.environmentHash,
      env.accountEnvId,
      env.fingerprint,
      env.proxy
    );
  }
  if (!entry) return { ok: false, error: "create_failed" };

  attachCachedTgView(entry);
  setCurrentTgView(entry);
  entry.lastActivatedAt = Date.now();
  entry.accountEnvId = env.accountEnvId;
  // 打开/重建即视为「当前需要可见」：直接用缓存 bounds 或 pending 恢复，避免还停在 -10000
  const wantBounds = pendingTgBounds || lastGoodTgBounds;
  pendingTgBounds = null;
  tgViewDesiredVisible = true;
  try {
    if (wantBounds) {
      safeTgViewSetBounds(entry.view, wantBounds);
      lastGoodTgBounds = { ...wantBounds };
    }
    // 已成功加载过的 view（会话切换/主题重建）立即露出；
    // 首次加载中的新 view（恢复协议号/首次打开）保持隐藏，等 did-finish-load →
    // restoreTelegramNativeView 露出，期间 React 占位符"正在加载 Telegram Web…"可见。
    if (entry.hasLoadedOnce) {
      safeTgViewSetVisible(entry.view, true);
    }
  } catch {
    /* ignore */
  }
  try {
    const wc = safeTgEntryWebContents(entry);
    if (wc) {
      // 布局策略变更时硬刷，清掉历次 insertCSS（宽屏残留会导致无顶栏/无气泡）
      if (entry.layoutEpoch !== TG_LAYOUT_EPOCH) {
        entry.layoutEpoch = TG_LAYOUT_EPOCH;
        void wc.loadURL(telegramPlugin.url);
      } else {
        void applyTgWideLayout(wc);
      }
    }
  } catch {
    /* ignore */
  }
  const statusWc = safeTgEntryWebContents(entry);
  if (statusWc) {
    sendTgStatus(resolveTgViewState(entry, statusWc));
  } else {
    // 视图创建后立刻又销毁：明确 crashed，让渲染层走自动重建
    sendTgStatus("crashed");
  }
  return { ok: true };
}

export function setTelegramBounds(
  bounds: { x: number; y: number; width: number; height: number },
  opts?: { epoch?: number | null }
): { ok: boolean } {
  if (opts?.epoch != null && opts.epoch !== tgBoundsEpoch) return { ok: false };
  const offscreen =
    bounds.x <= -1000 || bounds.y <= -1000 || bounds.width < 32 || bounds.height < 32;

  // 隐藏态：正尺寸先记住，等 setVisible(true) 再上屏（避免 IPC 顺序导致 bounds 被丢弃后永远停在 -10000）
  if (!tgViewDesiredVisible && !tgTtsSendForceVisible) {
    if (!offscreen) {
      lastGoodTgBounds = { ...bounds };
      pendingTgBounds = { ...bounds };
      return { ok: false };
    }
    // offscreen 复位：仅当仍有存活当前视图时落地
    if (!isCurrentTgViewLive() || !tgView) return { ok: false };
    safeTgViewSetBounds(tgView, bounds);
    return { ok: true };
  }

  if (!isCurrentTgViewLive() || !tgView) {
    if (!offscreen) {
      lastGoodTgBounds = { ...bounds };
      pendingTgBounds = { ...bounds };
    }
    return { ok: false };
  }
  // 可见态忽略迟到的 offscreen 复位
  if (offscreen) return { ok: false };

  const view = tgView;
  safeTgViewSetBounds(view, bounds);
  if (!isCurrentTgViewLive()) return { ok: false };
  lastGoodTgBounds = { ...bounds };
  pendingTgBounds = null;
  return { ok: true };
}

function showCurrentTelegramView(): { ok: boolean } {
  // 允许从 cache 恢复当前指针（hideAll / 异常路径可能只藏视图未清 desired）
  if (!isCurrentTgViewLive()) {
    if (currentTgEnvironmentHash) {
      const entry = cachedTgViews.get(currentTgEnvironmentHash);
      if (isTgEntryLive(entry)) setCurrentTgView(entry!);
    } else if (cachedTgViews.size === 1) {
      const only = [...cachedTgViews.values()][0];
      if (isTgEntryLive(only)) setCurrentTgView(only!);
    }
  }
  if (!isCurrentTgViewLive() || !tgView) return { ok: false };
  try {
    const entry = currentTgEnvironmentHash ? cachedTgViews.get(currentTgEnvironmentHash) : null;
    if (entry) attachCachedTgView(entry);
    if (!isCurrentTgViewLive() || !tgView) return { ok: false };
    // 新建 view 尚未完成首次加载：保持隐藏，等 did-finish-load → restoreTelegramNativeView 露出。
    // 注意：此处 return 在 pendingTgBounds = null 之前，bounds 保留给后续 show 使用。
    if (entry && !entry.hasLoadedOnce) return { ok: false };
    const bounds = pendingTgBounds || lastGoodTgBounds;
    pendingTgBounds = null;
    if (bounds) {
      safeTgViewSetBounds(tgView, bounds);
      lastGoodTgBounds = { ...bounds };
    }
    if (!isCurrentTgViewLive() || !tgView) return { ok: false };
    safeTgViewSetVisible(tgView, true);
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

function hideCurrentTelegramView(): { ok: boolean } {
  if (!isCurrentTgViewLive() || !tgView) return { ok: false };
  const view = tgView;
  const entry = currentTgEnvironmentHash ? cachedTgViews.get(currentTgEnvironmentHash) : null;
  safeTgViewSetVisible(view, false);
  if (!isCurrentTgViewLive()) return { ok: false };
  safeTgViewSetBounds(view, { x: -10000, y: -10000, width: 0, height: 0 });
  // darwin：卸下以免盖住 React / 其它平台
  if (process.platform === "darwin" && entry && entry.view === view) {
    const win = depsRef?.getMainWindow();
    if (win && !win.isDestroyed()) {
      try {
        win.contentView.removeChildView(entry.view);
        entry.detachedFromHierarchy = true;
      } catch {
        entry.detachedFromHierarchy = true;
      }
    }
  }
  return { ok: true };
}

/**
 * 主题切换 / 抽屉关闭 / WebUI reload 后把当前 TG 视图重新挂回可见区域。
 * 不改变 tgViewDesiredVisible；仅在渲染层期望可见时恢复。
 */
export function restoreTelegramNativeView(reason = "restore"): { ok: boolean } {
  if (!tgViewDesiredVisible && !tgTtsSendForceVisible) return { ok: false };
  const out = showCurrentTelegramView();
  depsRef?.diagLog("tg_native_view_restored", {
    reason,
    ok: out.ok,
    has_last_bounds: Boolean(lastGoodTgBounds),
    has_pending_bounds: Boolean(pendingTgBounds),
    no_chat_text_logged: true
  });
  return out;
}

/** 回到 TG 会话：视图不存在/已销毁则重建；存在则强制露出（渲染层聚焦/点会话时调用）。 */
export async function ensureTelegramView(payload: unknown): Promise<{ ok: boolean; error?: string }> {
  const env = normalizeTelegramEnvironmentPayload(payload);
  if (!env) return { ok: false, error: "invalid_environment" };
  const cached = cachedTgViews.get(env.environmentHash);
  if (!isTgEntryLive(cached)) {
    if (cached) destroyCachedTgView(cached);
    return openTelegramEnvironment(payload);
  }
  // 已有存活视图：attach + 恢复 bounds + setVisible
  attachCachedTgView(cached!);
  setCurrentTgView(cached!);
  tgViewDesiredVisible = true;
  const bounds = pendingTgBounds || lastGoodTgBounds;
  pendingTgBounds = null;
  if (bounds) {
    safeTgViewSetBounds(cached!.view, bounds);
    lastGoodTgBounds = { ...bounds };
  }
  safeTgViewSetVisible(cached!.view, true);
  const wc = safeTgEntryWebContents(cached);
  if (wc) sendTgStatus(resolveTgViewState(cached!, wc));
  return { ok: true };
}

export function setTgTtsSendForceVisible(force: boolean): void {
  tgTtsSendForceVisible = force === true;
  if (tgTtsSendForceVisible) {
    showCurrentTelegramView();
    return;
  }
  // 恢复渲染进程期望可见性
  if (tgViewDesiredVisible) showCurrentTelegramView();
  else hideCurrentTelegramView();
}

export function setTelegramVisible(visible: boolean): { ok: boolean } {
  tgViewDesiredVisible = visible === true;
  if (tgTtsSendForceVisible) {
    // TTS 发送中忽略隐藏请求，但仍记录 desired
    return showCurrentTelegramView();
  }
  if (tgViewDesiredVisible) return showCurrentTelegramView();
  return hideCurrentTelegramView();
}

/** 切换到 WA 时调用：隐藏全部 TG 视图 */
export function hideAllTelegramViews(): void {
  tgBoundsEpoch += 1;
  tgViewDesiredVisible = false;
  for (const entry of cachedTgViews.values()) hideCachedTgView(entry);
  if (isCurrentTgViewLive() && tgView) safeTgViewSetVisible(tgView, false);
}

export function getTelegramStatus(): TgViewStatus {
  const entry = currentTgEnvironmentHash ? cachedTgViews.get(currentTgEnvironmentHash) ?? null : null;
  return buildStatus(entry);
}

export function reloadTelegram(): { ok: boolean; error?: string; needs_reopen?: boolean } {
  const entry = currentTgEnvironmentHash ? cachedTgViews.get(currentTgEnvironmentHash) ?? null : null;
  const wc = safeTgEntryWebContents(entry);
  const view = wc ? (entry?.view ?? tgView) : null;
  if (!view || !wc) {
    // 视图已销毁（常见：主题切换触发 render-process-gone）——需 openEnvironment 重建，单靠 loadURL 无效
    depsRef?.diagLog("tg_reload_skip", { reason: "no_view", needs_reopen: true, no_chat_text_logged: true });
    return { ok: false, error: "tg_view_not_ready", needs_reopen: true };
  }
  try {
    if (entry) {
      entry.lastLoadError = null;
      attachCachedTgView(entry);
      setCurrentTgView(entry);
    }
    // 重新加载时强制按「期望可见」恢复 bounds，避免停在 hide 的 -10000 白屏
    tgViewDesiredVisible = true;
    const bounds = pendingTgBounds || lastGoodTgBounds;
    pendingTgBounds = null;
    if (bounds) {
      safeTgViewSetBounds(view, bounds);
      lastGoodTgBounds = { ...bounds };
    }
    safeTgViewSetVisible(view, true);
    // 与 WA 一致：blank/chrome-error 上 soft reload 常无效，强制回到 TG 入口
    void wc.loadURL(telegramPlugin.url);
    depsRef?.diagLog("tg_reload", { hard: true, no_chat_text_logged: true });
    sendTgStatus("loading");
    return { ok: true };
  } catch (e) {
    depsRef?.diagLog("tg_reload_error", { error: String(e).slice(0, 120), no_chat_text_logged: true });
    return { ok: false, error: String(e).slice(0, 120) };
  }
}

export function closeTelegramEnvironment(accountEnvId?: string): { ok: boolean } {
  let closedCurrent = false;
  if (accountEnvId) {
    for (const entry of [...cachedTgViews.values()]) {
      if (entry.accountEnvId !== accountEnvId) continue;
      const wasCurrent = currentTgEnvironmentHash === entry.environmentHash || tgView === entry.view;
      destroyCachedTgView(entry);
      if (wasCurrent) closedCurrent = true;
    }
  } else if (currentTgEnvironmentHash) {
    const entry = cachedTgViews.get(currentTgEnvironmentHash);
    if (entry) {
      destroyCachedTgView(entry);
      closedCurrent = true;
    } else {
      setCurrentTgView(null);
      closedCurrent = true;
    }
  }
  if (closedCurrent) {
    tgViewDesiredVisible = false;
    sendTgStatus("disabled");
  }
  return { ok: true };
}

async function applyTgWideLayout(wc: WebContents): Promise<void> {
  if (wc.isDestroyed()) return;
  const entry = currentTgEnvironmentHash ? cachedTgViews.get(currentTgEnvironmentHash) : null;
  if (entry?.layoutCssKey) {
    try {
      await wc.removeInsertedCSS(entry.layoutCssKey);
    } catch {
      /* ignore */
    }
    entry.layoutCssKey = undefined;
  }
  try {
    const key = await wc.insertCSS(TG_WIDE_LAYOUT_CSS);
    if (entry && typeof key === "string" && key) entry.layoutCssKey = key;
  } catch {
    /* ignore */
  }
  try {
    await wc.executeJavaScript(TG_WIDE_LAYOUT_JS, true);
  } catch {
    /* ignore */
  }
}

async function execTg(js: string): Promise<unknown> {
  const wc = safeTgEntryWebContents(currentTgEnvironmentHash ? cachedTgViews.get(currentTgEnvironmentHash) : null);
  if (!wc) return { error: "tg_not_ready" };
  try {
    return await wc.executeJavaScript(js, true);
  } catch (e) {
    return { error: String(e) };
  }
}

export async function tgCollectVisible(limit = 20): Promise<unknown> {
  return execTg(buildTgCollectTranslationTargetsInjection(limit));
}

export async function tgApplyResults(results: TgTranslationApplyResult[]): Promise<unknown> {
  return execTg(buildTgApplyTranslationResultsInjection(results));
}

export async function tgRestoreTranslation(): Promise<unknown> {
  return execTg(buildTgRestoreTranslationInjection());
}

export async function tgTranslationStatus(): Promise<unknown> {
  return execTg(buildTgTranslationDomStatusInjection());
}

export async function tgConfigureBlockedTerms(
  terms: Array<{ term: string; match_type?: string; term_hash?: string }>
): Promise<unknown> {
  return execTg(buildTgConfigureBlockedTermsInjection(terms));
}

export function getCurrentTgAccountEnvId(): string | null {
  return currentTgAccountEnvId;
}

export function getActiveTelegramWebContents(): WebContents | null {
  return safeTgEntryWebContents(currentTgEnvironmentHash ? cachedTgViews.get(currentTgEnvironmentHash) : null);
}

export function listTelegramWebContents(): WebContents[] {
  const out: WebContents[] = [];
  const dead: string[] = [];
  for (const [hash, entry] of cachedTgViews) {
    const wc = safeTgEntryWebContents(entry);
    if (wc) out.push(wc);
    else dead.push(hash);
  }
  // 定时 takeover mask 可能撞上 destroy 窗口：顺手清掉已死条目，避免反复踩雷
  for (const hash of dead) {
    const entry = cachedTgViews.get(hash);
    if (entry) {
      try {
        destroyCachedTgView(entry, { crashed: true });
      } catch {
        cachedTgViews.delete(hash);
      }
    }
  }
  if (out.length === 0) {
    const wc = safeTgEntryWebContents(currentTgEnvironmentHash ? cachedTgViews.get(currentTgEnvironmentHash) : null);
    if (wc) out.push(wc);
  }
  return out;
}

export async function tgEnsureMediaButtons(): Promise<unknown> {
  return execTg(buildTgEnsureMediaButtonsInjection());
}

export async function tgDrainMediaRequests(): Promise<unknown> {
  return execTg(buildTgDrainMediaTranslationRequestsInjection());
}

export async function tgSetMediaBusy(input: {
  message_id: string;
  kind: "image" | "audio";
  busy: boolean;
}): Promise<unknown> {
  return execTg(buildTgMediaBusyInjection(input));
}

export async function tgApplyMediaResults(
  results: Array<{
    message_id: string;
    kind: "image" | "audio";
    ok: boolean;
    recognized_text?: string;
    translated_text?: string;
    skipped_same_language?: boolean;
    error_safe_message?: string;
  }>
): Promise<unknown> {
  return execTg(buildTgApplyMediaResultsInjection(results));
}

export async function tgDrainMediaCancels(): Promise<unknown> {
  return execTg(buildTgDrainMediaCancelsInjection());
}

export async function tgResetStuckMedia(): Promise<unknown> {
  return execTg(buildTgResetStuckMediaInjection());
}

export async function tgShowToast(input: {
  message: string;
  tone?: "info" | "danger";
  ms?: number;
}): Promise<unknown> {
  return execTg(buildTgShowToastInjection(input));
}

export async function tgSendText(text: string): Promise<unknown> {
  return execTg(buildTgSendTextInjection(text));
}

export async function tgSendMedia(payload: TgMaterialSendPayload): Promise<unknown> {
  return execTg(buildTgSendMediaInjection(payload));
}

export async function tgSendVoiceNote(payload: TgVoiceNoteSendPayload): Promise<unknown> {
  return execTg(buildTgSendVoiceNoteInjection(payload));
}

export async function tgEnableSendGuard(opts?: {
  target_lang?: string;
  source_lang?: string;
  ctx?: {
    user_id?: string;
    role?: string;
    tenant_id?: string;
    account_env_id?: string;
    conversation_fingerprint_hash?: string;
  };
  policyRules?: import("./wa-send-guard.js").SendGuardPolicyRule[];
}): Promise<unknown> {
  setTgSafetyDesired({
    enabled: true,
    target_lang: opts?.target_lang,
    source_lang: opts?.source_lang
  });
  return execTg(
    buildTgSendGuardEnableInjection({
      target_lang: opts?.target_lang || tgSafetyDesired.target_lang,
      source_lang: opts?.source_lang || tgSafetyDesired.source_lang,
      ctx: opts?.ctx,
      policyRules: opts?.policyRules
    })
  );
}

export async function tgDisableSendGuard(): Promise<unknown> {
  setTgSafetyDesired({ enabled: false });
  return execTg(buildTgSendGuardDisableInjection());
}

export async function tgConfigureOutbound(opts: { target_lang?: string; source_lang?: string }): Promise<unknown> {
  setTgSafetyDesired({
    enabled: tgSafetyDesired.enabled,
    target_lang: opts.target_lang,
    source_lang: opts.source_lang
  });
  return execTg(buildTgOutboundConfigInjection(opts));
}

export async function tgReadCompose(): Promise<unknown> {
  return execTg(buildTgReadComposeInjection());
}

export async function tgSendTranslatedText(text: string): Promise<unknown> {
  return execTg(buildTgSendTranslatedTextInjection(text));
}

export async function tgSendGuardStatus(): Promise<unknown> {
  return execTg(buildTgSendGuardStatusInjection());
}

export async function tgDrainSendGuardEvents(): Promise<unknown> {
  return execTg(buildTgSendGuardDrainInjection());
}

export async function tgInstallSendGuardPolicies(
  rules: import("./wa-send-guard.js").SendGuardPolicyRule[]
): Promise<unknown> {
  return execTg(buildTgSendGuardPolicyInstallInjection(rules));
}

export async function tgEnableRecentDlp(opts?: {
  ctx?: {
    user_id?: string;
    role?: string;
    tenant_id?: string;
    account_env_id?: string;
    conversation_fingerprint_hash?: string;
  };
}): Promise<unknown> {
  return execTg(buildTgRecentDlpEnableInjection({ ctx: opts?.ctx }));
}

export async function tgDisableRecentDlp(): Promise<unknown> {
  return execTg(buildTgRecentDlpDisableInjection());
}

export async function tgUnlockRecentDlp(opts?: { role?: string }): Promise<unknown> {
  return execTg(buildTgRecentDlpUnlockInjection(opts));
}

export async function tgRecentDlpStatus(): Promise<unknown> {
  return execTg(buildTgRecentDlpStatusInjection());
}

export async function tgDrainRecentDlpEvents(): Promise<unknown> {
  return execTg(buildTgRecentDlpDrainInjection());
}

export async function tgRecentDlpDiag(): Promise<unknown> {
  return execTg(buildTgRecentDlpDiagInjection());
}

export async function tgRecentDlpScan(): Promise<unknown> {
  return execTg(buildTgRecentDlpScanInjection());
}

export async function tgEnableAutoRedaction(): Promise<unknown> {
  return execTg(buildTgAutoRedactionEnableInjection());
}

export async function tgDisableAutoRedaction(): Promise<unknown> {
  return execTg(buildTgAutoRedactionDisableInjection());
}

/** 登录后启用 Phase 2 安全能力（Send Guard / 脱敏 / 最近消息锁） */
export async function tgEnablePostLoginSafety(opts?: {
  target_lang?: string;
  source_lang?: string;
  ctx?: {
    user_id?: string;
    role?: string;
    tenant_id?: string;
    account_env_id?: string;
  };
  policyRules?: import("./wa-send-guard.js").SendGuardPolicyRule[];
}): Promise<void> {
  const wc = getActiveTelegramWebContents();
  if (wc) await applyTgWideLayout(wc);
  await tgEnableSendGuard({
    target_lang: opts?.target_lang,
    source_lang: opts?.source_lang,
    ctx: opts?.ctx,
    policyRules: opts?.policyRules
  });
  await tgConfigureOutbound({
    target_lang: opts?.target_lang || "en",
    source_lang: opts?.source_lang || "auto"
  });
  await tgEnableAutoRedaction();
  await tgEnableRecentDlp({ ctx: opts?.ctx });
}
