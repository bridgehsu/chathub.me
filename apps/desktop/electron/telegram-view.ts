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
import {
  TG_WIDE_LAYOUT_CSS,
  TG_WIDE_LAYOUT_JS,
  TG_VIEWPORT_SETTLE_JS,
  buildTgViewportSettleJs
} from "./tg-wide-layout";
import {
  TG_UI_PROBE_JS,
  TG_DOM_DUMP_JS,
  TG_QR_MARK_SELECTOR,
  TG_AUTH_ROOT_SELECTOR,
  shouldApplyTgBlankShellFix
} from "./tg-adapter";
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
  buildTgTtsOutboundPreflightInjection,
  buildTgSendGuardStatusInjection,
  buildTgSendGuardDrainInjection,
  buildTgSendGuardPolicyInstallInjection,
  buildTgOutboundConfirmDismissInstallInjection,
  buildTgOutboundConfirmDismissRemoveInjection,
  buildTgOutboundConfirmSessionInstallInjection,
  buildTgOutboundConfirmSessionUninstallInjection
} from "./tg-send-guard";
import {
  buildTgDeleteGuardEnableInjection,
  buildTgDeleteGuardDrainInjection
} from "./tg-delete-guard";
import { buildTgMeasureComposeAnchorInjection } from "./tg-compose-anchor.js";
import {
  buildTgRecentDlpEnableInjection,
  buildTgRecentDlpDisableInjection,
  buildTgRecentDlpUnlockInjection,
  buildTgRecentDlpSnapshotExclusionsInjection,
  buildTgRecentDlpRestoreLockInjection,
  buildTgRecentDlpStatusInjection,
  buildTgRecentDlpDrainInjection,
  buildTgRecentDlpDiagInjection,
  buildTgRecentDlpScanInjection,
  buildTgRecentDlpCheckAtSendInjection,
  buildTgRecentDlpSetExclusionsInjection,
  buildTgRecentDlpClearAiReviewInjection,
  buildTgRecentDlpTakeAiBlockedTextInjection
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
  buildTgShowToastInjection,
  buildTgClearToastInjection
} from "./tg-media-translation";
import { buildTgSendTextInjection, buildTgClearComposeTextInjection } from "./tg-text-send";
import { buildTgSendMediaInjection, type TgMaterialSendPayload } from "./tg-material-send";
import { buildTgSendVoiceNoteInjection, type TgVoiceNoteSendPayload } from "./tg-voice-send";
import {
  buildTelegramThemeInjection,
  buildTelegramSettingsThemesRepairInjection,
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
  /** 本视图生命周期内见过扫码 UI：此后禁止白壳急救（防 QR 闪一下被拆掉） */
  loginUiLatched?: boolean;
  /** 布局策略版本；变更时硬刷以清掉 insertCSS 残留 */
  layoutEpoch?: string;
  /** 最近一次 insertCSS 的 key，便于替换而不是叠加 */
  layoutCssKey?: string;
  /** close() 前清理 loginWatch 等定时器，避免回调触达正在销毁的 WebContents */
  cleanup?: () => void;
  /** 销毁后置 true，所有原生访问点必须先检查 */
  dead?: boolean;
  /**
   * 是否已成功加载过一次有效 TG URL（状态/诊断用）。
   * 可见性对齐 WA：不依赖此标记延迟 setVisible。
   */
  hasLoadedOnce?: boolean;
  /**
   * 尚未导航到 Telegram：必须等正尺寸 bounds 后再 loadURL。
   * 在 0×0 视口启动时，tweb 会按窄屏初始化，之后即使拉大窗口也可能不挂载 .chatlist
   *（日志：ls_auth=true + managers chat_count>0，但 hasChatlist=false / body_len=0）。
   */
  pendingLoadUrl?: boolean;
  /** 已对某外壳主题做过 sessionReady 后 UI 对齐（避免 loginWatch / finish_load 重复 switchTheme） */
  uiAlignedToken?: string;
  /** 等待 chat-input / 发送钮出现后再 settle 的定时器 */
  viewportSettleTimer?: ReturnType<typeof setTimeout> | null;
};

/**
 * HX 自定义宽屏 / viewport settle。
 * false：只用 Telegram Web 原生样式；true：注入 TG_WIDE_LAYOUT_* + settle。
 */
const TG_CUSTOM_LAYOUT_ENABLED = false;

/** 布局策略版本；变更时硬刷以清掉 insertCSS 残留 */
const TG_LAYOUT_EPOCH = "native-webui-no-custom-v18";

/** 关闭自定义布局时：去掉 hx-tg-wide 与 settle 写过的行内高度 */
const TG_CLEAR_CUSTOM_LAYOUT_JS = `(() => {
  try {
    var root = document.documentElement;
    root.classList.remove("hx-tg-wide");
    root.classList.remove("hx-tg-desktop-like");
    ["--vh", "--window-height", "--window-width", "--height"].forEach(function (k) {
      try { root.style.removeProperty(k); } catch (e0) {}
    });
    [root, document.body,
      document.getElementById("page-chats"),
      document.querySelector(".page-chats"),
      document.getElementById("main-columns"),
      document.getElementById("column-center"),
      document.getElementById("column-left")
    ].forEach(function (el) {
      if (!el || !el.style) return;
      el.style.removeProperty("height");
      el.style.removeProperty("max-height");
      el.style.removeProperty("min-height");
      el.style.removeProperty("overflow");
    });
    var input = document.querySelector("#column-center .chat-input, .chat-input");
    if (input && input.style) {
      input.style.removeProperty("transform");
      input.style.removeProperty("margin-bottom");
      input.style.removeProperty("flex-shrink");
    }
    try { window.dispatchEvent(new Event("resize")); } catch (eR) {}
    return { ok: true, custom_layout: false };
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 120) };
  }
})()`;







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
  getRecentDlpInstallConfig?: () => {
    threshold: number;
    windowSize: number;
    recentPolicies: Array<{
      id: string;
      threshold?: number;
      windowSize?: number;
      level?: string;
    }>;
  } | null;
  /** 从后台拉取已解锁豁免的 message id（跨设备）。 */
  fetchTgRecentExclusionIds?: () => Promise<string[]>;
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

/** 与 WA sendGuardDesired 同模式：登录/重载后自动重注入 Send Guard + 译发权限 */
let tgSafetyDesired: {
  enabled: boolean;
  /** 子账号翻译权限：发送时是否弹译发确认 */
  outbound_enabled: boolean;
  target_lang: string;
  source_lang: string;
} = { enabled: false, outbound_enabled: false, target_lang: "en", source_lang: "auto" };

export function setTgSafetyDesired(opts: {
  enabled: boolean;
  outbound_enabled?: boolean;
  target_lang?: string;
  source_lang?: string;
}): void {
  tgSafetyDesired.enabled = opts.enabled;
  if (typeof opts.outbound_enabled === "boolean") {
    tgSafetyDesired.outbound_enabled = opts.outbound_enabled;
  }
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

function isUsableTgViewport(bounds: { width: number; height: number } | null | undefined): boolean {
  return Boolean(bounds && bounds.width >= 320 && bounds.height >= 240);
}

/** 有正尺寸且视图已露出后再首次导航。
 * 隐藏态 loadURL 时 Chromium 常把 window.innerWidth 报成 0，
 * tweb 会把 #column-left 做成 0×0 白壳（日志：auth_hydrated + col_left_w=0）。
 */
function flushPendingTelegramLoad(
  entry: CachedTgView | null | undefined,
  reason: string
): boolean {
  if (!entry?.pendingLoadUrl) return false;
  if (!tgViewDesiredVisible && !tgTtsSendForceVisible) return false;
  if (!isUsableTgViewport(lastGoodTgBounds) && !isUsableTgViewport(pendingTgBounds)) {
    const b = entry.view?.getBounds?.();
    if (!isUsableTgViewport(b)) return false;
  }
  const wc = safeTgEntryWebContents(entry);
  if (!wc) return false;
  // 必须先露出：隐藏 WebContentsView 的布局视口经常是 0。
  safeTgViewSetVisible(entry.view, true);
  entry.pendingLoadUrl = false;
  const w = lastGoodTgBounds?.width ?? pendingTgBounds?.width ?? 0;
  const h = lastGoodTgBounds?.height ?? pendingTgBounds?.height ?? 0;
  depsRef?.diagLog("tg_loadurl_after_bounds", {
    reason,
    width: w,
    height: h,
    visible: true,
    no_chat_text_logged: true
  });
  // 等一帧让 Chromium 把可见 bounds 同步进 guest 视口，再导航。
  setTimeout(() => {
    if (wc.isDestroyed()) return;
    void wc.loadURL(telegramPlugin.url);
  }, 50);
  return true;
}

/** 将页面 dump 打成扁平 diag（仅 string/number/boolean）。 */
function logTgDomDump(reason: string, dump: unknown): void {
  if (!dump || typeof dump !== "object") {
    depsRef?.diagLog("tg_dom_dump", { reason, error: "empty_dump", no_chat_text_logged: true });
    return;
  }
  const flat: Record<string, string | number | boolean> = {
    reason,
    no_chat_text_logged: true
  };
  for (const [k, v] of Object.entries(dump as Record<string, unknown>)) {
    if (typeof v === "string") flat[k] = v.slice(0, 400);
    else if (typeof v === "number" || typeof v === "boolean") flat[k] = v;
    else if (v != null) flat[k] = String(v).slice(0, 400);
  }
  depsRef?.diagLog("tg_dom_dump", flat);
}

function logTgNativeViewState(reason: string, entry: CachedTgView): void {
  let bw = -1;
  let bh = -1;
  let bx = -1;
  let by = -1;
  let visible = false;
  try {
    const b = entry.view.getBounds();
    bw = b.width;
    bh = b.height;
    bx = b.x;
    by = b.y;
  } catch {
    /* ignore */
  }
  try {
    // Electron 无稳定 getVisible；用 desired + bounds 推断
    visible = tgViewDesiredVisible === true && bw >= 32 && bh >= 32;
  } catch {
    /* ignore */
  }
  depsRef?.diagLog("tg_native_view_state", {
    reason,
    environment_hash: entry.environmentHash,
    x: bx,
    y: by,
    width: bw,
    height: bh,
    desired_visible: tgViewDesiredVisible,
    inferred_visible: visible,
    pending_load: Boolean(entry.pendingLoadUrl),
    has_loaded_once: Boolean(entry.hasLoadedOnce),
    session_ready: Boolean(entry.sessionReady),
    dead: Boolean(entry.dead),
    no_chat_text_logged: true
  });
}

type TgBounds = { x: number; y: number; width: number; height: number };

/**
 * 仅使用渲染层校准过的区域 bounds。
 * 禁止回退到整窗尺寸：open 时立刻 setVisible + 整窗 bounds 会把深色 WebContentsView
 * 盖满主窗口，表现为「恢复后黑屏」（WA 创建时用 0×0，等 set-bounds）。
 */
function resolveTgRevealBounds(): TgBounds | null {
  if (pendingTgBounds && pendingTgBounds.width >= 32 && pendingTgBounds.height >= 32) {
    return { ...pendingTgBounds };
  }
  if (lastGoodTgBounds && lastGoodTgBounds.width >= 32 && lastGoodTgBounds.height >= 32) {
    return { ...lastGoodTgBounds };
  }
  return null;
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
  clearTgViewportSettleTimer(entry);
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

function clearTgViewportSettleTimer(entry: CachedTgView): void {
  if (entry.viewportSettleTimer) {
    clearTimeout(entry.viewportSettleTimer);
    entry.viewportSettleTimer = null;
  }
}

/** 用 Host bounds 高度强制 settle（修复 guest win_h 比 setBounds 矮 ~46px）。 */
async function settleTelegramViewport(
  entry: CachedTgView,
  reason: string,
  opts?: { forceW?: number; forceH?: number }
): Promise<{ send_visible?: boolean; has_input?: boolean } | null> {
  if (!TG_CUSTOM_LAYOUT_ENABLED) return { send_visible: true, has_input: true };
  const wc = entry.view?.webContents;
  if (!wc || wc.isDestroyed() || entry.dead) return null;
  const bounds = lastGoodTgBounds;
  const forceW = opts?.forceW ?? (bounds && bounds.width > 0 ? bounds.width : 0);
  const forceH = opts?.forceH ?? (bounds && bounds.height > 0 ? bounds.height : 0);
  const js =
    forceW > 0 || forceH > 0
      ? buildTgViewportSettleJs({
        forceW: forceW > 0 ? forceW : undefined,
        forceH: forceH > 0 ? forceH : undefined
      })
      : TG_VIEWPORT_SETTLE_JS;
  try {
    const settle = await wc.executeJavaScript(js, true);
    depsRef?.diagLog("tg_viewport_settle", {
      reason,
      ...(settle && typeof settle === "object" ? (settle as object) : { raw: String(settle) }),
      no_chat_text_logged: true
    });
    return settle && typeof settle === "object"
      ? (settle as { send_visible?: boolean; has_input?: boolean })
      : null;
  } catch {
    return null;
  }
}

/**
 * 打开会话后 chat-input 才挂载；login_watch 时常常还没有输入框。
 * 轮询直到发送钮可见或超时（不碰业务，只重跑 settle）。
 */
function scheduleTelegramViewportSettleUntilSendVisible(entry: CachedTgView, reason: string): void {
  if (!TG_CUSTOM_LAYOUT_ENABLED) return;
  clearTgViewportSettleTimer(entry);
  let attempt = 0;
  const delays = [400, 900, 1600, 2800, 4500];
  const tick = (): void => {
    entry.viewportSettleTimer = null;
    if (entry.dead || !entry.sessionReady) return;
    const wc = entry.view?.webContents;
    if (!wc || wc.isDestroyed()) return;
    void settleTelegramViewport(entry, `${reason}_retry_${attempt}`).then((r) => {
      if (entry.dead) return;
      if (r?.send_visible) return;
      if (attempt >= delays.length - 1) return;
      attempt += 1;
      entry.viewportSettleTimer = setTimeout(tick, delays[attempt]!);
    });
  };
  entry.viewportSettleTimer = setTimeout(tick, delays[0]!);
}

/**
 * sessionReady 后对齐外壳主题 + 宽屏布局。
 * - 始终先 DOM 软同步；仅 themes 非空时才 switchTheme（注入内已闸门）
 * - 失败静默降级，不 reload、不碰 restore/partition
 */
async function alignTelegramUiAfterSessionReady(
  entry: CachedTgView,
  reason: string,
  opts?: { force?: boolean }
): Promise<void> {
  const view = entry.view;
  const wc = view?.webContents;
  if (!wc || wc.isDestroyed() || entry.dead) return;
  if (!entry.sessionReady) return;
  const theme = getPreferredWebTheme();
  const token = `v1:${theme}`;
  if (!opts?.force && entry.uiAlignedToken === token) {
    // 主题已对齐过，仍要在打开会话后补 settle（发送钮出现）
    scheduleTelegramViewportSettleUntilSendVisible(entry, `${reason}_already_aligned`);
    return;
  }
  try {
    view.setBackgroundColor(webThemeViewBackground(theme));
  } catch {
    /* ignore */
  }
  let alignResult: unknown = null;
  try {
    alignResult = await wc.executeJavaScript(
      buildTelegramThemeInjection(theme, { invokeControllers: true }),
      true
    );
  } catch {
    try {
      alignResult = await wc.executeJavaScript(buildTelegramThemeInjection(theme), true);
    } catch {
      alignResult = { ok: false, via: "error" };
    }
  }
  entry.uiAlignedToken = token;
  depsRef?.diagLog("tg_theme_align_ready", {
    reason,
    theme,
    ...(alignResult && typeof alignResult === "object" ? (alignResult as object) : { raw: String(alignResult) }),
    no_chat_text_logged: true
  });
  try {
    await applyTgWideLayout(wc);
  } catch {
    /* ignore */
  }
  if (TG_CUSTOM_LAYOUT_ENABLED) {
    await settleTelegramViewport(entry, reason);
    scheduleTelegramViewportSettleUntilSendVisible(entry, reason);
  }
}

/** 将外壳主题同步到全部已缓存 TG Web 视图（含底色）。 */
export function applyTelegramWebTheme(theme: HxWebTheme = getPreferredWebTheme()): void {
  const bg = webThemeViewBackground(theme);
  for (const entry of cachedTgViews.values()) {
    const view = entry.view;
    const wc = view?.webContents;
    if (!wc || wc.isDestroyed()) continue;
    try {
      view.setBackgroundColor(bg);
    } catch {
      /* ignore */
    }
    if (entry.sessionReady) {
      // 已登录：受控 switchTheme（themes 未就绪则注入内自动降级 DOM）
      entry.uiAlignedToken = undefined;
      void alignTelegramUiAfterSessionReady(entry, "theme_apply", { force: true });
    } else {
      // 未登录 / 启动中：只软 DOM，避免碰 themeController
      void wc.executeJavaScript(buildTelegramThemeInjection(theme), true).catch(() => undefined);
    }
  }
  // 主题注入可能触发 TG 重绘；立刻按期望可见性把视图挂回，避免白屏占位。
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
      layoutEpoch: TG_LAYOUT_EPOCH,
      // 等正尺寸 bounds 再导航（见 pendingLoadUrl 注释）。
      pendingLoadUrl: true
    };
    const stale = cachedTgViews.get(environmentHash);
    if (stale && stale.view !== view) {
      destroyTelegramViewsForImport({ environmentHash });
    }
    cachedTgViews.set(environmentHash, entry);
    win.contentView.addChildView(view);
    // 对齐 WA：初始 0×0 + 不可见，等 open/set-bounds 露出后再 loadURL。
    // 切勿在 setVisible(false) 时导航：guest 视口会是 0 → tweb 白壳。
    const bootBounds = resolveTgRevealBounds();
    if (bootBounds && isUsableTgViewport(bootBounds)) {
      view.setBounds(bootBounds);
      lastGoodTgBounds = { ...bootBounds };
    } else {
      view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    }
    view.setVisible(false);
    try {
      view.setBackgroundColor(webThemeViewBackground(getPreferredWebTheme()));
    } catch {
      /* ignore */
    }

    const wc = view.webContents;
    try {
      wc.setMaxListeners(32);
    } catch {
      /* ignore */
    }
    // 拒绝弹窗，避免多窗口泄漏（与 WA 同策略）
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    // guest 控制台：warning/error 全打，便于黑屏时看 tweb 报错
    wc.on("console-message", (_e, level, message, line, sourceId) => {
      if (level < 1 && !/error|fail|black|blank|crash/i.test(String(message || ""))) return;
      depsRef?.diagLog("tg_guest_console", {
        level: typeof level === "number" ? level : -1,
        message: String(message || "").slice(0, 400),
        line: typeof line === "number" ? line : -1,
        source: String(sourceId || "").slice(0, 160),
        environment_hash: environmentHash,
        no_chat_text_logged: true
      });
    });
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
      // 必须在 got state → themeController.getTheme 之前装好补丁（包内 settings.themes 常被冲掉）
      void wc
        .executeJavaScript(buildTelegramSettingsThemesRepairInjection(), true)
        .then((r) =>
          depsRef?.diagLog("tg_themes_repair_dom_ready", {
            ...(r && typeof r === "object" ? (r as object) : { raw: String(r) }),
            no_chat_text_logged: true
          })
        )
        .catch(() => undefined);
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
    // destroyCachedTgView 在 close() 前调用，防止 loginWatch / settle 定时器触达已销毁 WebContents。
    entry.cleanup = () => {
      clearLoginWatch();
      clearTgViewportSettleTimer(entry);
    };
    const enablePostLoginSafetyIfNeeded = async (reason: string): Promise<void> => {
      if (currentTgEnvironmentHash !== environmentHash || wc.isDestroyed()) return;
      const ctx = depsRef?.getAuditContext?.();
      const policyRules = depsRef?.getSendGuardPolicyRules?.();
      const recentCfg = depsRef?.getRecentDlpInstallConfig?.();
      const excludedMessageIds = recentCfg
        ? ((await depsRef?.fetchTgRecentExclusionIds?.()) ?? [])
        : [];
      const safetyOpts = {
        target_lang: tgSafetyDesired.target_lang,
        source_lang: tgSafetyDesired.source_lang,
        ctx,
        policyRules,
        recentDlp: recentCfg
          ? {
            autoLock: true,
            threshold: recentCfg.threshold,
            windowSize: recentCfg.windowSize,
            recentPolicies: recentCfg.recentPolicies,
            excludedMessageIds
          }
          : undefined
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
          if (p.hasQrCanvas || p.hasVisibleQr || p.loginUiActive) {
            entry.loginUiLatched = true;
            entry.sessionReady = false;
            return;
          }
          if (!p.sessionReady) return;
          clearLoginWatch();
          entry.sessionReady = true;
          entry.loginUiLatched = false;
          depsRef?.diagLog("tg_login_completed_enable_safety", {
            tick: ticks,
            hasChatlist: Boolean(p.hasChatlist),
            hasBubbles: Boolean(p.hasBubbles),
            no_chat_text_logged: true
          });
          if (currentTgEnvironmentHash === environmentHash) sendCurrentStatus("loaded");
          // sessionReady：受控对齐外壳主题（themes 未就绪则降级 DOM，不 reload）
          await alignTelegramUiAfterSessionReady(entry, "login_watch");
          await enablePostLoginSafetyIfNeeded("login_watch");
        }).catch(() => undefined);
      }, 2000);
    };

    wc.on("did-finish-load", () => {
      const url = wc.getURL();
      depsRef?.diagLog("tg_did_finish_load", {
        url: String(url || "").slice(0, 120),
        environment_hash: environmentHash,
        is_tg_url: isTelegramDocumentUrl(url),
        no_chat_text_logged: true
      });
      logTgNativeViewState("did_finish_load", entry);
      if (!isTelegramDocumentUrl(url)) {
        if (!entry.lastLoadError) entry.lastLoadError = { code: -2, desc: "ERR_FAILED" };
        sendCurrentStatus("error");
        return;
      }
      entry.lastLoadError = null;
      entry.hasLoadedOnce = true;
      sendCurrentStatus("loaded");
      void applyTgWideLayout(wc);
      // 启动期禁止主题注入（会写 theme / 碰 settings）；只修 themes + 不透明底。
      void wc
        .executeJavaScript(buildTelegramSettingsThemesRepairInjection(), true)
        .then((r) =>
          depsRef?.diagLog("tg_themes_repair_finish_load", {
            ...(r && typeof r === "object" ? (r as object) : { raw: String(r) }),
            no_chat_text_logged: true
          })
        )
        .catch(() => undefined);
      try {
        const bg = getPreferredWebTheme() === "dark" ? "#0e0e0e" : "#ffffff";
        void wc.insertCSS(`html, body { background-color: ${bg} !important; }`).catch(() => undefined);
      } catch {
        /* ignore */
      }
      // 对齐 WA：打开时已立刻露出；此处仅在主题/抽屉竞态后补一次挂回。
      if (currentTgEnvironmentHash === environmentHash) {
        restoreTelegramNativeView("tg_did_finish_load");
      }
      // 每次 finish_load 都打全量 DOM dump（黑屏排查用）
      void wc
        .executeJavaScript(TG_DOM_DUMP_JS, true)
        .then((dump) => logTgDomDump("did_finish_load", dump))
        .catch((e) =>
          depsRef?.diagLog("tg_dom_dump", {
            reason: "did_finish_load",
            error: String(e).slice(0, 160),
            no_chat_text_logged: true
          })
        );
      void wc.executeJavaScript(TG_UI_PROBE_JS, true).then(async (probe: unknown) => {
        const p = probe && typeof probe === "object" ? (probe as Record<string, unknown>) : {};
        if (p.hasQrCanvas || p.hasVisibleQr || p.loginUiActive) {
          entry.loginUiLatched = true;
          entry.sessionReady = false;
        } else {
          entry.sessionReady = Boolean(p.sessionReady);
          if (p.sessionReady && p.hasChatlist) entry.loginUiLatched = false;
        }
        depsRef?.diagLog("tg_ui_probe", {
          loginLikely: Boolean(p.loginLikely),
          sessionReady: Boolean(p.sessionReady),
          hasChatlist: Boolean(p.hasChatlist),
          hasBubbles: Boolean(p.hasBubbles),
          hasQr: Boolean(p.hasQr),
          has_qr_canvas: Boolean(p.hasQrCanvas),
          has_visible_qr: Boolean(p.hasVisibleQr),
          login_ui_active: Boolean(p.loginUiActive),
          login_ui_latched: Boolean(entry.loginUiLatched),
          hasPageChats: Boolean(p.hasPageChats),
          hasAuthPages: Boolean(p.hasAuthPages),
          body_has_auth_class: Boolean(p.bodyHasAuthClass),
          ls_len: typeof p.lsLen === "number" ? p.lsLen : -1,
          ls_auth: Boolean(p.lsAuth),
          auth_hydrated: Boolean(p.authHydrated),
          body_len: typeof p.bodyTextLen === "number" ? p.bodyTextLen : -1,
          col_left_w: typeof p.colLeftW === "number" ? p.colLeftW : -1,
          col_left_h: typeof p.colLeftH === "number" ? p.colLeftH : -1,
          page_w: typeof p.pageW === "number" ? p.pageW : -1,
          page_h: typeof p.pageH === "number" ? p.pageH : -1,
          page_display: typeof p.pageDisplay === "string" ? p.pageDisplay.slice(0, 24) : "",
          body_h: typeof p.bodyH === "number" ? p.bodyH : -1,
          win_w: typeof p.winW === "number" ? p.winW : -1,
          win_h: typeof p.winH === "number" ? p.winH : -1,
          has_preloader: Boolean(p.hasPreloader),
          ready: typeof p.readyState === "string" ? p.readyState : "",
          no_chat_text_logged: true
        });
        // 未就绪就再 dump 一次（与 probe 对照）
        if (!p.sessionReady && !wc.isDestroyed()) {
          void wc
            .executeJavaScript(TG_DOM_DUMP_JS, true)
            .then((dump) => logTgDomDump("after_probe_not_ready", dump))
            .catch(() => undefined);
        }
        // 已登录但白壳：#page-chats display:none + has-auth-pages + 透明底 + 全屏 overlay。
        // --vh 在 tweb 是「1% 视口高」，绝不能写成整高。
        // body 可能仅有 toast（如「读取媒体失败」），不能要求 bodyTextLen===0。
        // 硬约束：loginUiActive / 扫码文案 / auth-flow-root 时绝不急救（日志已证实会拆掉 QR）。
        const blankShellLikely = shouldApplyTgBlankShellFix(p, {
          loginUiLatched: Boolean(entry.loginUiLatched)
        });
        if (blankShellLikely && !wc.isDestroyed()) {
          // 多等一会：authStateSignQr 常晚于 finish_load；见到登录 UI 则闩锁并跳过急救。
          // 协议号恢复白壳无登录文案 / auth-flow，延迟后仍会急救。
          await new Promise<void>((resolve) => setTimeout(resolve, 1200));
          if (wc.isDestroyed() || currentTgEnvironmentHash !== environmentHash) return;
          let allowBlankFix = !entry.loginUiLatched;
          try {
            const probeQr = await wc.executeJavaScript(TG_UI_PROBE_JS, true);
            const pq =
              probeQr && typeof probeQr === "object" ? (probeQr as Record<string, unknown>) : {};
            if (pq.hasQrCanvas || pq.hasVisibleQr || pq.loginUiActive) {
              entry.loginUiLatched = true;
              entry.sessionReady = false;
              allowBlankFix = false;
            }
            if (pq.sessionReady && !entry.loginUiLatched) {
              allowBlankFix = false;
              entry.sessionReady = true;
              await alignTelegramUiAfterSessionReady(entry, "blank_shell_skip_ready");
              await enablePostLoginSafetyIfNeeded("blank_shell_skip_ready");
            }
            if (!allowBlankFix) {
              depsRef?.diagLog("tg_blank_shell_skipped_for_login", {
                has_qr_canvas: Boolean(pq.hasQrCanvas),
                has_visible_qr: Boolean(pq.hasVisibleQr),
                login_ui_active: Boolean(pq.loginUiActive),
                sessionReady: Boolean(pq.sessionReady),
                login_ui_latched: Boolean(entry.loginUiLatched),
                body_len: typeof pq.bodyTextLen === "number" ? pq.bodyTextLen : -1,
                no_chat_text_logged: true
              });
            }
          } catch {
            /* ignore — 仍按原空白壳尝试急救 */
          }
          if (allowBlankFix && !entry.loginUiLatched) {
            depsRef?.diagLog("tg_blank_shell_detected", {
              win_w: typeof p.winW === "number" ? p.winW : -1,
              win_h: typeof p.winH === "number" ? p.winH : -1,
              page_w: typeof p.pageW === "number" ? p.pageW : -1,
              page_h: typeof p.pageH === "number" ? p.pageH : -1,
              page_display: typeof p.pageDisplay === "string" ? p.pageDisplay.slice(0, 24) : "",
              no_chat_text_logged: true
            });
            void wc
              .executeJavaScript(TG_DOM_DUMP_JS, true)
              .then((dump) => logTgDomDump("before_blank_shell_fix", dump))
              .catch(() => undefined);
            // 自定义布局关闭时：不插入白壳急救 CSS，保留 Telegram Web 原生样式
            if (TG_CUSTOM_LAYOUT_ENABLED) {
              try {
                await wc.insertCSS(`
              html, body {
                height: 100% !important; max-height: 100% !important; min-height: 0 !important;
                overflow: hidden !important; background-color: #0e0e0e !important;
              }
              .sidebar-left-overlay {
                display: none !important; pointer-events: none !important;
                opacity: 0 !important; visibility: hidden !important;
              }
              #page-chats, .page-chats {
                display: flex !important; flex-direction: row !important;
                width: 100% !important; height: 100% !important; max-height: 100% !important; min-height: 0 !important;
                opacity: 1 !important; visibility: visible !important; pointer-events: auto !important;
                position: relative !important; transform: none !important; z-index: 1 !important;
              }
              #main-columns {
                display: flex !important; width: 100% !important; height: 100% !important; max-height: 100% !important; min-height: 0 !important;
              }
              #column-left {
                display: flex !important; visibility: visible !important; opacity: 1 !important;
                min-width: 280px !important; max-width: 42% !important; flex: 0 1 auto !important;
                height: 100% !important; max-height: 100% !important;
              }
              #column-center {
                display: flex !important; flex: 1 1 auto !important; height: 100% !important;
                max-height: 100% !important; min-width: 0 !important;
              }
            `);
              } catch {
                /* ignore */
              }
            }
            void wc
              .executeJavaScript(
                `(() => {
                try {
                  // 急救前再挡一次：扫码/登录 UI 已挂则绝不改 auth / page-chats
                  if (document.querySelector(${JSON.stringify(TG_QR_MARK_SELECTOR)})) {
                    return { aborted: true, reason: "qr_mark_present" };
                  }
                  var authRoot = document.querySelector(${JSON.stringify(TG_AUTH_ROOT_SELECTOR)});
                  var authVis = false;
                  try {
                    if (authRoot) {
                      var ar = authRoot.getBoundingClientRect();
                      authVis = ar.width > 8 && ar.height > 8;
                    }
                  } catch (eAv) {}
                  var bodyTxt = (document.body && (document.body.innerText || "").trim()) || "";
                  var loginCopy = /qr\\s*code|log\\s*in by qr|scan with telegram|打开\\s*telegram|扫码登录|登录电报/i.test(bodyTxt);
                  if (authVis || loginCopy) {
                    return { aborted: true, reason: "login_ui_active", body_len: bodyTxt.length, auth_vis: authVis };
                  }
                  var w = window.innerWidth || 1024;
                  var h = window.innerHeight || 768;
                  var vhUnit = Math.max(1, h / 100);
                  var root = document.documentElement;
                  var body = document.body;
                  if (root) {
                    root.style.height = "100%";
                    root.style.maxHeight = "100%";
                    root.style.minHeight = "0px";
                    root.style.backgroundColor = "#0e0e0e";
                    // tweb: --vh 是 1% 视口高；勿写死像素 minHeight（bounds 变高后会裁底栏）
                    root.style.setProperty("--vh", vhUnit + "px");
                    root.style.setProperty("--window-height", h + "px");
                    root.style.setProperty("--window-width", w + "px");
                    root.style.setProperty("--height", h + "px");
                    root.classList.remove("is-chat-open", "chat-open");
                  }
                  if (body) {
                    body.style.height = "100%";
                    body.style.maxHeight = "100%";
                    body.style.minHeight = "0px";
                    body.style.overflow = "hidden";
                    body.style.backgroundColor = "#0e0e0e";
                    body.classList.remove("has-auth-pages");
                  }
                  try {
                    document.querySelectorAll(".sidebar-left-overlay").forEach(function(el) {
                      el.style.display = "none";
                      el.style.pointerEvents = "none";
                      el.style.opacity = "0";
                    });
                  } catch (eOv) {}
                  try {
                    document.querySelectorAll(".tabs-tab, .page").forEach(function(el) {
                      if (el && el.id !== "page-chats") el.classList.remove("active");
                    });
                  } catch (eTabs) {}
                  var page = document.getElementById("page-chats") || document.querySelector(".page-chats");
                  if (page) {
                    page.classList.add("active");
                    page.style.display = "flex";
                    page.style.flexDirection = "row";
                    page.style.width = "100%";
                    page.style.height = "100%";
                    page.style.maxHeight = "100%";
                    page.style.minHeight = "0px";
                    page.style.opacity = "1";
                    page.style.visibility = "visible";
                  }
                  var main = document.getElementById("main-columns");
                  if (main) {
                    main.style.display = "flex";
                    main.style.width = "100%";
                    main.style.height = "100%";
                    main.style.maxHeight = "100%";
                    main.style.minHeight = "0px";
                  }
                  var left = document.getElementById("column-left");
                  if (left) {
                    left.style.display = "flex";
                    left.style.visibility = "visible";
                    left.style.removeProperty("width");
                    left.style.minWidth = "280px";
                    left.style.maxWidth = "42%";
                    left.style.flex = "0 1 auto";
                    left.style.height = "100%";
                    left.style.maxHeight = "100%";
                  }
                  try {
                    if (window.appImManager && typeof window.appImManager.selectTab === "function") {
                      window.appImManager.selectTab(0);
                    }
                  } catch (eIm) {}
                  window.dispatchEvent(new Event("resize"));
                  window.dispatchEvent(new Event("orientationchange"));
                } catch (e) {}
                var page2 = document.getElementById("page-chats");
                var pr = page2 ? page2.getBoundingClientRect() : null;
                return {
                  winW: window.innerWidth||0,
                  winH: window.innerHeight||0,
                  pageW: pr ? Math.round(pr.width) : -1,
                  pageH: pr ? Math.round(pr.height) : -1,
                  pageDisplay: page2 ? (window.getComputedStyle(page2).display||"") : ""
                };
              })()`,
                true
              )
              .then(async (r: unknown) => {
                const o = r && typeof r === "object" ? (r as Record<string, unknown>) : {};
                if (o.aborted === true) {
                  depsRef?.diagLog("tg_blank_shell_aborted", {
                    reason: typeof o.reason === "string" ? o.reason.slice(0, 40) : "unknown",
                    no_chat_text_logged: true
                  });
                  return;
                }
                depsRef?.diagLog("tg_blank_shell_resize", {
                  col_left_w: typeof p.colLeftW === "number" ? p.colLeftW : -1,
                  col_left_h: typeof p.colLeftH === "number" ? p.colLeftH : -1,
                  win_w: typeof o.winW === "number" ? o.winW : -1,
                  win_h: typeof o.winH === "number" ? o.winH : -1,
                  page_w: typeof o.pageW === "number" ? o.pageW : -1,
                  page_h: typeof o.pageH === "number" ? o.pageH : -1,
                  page_display: typeof o.pageDisplay === "string" ? o.pageDisplay.slice(0, 24) : "",
                  no_chat_text_logged: true
                });
                // 强制布局后再探一次 + 全量 dump
                if (!wc.isDestroyed()) {
                  await new Promise<void>((resolve) => setTimeout(resolve, 400));
                  try {
                    const dump2 = await wc.executeJavaScript(TG_DOM_DUMP_JS, true);
                    logTgDomDump("after_blank_shell_fix", dump2);
                  } catch {
                    /* ignore */
                  }
                  try {
                    const probe2 = await wc.executeJavaScript(TG_UI_PROBE_JS, true);
                    const p2 =
                      probe2 && typeof probe2 === "object" ? (probe2 as Record<string, unknown>) : {};
                    depsRef?.diagLog("tg_ui_probe_after_blank_fix", {
                      sessionReady: Boolean(p2.sessionReady),
                      hasChatlist: Boolean(p2.hasChatlist),
                      page_w: typeof p2.pageW === "number" ? p2.pageW : -1,
                      page_display: typeof p2.pageDisplay === "string" ? p2.pageDisplay.slice(0, 24) : "",
                      body_len: typeof p2.bodyTextLen === "number" ? p2.bodyTextLen : -1,
                      no_chat_text_logged: true
                    });
                    if (p2.sessionReady) {
                      entry.sessionReady = true;
                      if (currentTgEnvironmentHash === environmentHash) {
                        await alignTelegramUiAfterSessionReady(entry, "blank_shell_fix");
                        await enablePostLoginSafetyIfNeeded("blank_shell_fix");
                        sendCurrentStatus("loaded");
                      }
                    }
                  } catch {
                    /* ignore */
                  }
                }
              })
              .catch(() => undefined);
          } // allowBlankFix
        }
        if (p.sessionReady && currentTgEnvironmentHash === environmentHash) {
          await alignTelegramUiAfterSessionReady(entry, "did_finish_load");
          await enablePostLoginSafetyIfNeeded("did_finish_load");
        } else if (!entry.sessionReady) {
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
    // 创建阶段保持 pending；open / setVisible / set-bounds 露出后再 flushPendingTelegramLoad。
    depsRef?.diagLog("tg_view_created", {
      environment_hash: environmentHash,
      fingerprint_digest: digest,
      pending_load: true,
      boot_w: bootBounds?.width ?? 0,
      boot_h: bootBounds?.height ?? 0,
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

export async function openTelegramEnvironment(payload: unknown): Promise<{ ok: boolean; error?: string; reused?: boolean }> {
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
  let reused = false;
  if (entry && entry.fingerprintDigest !== nextDigest) {
    // open 路径：本机已有 TG auth_key 时默认保留；故意改指纹走重建 API。
    if (partitionTelegramLocalAuthReady(env.partition)) {
      entry.accountEnvId = env.accountEnvId;
      reused = true;
    } else {
      destroyTelegramViewsForImport({ environmentHash: env.environmentHash });
      entry = null;
    }
  } else if (entry) {
    reused = true;
  }
  if (!entry) {
    entry = await createTelegramView(
      env.partition,
      env.environmentHash,
      env.accountEnvId,
      env.fingerprint,
      env.proxy
    );
    reused = false;
  }
  if (!entry) return { ok: false, error: "create_failed" };

  attachCachedTgView(entry);
  setCurrentTgView(entry);
  entry.lastActivatedAt = Date.now();
  entry.accountEnvId = env.accountEnvId;
  // 对齐 WA activateWhatsAppView：期望可见时立刻 setVisible(true)。
  // 有 Host 校准过的区域则落地；否则保持 0×0，等随后 set-bounds（勿用整窗兜底）。
  tgViewDesiredVisible = true;
  const wantBounds = resolveTgRevealBounds();
  pendingTgBounds = null;
  try {
    if (wantBounds) {
      safeTgViewSetBounds(entry.view, wantBounds);
      lastGoodTgBounds = { ...wantBounds };
    }
    safeTgViewSetVisible(entry.view, true);
    flushPendingTelegramLoad(entry, "open_environment");
    logTgNativeViewState("open_environment", entry);
  } catch {
    /* ignore */
  }
  try {
    const wc = safeTgEntryWebContents(entry);
    if (wc) {
      // 布局策略变更时硬刷，清掉历次 insertCSS（宽屏残留会导致无顶栏/无气泡）
      if (entry.layoutEpoch !== TG_LAYOUT_EPOCH) {
        entry.layoutEpoch = TG_LAYOUT_EPOCH;
        entry.pendingLoadUrl = false;
        void wc.loadURL(telegramPlugin.url);
      } else if (!entry.pendingLoadUrl) {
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
  return { ok: true, reused };
}

/** 将 TG bounds 钳到主窗口内容区，防止外壳滚动时 region 矩形伸出窗体裁掉底栏。 */
function clampTgBoundsToMainWindow(bounds: {
  x: number;
  y: number;
  width: number;
  height: number;
}): { x: number; y: number; width: number; height: number } {
  const win = depsRef?.getMainWindow?.();
  if (!win || win.isDestroyed()) return bounds;
  let cw = 0;
  let ch = 0;
  try {
    [cw, ch] = win.getContentSize();
  } catch {
    return bounds;
  }
  if (cw < 32 || ch < 32) return bounds;
  const before = { ...bounds };
  let { x, y, width, height } = bounds;
  if (x < 0) {
    width += x;
    x = 0;
  }
  if (y < 0) {
    height += y;
    y = 0;
  }
  if (x + width > cw) width = Math.max(0, cw - x);
  if (y + height > ch) height = Math.max(0, ch - y);
  const next = {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.max(0, Math.round(width)),
    height: Math.max(0, Math.round(height))
  };
  if (
    next.width !== Math.round(before.width) ||
    next.height !== Math.round(before.height) ||
    next.x !== Math.round(before.x) ||
    next.y !== Math.round(before.y)
  ) {
    depsRef?.diagLog("tg_bounds_clamped", {
      content_w: cw,
      content_h: ch,
      before_x: Math.round(before.x),
      before_y: Math.round(before.y),
      before_w: Math.round(before.width),
      before_h: Math.round(before.height),
      after_x: next.x,
      after_y: next.y,
      after_w: next.width,
      after_h: next.height,
      no_chat_text_logged: true
    });
  }
  return next;
}

export function setTelegramBounds(
  bounds: { x: number; y: number; width: number; height: number },
  opts?: { epoch?: number | null }
): { ok: boolean } {
  if (opts?.epoch != null && opts.epoch !== tgBoundsEpoch) return { ok: false };
  const offscreen =
    bounds.x <= -1000 || bounds.y <= -1000 || bounds.width < 32 || bounds.height < 32;
  if (!offscreen) {
    bounds = clampTgBoundsToMainWindow(bounds);
  }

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

  const entry = currentTgEnvironmentHash ? cachedTgViews.get(currentTgEnvironmentHash) : null;
  // darwin：hide 会 removeChildView；必须先挂回再 setBounds，否则 JS 仍跑、用户只看到 React 深色底。
  if (entry) attachCachedTgView(entry);
  const view = tgView;
  if (!view) return { ok: false };
  const prevBounds = lastGoodTgBounds;
  const boundsUnchanged = Boolean(
    prevBounds &&
    prevBounds.x === bounds.x &&
    prevBounds.y === bounds.y &&
    prevBounds.width === bounds.width &&
    prevBounds.height === bounds.height
  );
  safeTgViewSetBounds(view, bounds);
  if (!isCurrentTgViewLive()) return { ok: false };
  lastGoodTgBounds = { ...bounds };
  pendingTgBounds = null;
  // Host 首次校准到正尺寸时再露出（open 可能仍停在 0×0）
  safeTgViewSetVisible(view, true);
  if (entry) flushPendingTelegramLoad(entry, "set_bounds");
  // 尺寸未变时跳过 settle：健康检查轮询会反复 setBounds，重跑 settle 会把底栏裁掉一整拍
  if (boundsUnchanged) return { ok: true };
  depsRef?.diagLog("tg_bounds_applied", {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    no_chat_text_logged: true
  });
  // guest 内 window.innerHeight 常比 setBounds 矮一截；用 Host 高度强制 settle（自定义布局开启时）
  if (
    TG_CUSTOM_LAYOUT_ENABLED &&
    entry?.sessionReady &&
    bounds.height >= 32 &&
    bounds.width >= 32
  ) {
    void settleTelegramViewport(entry, "set_bounds", {
      forceW: bounds.width,
      forceH: bounds.height
    }).then((r) => {
      if (!r?.send_visible) scheduleTelegramViewportSettleUntilSendVisible(entry, "set_bounds");
    });
  }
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
    const bounds = resolveTgRevealBounds();
    pendingTgBounds = null;
    if (bounds) {
      safeTgViewSetBounds(tgView, bounds);
      lastGoodTgBounds = { ...bounds };
    }
    if (!isCurrentTgViewLive() || !tgView) return { ok: false };
    // 对齐 WA：即使尚无 bounds 也可 setVisible（0×0）；Host set-bounds 随后校准。
    safeTgViewSetVisible(tgView, true);
    const cur = currentTgEnvironmentHash ? cachedTgViews.get(currentTgEnvironmentHash) : null;
    if (cur) flushPendingTelegramLoad(cur, "show_view");
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

/** 抽屉/DLP 锁定：隐藏当前 TG 视图但不改 tgViewDesiredVisible（便于解锁后恢复）。 */
export function parkCurrentTelegramViewForOverlay(): { ok: boolean } {
  return hideCurrentTelegramView();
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
 * TTS 发送：挂载可注入的 guest，但放在屏外正尺寸区域。
 * 避免 setVisible(true)+屏幕 bounds 盖住「文字转语音」进度弹窗。
 */
function prepareTgForBackgroundSend(): { ok: boolean } {
  if (!isCurrentTgViewLive() || !tgView) return { ok: false };
  try {
    const entry = currentTgEnvironmentHash ? cachedTgViews.get(currentTgEnvironmentHash) : null;
    if (entry) attachCachedTgView(entry);
    if (!isCurrentTgViewLive() || !tgView) return { ok: false };
    const w =
      lastGoodTgBounds && lastGoodTgBounds.width >= 320 ? lastGoodTgBounds.width : 800;
    const h =
      lastGoodTgBounds && lastGoodTgBounds.height >= 240 ? lastGoodTgBounds.height : 600;
    safeTgViewSetBounds(tgView, { x: -10000, y: -10000, width: w, height: h });
    safeTgViewSetVisible(tgView, true);
    depsRef?.diagLog("tg_tts_background_send_ready", {
      width: w,
      height: h,
      no_chat_text_logged: true
    });
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

/**
 * 主题切换 / 抽屉关闭 / WebUI reload 后把当前 TG 视图重新挂回可见区域。
 * 不改变 tgViewDesiredVisible；仅在渲染层期望可见时恢复。
 */
export function restoreTelegramNativeView(reason = "restore"): { ok: boolean } {
  if (!tgViewDesiredVisible && !tgTtsSendForceVisible) return { ok: false };
  // TTS 强制期间且壳层仍要求隐藏：只保屏外注入，绝不抢回屏幕
  if (tgTtsSendForceVisible && !tgViewDesiredVisible) {
    return prepareTgForBackgroundSend();
  }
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
  // 已有存活视图：对齐 WA activate——attach + 立刻露出。
  attachCachedTgView(cached!);
  setCurrentTgView(cached!);
  tgViewDesiredVisible = true;
  const bounds = resolveTgRevealBounds();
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
    prepareTgForBackgroundSend();
    return;
  }
  // 恢复渲染进程期望可见性（弹窗仍开着时 desired=false → 继续隐藏，等弹窗关再露出）
  if (tgViewDesiredVisible) showCurrentTelegramView();
  else hideCurrentTelegramView();
}

export function setTelegramVisible(visible: boolean): { ok: boolean } {
  tgViewDesiredVisible = visible === true;
  if (tgTtsSendForceVisible) {
    // 发送中：壳层 hide 只记 desired，guest 留在屏外可注入；勿抬到屏幕盖弹窗
    if (!tgViewDesiredVisible) return prepareTgForBackgroundSend();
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
      entry.pendingLoadUrl = false;
      attachCachedTgView(entry);
      setCurrentTgView(entry);
    }
    // 重新加载时强制按「期望可见」恢复 bounds，避免停在 hide 的 -10000 白屏
    tgViewDesiredVisible = true;
    const bounds = resolveTgRevealBounds();
    pendingTgBounds = null;
    if (bounds) {
      safeTgViewSetBounds(view, bounds);
      lastGoodTgBounds = { ...bounds };
    }
    safeTgViewSetVisible(view, true);
    // 与 WA 一致：blank/chrome-error 上 soft reload 常无效，强制回到 TG 入口
    void wc.loadURL(telegramPlugin.url);
    depsRef?.diagLog("tg_reload", { hard: true, has_bounds: Boolean(bounds), no_chat_text_logged: true });
    sendTgStatus("loading");
    return { ok: true };
  } catch (e) {
    depsRef?.diagLog("tg_reload_error", { error: String(e).slice(0, 120), no_chat_text_logged: true });
    return { ok: false, error: String(e).slice(0, 120) };
  }
}

/**
 * 销毁全部缓存 TG WebContentsView（登出 / 强制更新等）。
 * 对齐 WA closeAllWhatsAppViews：无 accountEnvId 时不应只关「当前」而留下指纹缓存残影。
 */
export function closeAllTelegramEnvironments(reason = "close_all"): { ok: boolean } {
  const count = cachedTgViews.size;
  for (const entry of [...cachedTgViews.values()]) {
    try {
      destroyCachedTgView(entry);
    } catch {
      /* ignore */
    }
  }
  cachedTgViews.clear();
  setCurrentTgView(null);
  currentTgAccountEnvId = null;
  tgViewDesiredVisible = false;
  lastGoodTgBounds = null;
  pendingTgBounds = null;
  tgBoundsEpoch += 1;
  sendTgStatus("disabled");
  depsRef?.diagLog("tg_environments_closed", {
    reason,
    closed_count: count,
    no_chat_text_logged: true
  });
  return { ok: true };
}

export function closeTelegramEnvironment(accountEnvId?: string): { ok: boolean } {
  // 无 envId：彻底登出语义（关全部缓存，含指纹环境）
  if (!accountEnvId) {
    return closeAllTelegramEnvironments("close_environment");
  }
  let closedCurrent = false;
  for (const entry of [...cachedTgViews.values()]) {
    if (entry.accountEnvId !== accountEnvId) continue;
    const wasCurrent = currentTgEnvironmentHash === entry.environmentHash || tgView === entry.view;
    destroyCachedTgView(entry);
    if (wasCurrent) closedCurrent = true;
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
  // 始终先卸掉上一轮 insertCSS，避免自定义残留盖住原生 WebUI
  if (entry?.layoutCssKey) {
    try {
      await wc.removeInsertedCSS(entry.layoutCssKey);
    } catch {
      /* ignore */
    }
    entry.layoutCssKey = undefined;
  }
  if (!TG_CUSTOM_LAYOUT_ENABLED) {
    try {
      await wc.executeJavaScript(TG_CLEAR_CUSTOM_LAYOUT_JS, true);
    } catch {
      /* ignore */
    }
    depsRef?.diagLog("tg_custom_layout_disabled", { no_chat_text_logged: true });
    return;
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

/** 打开当前 TG WebContents DevTools（detach，与 WA 一致）。 */
export function openTelegramDevTools(): { ok: boolean; reason?: string } {
  const wc = getActiveTelegramWebContents();
  if (!wc || wc.isDestroyed()) return { ok: false, reason: "tg_not_open" };
  try {
    if (wc.isDevToolsOpened()) {
      wc.closeDevTools();
    }
    wc.openDevTools({ mode: "detach" });
    depsRef?.diagLog("tg_open_devtools", { no_chat_text_logged: true });
    return { ok: true };
  } catch {
    return { ok: false, reason: "open_failed" };
  }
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

export async function tgClearToast(): Promise<unknown> {
  return execTg(buildTgClearToastInjection());
}

export async function tgSendText(text: string): Promise<unknown> {
  return execTg(buildTgSendTextInjection(text));
}

export async function tgClearComposeText(): Promise<unknown> {
  return execTg(buildTgClearComposeTextInjection());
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

export async function tgConfigureOutbound(opts: {
  enabled?: boolean;
  target_lang?: string;
  source_lang?: string;
}): Promise<unknown> {
  setTgSafetyDesired({
    enabled: tgSafetyDesired.enabled,
    outbound_enabled: typeof opts.enabled === "boolean" ? opts.enabled : tgSafetyDesired.outbound_enabled,
    target_lang: opts.target_lang,
    source_lang: opts.source_lang
  });
  return execTg(
    buildTgOutboundConfigInjection({
      enabled: tgSafetyDesired.outbound_enabled,
      target_lang: opts.target_lang || tgSafetyDesired.target_lang,
      source_lang: opts.source_lang || tgSafetyDesired.source_lang
    })
  );
}

export async function tgReadCompose(): Promise<unknown> {
  return execTg(buildTgReadComposeInjection());
}

/** 译发确认对齐：输入栏相对 TG 页坐标 + 视图 bounds → 主窗口坐标。 */
export async function tgMeasureComposeAnchor(): Promise<{
  ok: boolean;
  error?: string;
  width?: number;
  height?: number;
  window_x?: number;
  window_y?: number;
  window_bottom?: number;
  platform?: string;
}> {
  try {
    if (!isCurrentTgViewLive() || !tgView || tgView.webContents.isDestroyed()) {
      return { ok: false, error: "tg_disabled", platform: "telegram" };
    }
    const page = (await execTg(buildTgMeasureComposeAnchorInjection())) as {
      ok?: boolean;
      error?: string;
      left?: number;
      top?: number;
      width?: number;
      height?: number;
      bottom?: number;
    };
    if (!page?.ok || !(Number(page.width) > 24)) {
      return { ok: false, error: page?.error || "no_compose", platform: "telegram" };
    }
    const view = tgView.getBounds();
    const left = Number(page.left) || 0;
    const top = Number(page.top) || 0;
    const bottom = Number(page.bottom) || top + (Number(page.height) || 0);
    return {
      ok: true,
      width: Math.round(Number(page.width)),
      height: Math.round(Number(page.height) || 0),
      window_x: Math.round(view.x + left),
      window_y: Math.round(view.y + top),
      window_bottom: Math.round(view.y + bottom),
      platform: "telegram"
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), platform: "telegram" };
  }
}

export async function tgSendTranslatedText(text: string): Promise<unknown> {
  return execTg(buildTgSendTranslatedTextInjection(text));
}

export async function tgTtsOutboundPreflight(text: string): Promise<unknown> {
  return execTg(buildTgTtsOutboundPreflightInjection(text));
}

export async function tgSendGuardStatus(): Promise<unknown> {
  return execTg(buildTgSendGuardStatusInjection());
}

export async function tgDrainSendGuardEvents(): Promise<unknown> {
  return execTg(buildTgSendGuardDrainInjection());
}

export async function tgEnableDeleteGuard(opts?: {
  ctx?: {
    user_id?: string;
    role?: string;
    tenant_id?: string;
    account_env_id?: string;
    conversation_fingerprint_hash?: string;
    delete_unrestricted?: boolean;
  };
}): Promise<unknown> {
  return execTg(buildTgDeleteGuardEnableInjection({ ctx: opts?.ctx }));
}

export async function tgDrainDeleteGuardEvents(): Promise<unknown> {
  return execTg(buildTgDeleteGuardDrainInjection());
}

export async function tgInstallSendGuardPolicies(
  rules: import("./wa-send-guard.js").SendGuardPolicyRule[]
): Promise<unknown> {
  return execTg(buildTgSendGuardPolicyInstallInjection(rules));
}

export async function tgInstallOutboundConfirmDismiss(bottomReservePx = 0): Promise<unknown> {
  return execTg(buildTgOutboundConfirmDismissInstallInjection(bottomReservePx));
}

export async function tgRemoveOutboundConfirmDismiss(): Promise<unknown> {
  return execTg(buildTgOutboundConfirmDismissRemoveInjection());
}

export async function tgInstallOutboundConfirmSession(): Promise<unknown> {
  return execTg(buildTgOutboundConfirmSessionInstallInjection());
}

export async function tgUninstallOutboundConfirmSession(): Promise<unknown> {
  return execTg(buildTgOutboundConfirmSessionUninstallInjection());
}

export async function tgEnableRecentDlp(opts?: import("./tg-recent-dlp.js").TgRecentDlpInstallOpts): Promise<unknown> {
  return execTg(buildTgRecentDlpEnableInjection(opts));
}

export async function tgDisableRecentDlp(): Promise<unknown> {
  return execTg(buildTgRecentDlpDisableInjection());
}

export async function tgUnlockRecentDlp(opts?: { role?: string }): Promise<unknown> {
  return execTg(buildTgRecentDlpUnlockInjection(opts));
}

export async function tgSnapshotRecentExclusions(): Promise<unknown> {
  return execTg(buildTgRecentDlpSnapshotExclusionsInjection());
}

export async function tgRestoreRecentDlpLock(): Promise<unknown> {
  return execTg(buildTgRecentDlpRestoreLockInjection());
}

export async function tgClearAiReviewPending(): Promise<unknown> {
  return execTg(buildTgRecentDlpClearAiReviewInjection());
}

export async function tgTakeAiReviewBlockedText(): Promise<unknown> {
  return execTg(buildTgRecentDlpTakeAiBlockedTextInjection());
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

export async function tgCheckRecentDlpAtSend(composeText: string): Promise<unknown> {
  return execTg(buildTgRecentDlpCheckAtSendInjection(composeText));
}

export async function tgSetRecentDlpExclusions(ids: string[]): Promise<unknown> {
  return execTg(buildTgRecentDlpSetExclusionsInjection(ids));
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
  recentDlp?: import("./tg-recent-dlp.js").TgRecentDlpInstallOpts;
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
    enabled: tgSafetyDesired.outbound_enabled,
    target_lang: opts?.target_lang || "en",
    source_lang: opts?.source_lang || "auto"
  });
  await tgEnableAutoRedaction();
  if (opts?.recentDlp) {
    await tgEnableRecentDlp({ ...opts.recentDlp, ctx: opts?.ctx });
  }
  await tgEnableDeleteGuard({ ctx: opts?.ctx });
}
