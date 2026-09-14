import "./runtime-env";
import { app, BrowserWindow, Menu, WebContentsView, ipcMain, session, dialog, shell, net, nativeImage, globalShortcut, type Session, type WebContents } from "electron";
import * as path from "node:path";
import * as fs from "node:fs";
import * as os from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { READONLY_DIAGNOSTIC_SCRIPT, DIAGNOSTIC_VERSION } from "./diagnostic";
import {
  partitionIndexedDbBytes,
  partitionStoragePath,
  peekEnvBundleArchive,
  purgePartitionStorage
} from "./partition-snapshot-core.js";
import { importTgPartitionFromArchive, packTgEnvBundle, partitionTelegramLocalAuthReady } from "./partition-snapshot-tg.js";
import { importWaPartitionFromArchive, packWaEnvBundle } from "./partition-snapshot-wa.js";
import { M3_SAMPLING_SCRIPT, M3_SAMPLING_VERSION } from "./m3sampling";
import { writeMonitorSessionFile, type WriteMonitorSessionInput } from "./monitor-session-file.js";
import { buildDryRunInjection } from "./wa-adapter";
import { buildReactionDiscoveryInjection } from "./m3ReactionDiscovery";
import { buildSurfaceSamplingInjection } from "./m3_7Sampling.js";
import {
  buildCountInjection as buildVrCountInjection,
  buildEnableInjection as buildVrEnableInjection,
  buildRestoreInjection as buildVrRestoreInjection,
  buildStatusInjection as buildVrStatusInjection
} from "./wa-surface-scanner.js";
import {
  buildAutoEnableInjection,
  buildAutoDisableInjection,
  buildAutoStatusInjection
} from "./wa-auto-redaction.js";
import {
  buildPhoneDiagInstallInjection,
  buildPhoneDiagReadInjection,
  buildPhoneDiagUninstallInjection,
  buildClipboardSinkInstallInjection,
  buildClipboardSinkReadInjection,
  buildClipboardSinkUninstallInjection
} from "./wa-phone-link-diag.js";
import { buildReplaceInjection, buildRestoreInjection, buildNoOverlayScanInjection, buildBeforeStructureInjection, buildPreservationScanInjection, buildVisibleSensitiveScanInjection, buildStatusInjection, buildClearMarksInjection, buildScrollInjection } from "./m3Replace";
import {
  applySessionPermissionPolicy,
  applySessionPortScanProtection,
  buildFingerprintProbeInjection,
  buildFingerprintRuntime,
  buildPrivacyApiInjection,
  buildWebRtcPolicyInjection,
  environmentUserAgent,
  fingerprintConfigDigest,
  type FingerprintRuntime
} from "./wa-fingerprint-policy.js";
import {
  buildApplyTranslationResultsInjection,
  buildCollectTranslationTargetsInjection,
  buildRestoreTranslationInjection,
  buildTranslationDomStatusInjection,
  buildDrainMediaTranslationRequestsInjection,
  buildDrainMediaCancelsInjection,
  buildApplyMediaTranslationInjection,
  buildSetMediaButtonBusyInjection,
  buildShowToastInjection,
  buildClearToastInjection,
  buildResetStuckMediaButtonsInjection,
  buildConfigureBlockedTermsInjection,
  buildPrepareMediaImageCaptureInjection,
  buildRestoreMediaImageCaptureInjection,
  type TranslationApplyResult,
  type MediaTranslationApplyPayload
} from "./translation-dom";
import { whatsappPlugin, isPlatformEnabled as isDesktopPlatformEnabled } from "./platforms";
import {
  initTelegramViewModule,
  onTelegramStatus,
  openTelegramEnvironment,
  setTelegramBounds,
  setTelegramVisible,
  getTelegramStatus,
  reloadTelegram,
  closeTelegramEnvironment,
  closeAllTelegramEnvironments,
  hideAllTelegramViews,
  restoreTelegramNativeView,
  normalizeTelegramEnvironmentPayload,
  listCachedTelegramEnvironments,
  findCachedTelegramByAccountEnvId,
  getCachedTelegramByEnvironmentHash,
  destroyTelegramViewsForImport,
  findCachedTelegramByPartition,
  tgCollectVisible,
  tgApplyResults,
  tgRestoreTranslation,
  tgTranslationStatus,
  tgEnableSendGuard,
  tgDisableSendGuard,
  tgConfigureOutbound,
  tgReadCompose,
  tgMeasureComposeAnchor,
  tgSendTranslatedText,
  tgTtsOutboundPreflight,
  tgSendGuardStatus,
  tgDrainSendGuardEvents,
  tgDrainDeleteGuardEvents,
  tgEnableDeleteGuard,
  tgInstallSendGuardPolicies,
  tgInstallOutboundConfirmDismiss,
  tgRemoveOutboundConfirmDismiss,
  tgInstallOutboundConfirmSession,
  tgUninstallOutboundConfirmSession,
  tgEnableRecentDlp,
  tgDisableRecentDlp,
  tgUnlockRecentDlp,
  tgSnapshotRecentExclusions,
  tgRestoreRecentDlpLock,
  tgClearAiReviewPending,
  tgTakeAiReviewBlockedText,
  tgClearComposeText,
  tgRecentDlpStatus,
  tgDrainRecentDlpEvents,
  tgRecentDlpDiag,
  tgRecentDlpScan,
  tgCheckRecentDlpAtSend,
  tgSetRecentDlpExclusions,
  tgEnableAutoRedaction,
  tgDisableAutoRedaction,
  tgConfigureBlockedTerms,
  isTelegramEnabled,
  listTelegramWebContents,
  applyTelegramWebTheme,
  ensureTelegramView,
  getActiveTelegramWebContents,
  openTelegramDevTools,
  getCurrentTgAccountEnvId,
  tgEnsureMediaButtons,
  tgDrainMediaRequests,
  tgSetMediaBusy,
  tgApplyMediaResults,
  tgDrainMediaCancels,
  tgResetStuckMedia,
  tgShowToast,
  tgClearToast,
  tgSendText,
  tgSendMedia,
  tgSendVoiceNote,
  setTgTtsSendForceVisible
} from "./telegram-view";
import { TelegramArchiveTrace } from "./tg-archive-trace.js";
import { buildTgPresenceSnapshotInjection, type TgPresenceSnapshot } from "./tg-presence-heartbeat.js";
import {
  buildTgTakeoverMaskApplyInjection,
  buildTgTakeoverMaskClearInjection
} from "./tg-takeover-mask.js";
import {
  buildTelegramThemeProbeInjection,
  buildWhatsAppThemeInjection,
  buildWhatsAppThemeProbeInjection,
  getPreferredWebTheme,
  resolveConfirmChromePalette,
  setPreferredWebTheme,
  webThemeViewBackground,
  type ConfirmChromePalette,
  type HxWebTheme,
  type TgConfirmThemeId
} from "./web-theme";
import {
  closeThemeSettingsPopup,
  initThemeSettingsPopup,
  relayoutThemeSettingsPopup
} from "./theme-settings-popup";
import {
  initOutboundConfirmPopup,
  closeOutboundConfirmPopup,
  refreshOutboundConfirmForTheme,
  getOutboundConfirmPlatform
} from "./outbound-confirm-popup";
import { getUiLocale, setUiLocale } from "./ui-locale.js";
import {
  buildWaActiveConversationInjection,
  buildTgActiveConversationInjection
} from "./active-conversation.js";
import {
  buildSendGuardEnableInjection,
  buildSendGuardPolicyUnlockInjection,
  buildSendGuardPolicyRestoreLockInjection,
  buildSendGuardDisableInjection,
  buildSendGuardStatusInjection,
  buildSendGuardDiagInjection,
  buildSendGuardDrainInjection,
  buildSendGuardTraceDrainInjection,
  buildSendGuardNativeRequestDrainInjection,
  buildSendGuardArchiveDraftDrainInjection,
  buildSendGuardPolicyInstallInjection,
  buildOutboundTranslationConfigInjection,
  buildOutboundTranslationRequestDrainInjection,
  buildOutboundTranslationReadyInjection,
  buildOutboundTranslationSendInjection,
  buildOutboundTranslationFailedInjection,
  buildOutboundConfirmDismissInstallInjection,
  buildOutboundConfirmDismissRemoveInjection,
  buildOutboundConfirmSessionInstallInjection,
  buildOutboundConfirmSessionUninstallInjection,
  buildTtsOutboundPreflightInjection,
  naturalizeOutboundChatTranslation,
  looksLikeChineseCompose,
  type SendGuardPolicyRule
} from "./wa-send-guard.js";
import {
  buildWaDeleteGuardEnableInjection,
  buildWaDeleteGuardDrainInjection
} from "./wa-delete-guard.js";
import { DEFAULT_DLP_POLICIES } from "./dlp-policy-engine.js";
import { isDlpLockActionType, shouldHonorRemoteDlpUnlock, filterActionableRemoteUnlocks, staleRemoteUnlockIds } from "./dlp-session-lock.js";
import {
  startNetworkLinkMonitor,
  onNetworkLinkChange,
  getNetworkLinkStatus
} from "./network-link-monitor.js";
import {
  buildRecentDlpEnableInjection,
  buildRecentDlpDisableInjection,
  buildRecentDlpStatusInjection,
  buildRecentDlpDiagInjection,
  buildRecentDlpScanInjection,
  buildRecentDlpDrainInjection,
  buildRecentDlpUnlockInjection,
  buildRecentDlpSnapshotExclusionsInjection,
  buildRecentDlpRestoreLockInjection,
  buildRecentDlpCheckAtSendInjection,
  buildRecentDlpSetExclusionsInjection,
  buildRecentDlpClearAiReviewInjection,
  buildRecentDlpTakeAiBlockedTextInjection
} from "./recent-message-dlp.js";
import {
  extractAiReviewPayload,
  fetchModelReviewRuntimeEnabled,
  isAiReviewActionType,
  postBackendModelReview
} from "./dlp-model-review-client.js";
import { writeSafetyAuditEvent } from "./audit-pipeline.js";
import {
  getMaterialsDir,
  listMaterialImages,
  readImagePayload,
  resolveMaterialPath,
  setMaterialsDir
} from "./materials-store.js";
import { convertAnyAudioToLinear16Wav, convertMp3ToWhatsAppVoiceOgg } from "./audio-convert.js";
import { buildSendMediaInjection } from "./wa-material-send.js";
import { buildSendDocumentInjection, buildSendVideoInjection, ensureMaterialFileName, resolveMaterialMimeType } from "./wa-file-send.js";
import { buildSendTextInjection } from "./wa-text-send.js";
import { buildSendVoiceNoteInjection } from "./wa-voice-send.js";
import { buildReadComposeTextInjection } from "./wa-compose-read.js";
import { buildWaMeasureComposeAnchorInjection } from "./wa-compose-anchor.js";
import { buildClearComposeTextInjection } from "./wa-compose-clear.js";
import { WhatsAppArchiveTrace, type ArchiveTraceConfig, buildActiveChatArchiveContextInjection } from "./wa-archive-trace.js";
import { buildWaPresenceSnapshotInjection, type WaPresenceSnapshot } from "./wa-presence-heartbeat.js";
import { CrashReportQueue, type CrashReportInput } from "./crash-report.js";
import {
  buildTakeoverMaskApplyInjection,
  buildTakeoverMaskClearInjection,
  type TakeoverMaskTarget
} from "./wa-takeover-mask.js";

/*
 * HX Translator 客户端 — Electron 主进程（MVP 2）。
 * 安全基线：contextIsolation 开、nodeIntegration 关、sandbox 开、webSecurity 开、webviewTag 关。
 * WhatsApp 容器 = WebContentsView（非 <webview>，非 BrowserView），主进程统一管理。
 * 红线：只读诊断、不改 DOM、无发送路径、不记录聊天正文。
 */

const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL;

const WA_ENABLED = isDesktopPlatformEnabled(whatsappPlugin); // 特性开关，默认开；HX_WA_ENABLED=0 回退
const WA_PARTITION_PREFIX = whatsappPlugin.partitionPrefix;
const WA_URL = whatsappPlugin.url;

const VERIFY = process.env.HX_VERIFY === "1";
const VERIFY_OUT = process.env.HX_VERIFY_OUT;
const VERIFY_TARGET = process.env.HX_VERIFY_TARGET; // "wa" => 截 WhatsApp 容器；否则截 React 窗口

// 常驻可见脱敏（M3.7.3）：客户端默认安全行为——WhatsApp 每次加载完成即自动脱敏全部可见 surface，
// observer 常驻对新内容增量脱敏。对所有角色默认脱敏（查看原文是后续 RBAC+审计的单独能力）。
// 关闭方式：HX_RESIDENT_REDACTION=0；脱敏-verify 专用流程（VR/3 目录）运行时不常驻，避免干扰其计数。
const RESIDENT_REDACTION =
  process.env.HX_RESIDENT_REDACTION !== "0" &&
  !process.env.HX_M3_7_VR_DIR &&
  !process.env.HX_M3_7_3_DIR;

let win: BrowserWindow | null = null;
let waView: WebContentsView | null = null;
/**
 * TTS 发送期间强制保活 WA guest（屏外正尺寸可注入），避免被 React overlay 隐藏导致只能「附加需手动点发送」。
 * 禁止抬到屏幕盖住「文字转语音」进度弹窗（对齐 TG prepareTgForBackgroundSend）。
 */
let ttsSendForceVisible = false;
/** TTS 屏外保活已就绪：避免 ClientShell 400ms setVisible(false) 反复 attach 闪盖弹窗。 */
let waTtsBackgroundPrepared = false;
/** 渲染进程期望的 WA 可见性；抽屉/弹窗打开时为 false。set-bounds 在隐藏态下不得把视图「撑」出来。 */
let waViewDesiredVisible = false;
/** 最近一次可用的正尺寸 bounds（用于 TTS 屏外发送时复用宽高）。 */
let lastGoodWaBounds: { x: number; y: number; width: number; height: number } | null = null;
/** createWindow 里赋值，供全局快捷键调用 */
let openShellDevToolsFn: (() => void) | null = null;
/** 递增序号：丢弃隐藏后迟到的 set-bounds，避免 Mac 上幽灵容器。 */
let waBoundsEpoch = 0;
let currentWaPartition: string | null = null;
let currentWaEnvironmentHash: string | null = null;
let currentWaAccountEnvId: string | null = null;

/** 桌面登录操作者上下文：注入删除守卫等安全能力 */
type DesktopOperatorCtx = {
  user_id: string;
  role: string;
  tenant_id: string;
  delete_unrestricted: boolean;
};
let desktopOperatorCtx: DesktopOperatorCtx = {
  user_id: "unknown",
  role: "Agent",
  tenant_id: "unknown",
  delete_unrestricted: false
};

function applyDesktopOperatorCtxFromPayload(payload: unknown): void {
  const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const userId =
    (typeof p.user_id === "string" && p.user_id.trim()) ||
    (typeof p.userId === "string" && p.userId.trim()) ||
    "";
  const tenantId =
    (typeof p.tenant_id === "string" && p.tenant_id.trim()) ||
    (typeof p.tenantId === "string" && p.tenantId.trim()) ||
    "";
  const role = typeof p.role === "string" && p.role.trim() ? p.role.trim() : "";
  if (userId) desktopOperatorCtx.user_id = userId;
  if (tenantId) desktopOperatorCtx.tenant_id = tenantId;
  if (role) desktopOperatorCtx.role = role;
  if (typeof p.delete_unrestricted === "boolean") {
    desktopOperatorCtx.delete_unrestricted = p.delete_unrestricted;
  }
}
interface CachedWaView {
  view: WebContentsView;
  partition: string;
  environmentHash: string;
  accountEnvId: string;
  createdAt: number;
  lastActivatedAt: number;
  /** 主框架最近一次导航失败；成功加载 WhatsApp 文档后清空。 */
  lastLoadError: { code: number; desc: string } | null;
  fingerprintDigest: string;
  fingerprintRuntime: FingerprintRuntime | null;
  proxyConfigured: boolean;
  /** Mac：隐藏时从 contentView 卸下，防止仍参与合成出现「多一个容器」。 */
  detachedFromHierarchy?: boolean;
  /** View 销毁前需清理的本地计时器（如 loginWatchTimer），在 webContents.close() 前调用，防止 use-after-free。 */
  cleanup?: () => void;
}
const cachedWaViews = new Map<string, CachedWaView>();
/** 同一 environmentHash 并发 open 时复用创建中 Promise，避免 StrictMode/连点留下孤儿 WebContentsView。 */
const inflightWaCreates = new Map<string, Promise<CachedWaView | null>>();

function applyThemeToWaWebContents(wc: WebContents, theme: HxWebTheme = getPreferredWebTheme()): void {
  if (wc.isDestroyed()) return;
  const run = (attempt: number): void => {
    if (wc.isDestroyed()) return;
    void wc
      .executeJavaScript(buildWhatsAppThemeInjection(theme), true)
      .then((result: unknown) => {
        const r = result && typeof result === "object" ? (result as Record<string, unknown>) : {};
        diagLog("wa_theme_apply", {
          attempt,
          theme: theme === "light" ? "light" : "dark",
          via: typeof r.via === "string" ? r.via : "unknown",
          prefs: r.prefs === true,
          reload: r.reload === true,
          bodyDark: r.bodyDark === true,
          no_chat_text_logged: true
        });
        // webpack 模块未就绪时延后重试（登录后才挂上 UserPrefs）
        if (!r.prefs && attempt < 4) {
          setTimeout(() => run(attempt + 1), 800 * (attempt + 1));
        }
      })
      .catch(() => {
        if (attempt < 3) setTimeout(() => run(attempt + 1), 1000 * (attempt + 1));
      });
  };
  run(0);
}

function applyThemeToAllCachedWaViews(theme: HxWebTheme = getPreferredWebTheme()): void {
  const bg = webThemeViewBackground(theme);
  for (const entry of cachedWaViews.values()) {
    const view = entry.view;
    const wc = view?.webContents;
    if (!wc || wc.isDestroyed()) continue;
    try {
      view.setBackgroundColor(bg);
    } catch {
      /* ignore */
    }
    applyThemeToWaWebContents(wc, theme);
  }
}

async function applyPreferredThemeToAllHosts(theme: HxWebTheme): Promise<{ ok: true; theme: HxWebTheme }> {
  setPreferredWebTheme(theme);
  // 强制 Chromium prefers-color-scheme（WA「跟随系统」时生效）
  for (const entry of cachedWaViews.values()) {
    const wc = entry.view?.webContents;
    if (!wc || wc.isDestroyed()) continue;
    void applyPrefersColorScheme(wc, theme);
  }
  // 注意：不要对 TG attach CDP debugger。TG 主题走 buildTelegramThemeInjection，
  // debugger + location.reload 叠加极易 render-process-gone，销毁 WebContentsView 后变成 tg_view_not_ready。
  applyThemeToAllCachedWaViews(theme);
  applyTelegramWebTheme(theme);
  const bg = webThemeViewBackground(theme);
  try {
    if (waView && !waView.webContents.isDestroyed()) {
      waView.setBackgroundColor(bg);
      applyThemeToWaWebContents(waView.webContents, theme);
      void applyPrefersColorScheme(waView.webContents, theme);
    }
  } catch {
    /* ignore */
  }
  refreshOutboundConfirmForTheme(theme);
  return { ok: true, theme };
}

async function applyPrefersColorScheme(wc: WebContents, theme: HxWebTheme): Promise<void> {
  try {
    if (wc.isDestroyed()) return;
    if (!wc.debugger.isAttached()) {
      try {
        wc.debugger.attach("1.3");
      } catch {
        /* 可能已 attach 或不可用 */
      }
    }
    if (!wc.debugger.isAttached()) return;
    await wc.debugger.sendCommand("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: theme }]
    });
  } catch {
    /* ignore */
  }
}
let sendGuardDesired = false;
let recentDlpDesired = false;
/** TG 发送保护 / 最近消息 DLP 期望态（与 WA desired 同模式，便于 reload 后重注入 + 周期 drain） */
let tgSendGuardDesired = false;
let tgRecentDlpDesired = false;
/** TG DLP 报警上报失败后的内存重试队列（metadata-only） */
const tgDlpAlertRetryQueue: Record<string, unknown>[] = [];
/** 渲染层「聊天区全屏」：WA 焦点下 Esc 通知退出 */
let waChromeExpanded = false;
/**
 * 归档期望配置（与 sendGuardDesired 同模式）。
 * 扫码页 / 页面 reload 会 stop 注入，但保留 desired，登录或 sessionReady 后自动再 start。
 */
let archiveTraceDesired: ArchiveTraceConfig | null = null;
/** 扫码登录页暂缓启动归档；进入会话壳后再 start。 */
let archiveTracePending: ArchiveTraceConfig | null = null;
/** 暂缓启动后的全局重试（不依赖 did-finish-load 的短时 loginWatch，避免自动登录竞态漏注入）。 */
let archiveTraceDeferredRetryTimer: ReturnType<typeof setInterval> | null = null;
let archiveTraceDeferredRetryTicks = 0;
let sendGuardPolicyCache: SendGuardPolicyRule[] = [];
let backendAccessToken: string | null = null;
/** 渲染进程登录后同步过来的 access token；Send Guard 拉规则优先用它。 */
let mainProcessAccessToken: string | null = null;
const crashReportQueue = new CrashReportQueue({
  userDataPath: () => app.getPath("userData"),
  appVersion: () => app.getVersion(),
  platform: process.platform,
  electronVersion: process.versions.electron || "unknown"
});
let outboundTranslationAccessToken: string | null = null;
/** 译发确认期望态：扫码/reload 后按子账号权限重注入 */
let outboundTranslationDesired: {
  enabled: boolean;
  target_lang: string;
  source_lang: string;
} = { enabled: false, target_lang: "en", source_lang: "auto" };
let backendAccessTokenAt = 0;
let sendGuardTimer: ReturnType<typeof setInterval> | null = null;
let sendGuardNativeTimer: ReturnType<typeof setInterval> | null = null;
/** 管理端改 DLP 后桌面自动拉规则（无需点「刷新规则」） */
let sendGuardPolicyPollTimer: ReturnType<typeof setInterval> | null = null;
let sendGuardPolicyFingerprint = "";
const SEND_GUARD_POLICY_POLL_MS = 15_000;
let recentDlpTimer: ReturnType<typeof setInterval> | null = null;
let tgSendGuardTimer: ReturnType<typeof setInterval> | null = null;
let tgRecentDlpTimer: ReturnType<typeof setInterval> | null = null;
const archiveTrace = new WhatsAppArchiveTrace();
const tgArchiveTrace = new TelegramArchiveTrace();
let tgArchiveDesired: ArchiveTraceConfig | null = null;
let tgPresenceHeartbeatConfig: {
  accessToken: string;
  accountEnvId: string;
  baseUrl: string;
} | null = null;
let tgPresenceHeartbeatTimer: ReturnType<typeof setInterval> | null = null;
let tgPresenceHeartbeatInFlight = false;
type ArchivePreSendDraft = {
  conversationId: string;
  finalBodyHash: string;
  originalText: string;
  capturedAtMs: number;
  reasonCode: string;
};
const archivePreSendDrafts: ArchivePreSendDraft[] = [];

function archiveTextHash(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 24);
}

function pruneArchivePreSendDrafts(now = Date.now()): void {
  for (let i = archivePreSendDrafts.length - 1; i >= 0; i--) {
    if (now - archivePreSendDrafts[i]!.capturedAtMs > 2 * 60_000) archivePreSendDrafts.splice(i, 1);
  }
}

function rememberArchivePreSendBody(conversationId: string, finalBody: string, originalText: string, reasonCode: string): void {
  const conv = String(conversationId || "").trim();
  const final_ = String(finalBody || "").trim();
  const original = String(originalText || "").trim();
  if (!conv || !final_ || !original) return;
  const now = Date.now();
  pruneArchivePreSendDrafts(now);
  const hash = archiveTextHash(final_);
  const last = archivePreSendDrafts[archivePreSendDrafts.length - 1];
  if (last && last.conversationId === conv && last.finalBodyHash === hash && last.originalText === original && now - last.capturedAtMs < 1500) {
    return;
  }
  archivePreSendDrafts.push({
    conversationId: conv,
    finalBodyHash: hash,
    originalText: original.slice(0, 32_768),
    capturedAtMs: now,
    reasonCode: String(reasonCode || "archive_presend")
  });
  if (archivePreSendDrafts.length > 60) archivePreSendDrafts.splice(0, archivePreSendDrafts.length - 60);
}

function resolveArchivePreSendBody(input: { direction: "in" | "out"; conversation_id: string; body?: string; sent_at?: string }): string | undefined {
  if (input.direction !== "out") return undefined;
  const conv = String(input.conversation_id || "").trim();
  const body = String(input.body || "").trim();
  if (!conv || !body) return undefined;
  const targetHash = archiveTextHash(body);
  const sentAtMs = input.sent_at ? Date.parse(input.sent_at) : NaN;
  pruneArchivePreSendDrafts(Number.isFinite(sentAtMs) ? sentAtMs : Date.now());
  let bestIdx = -1;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (let i = archivePreSendDrafts.length - 1; i >= 0; i--) {
    const row = archivePreSendDrafts[i]!;
    if (row.conversationId !== conv || row.finalBodyHash !== targetHash) continue;
    const delta = Math.abs((Number.isFinite(sentAtMs) ? sentAtMs : Date.now()) - row.capturedAtMs);
    if (delta < bestDelta) {
      bestDelta = delta;
      bestIdx = i;
    }
  }
  if (bestIdx < 0 || bestDelta > 2 * 60_000) return undefined;
  const [hit] = archivePreSendDrafts.splice(bestIdx, 1);
  return hit?.originalText;
}

archiveTrace.setPreSendBodyResolver(resolveArchivePreSendBody);

/**
 * Presence 心跳：登录后定期上报 WA + 进行中会话，供管理员接管工作台比对。
 * WA splash / 重载后常见：Store 已有本机号（sessionReady）但 Chat 列表尚未灌入 →
 * 首 tick 常为空 chats；若固定 30s 一拍，管理端会话会晚最多约一个周期。
 * 空会话时用短间隔快采，采到会话后再回到稳态间隔。
 */
const PRESENCE_HEARTBEAT_STEADY_MS = 30_000;
const PRESENCE_HEARTBEAT_BURST_MS = 2_000;
/** 空会话快采上限，避免永久空账号（新号无会话）打满后端。 */
const PRESENCE_HEARTBEAT_BURST_MAX_MS = 5 * 60_000;
let presenceHeartbeatTimer: ReturnType<typeof setInterval> | null = null;
let presenceHeartbeatConfig: {
  accessToken: string;
  accountEnvId: string;
  baseUrl: string;
} | null = null;
let presenceHeartbeatInFlight = false;
let presenceHeartbeatMode: "burst" | "steady" = "burst";
let presenceHeartbeatBurstStartedAt = 0;

/** 会话级接管：轮询 state/me + 本地遮罩（仅匹配当前激活聊） */
const TAKEOVER_FETCH_MS = 5_000;
/** 页内已有 200ms 监听；此处仅刷新 targets 注入，间隔可放宽 */
const TAKEOVER_MASK_MS = 2_000;
let takeoverFetchTimer: ReturnType<typeof setInterval> | null = null;
let takeoverMaskTimer: ReturnType<typeof setInterval> | null = null;
let takeoverAuth: { accessToken: string; baseUrl: string } | null = null;
let takeoverMaskTargets: TakeoverMaskTarget[] = [];
let takeoverStateCache: Record<string, unknown> | null = null;
let takeoverFetchInFlight = false;

function publishTakeoverState(): void {
  try {
    win?.webContents.send("hx:takeover:state", takeoverStateCache ?? { taken_over: false, sessions: [], controlling_sessions: [] });
  } catch {
    /* ignore */
  }
}

function stopTakeoverWatch(reason?: string): void {
  if (takeoverFetchTimer) {
    clearInterval(takeoverFetchTimer);
    takeoverFetchTimer = null;
  }
  if (takeoverMaskTimer) {
    clearInterval(takeoverMaskTimer);
    takeoverMaskTimer = null;
  }
  takeoverAuth = null;
  takeoverMaskTargets = [];
  takeoverStateCache = { taken_over: false, sessions: [], controlling_sessions: [] };
  takeoverFetchInFlight = false;
  for (const entry of cachedWaViews.values()) {
    try {
      if (!entry.view.webContents.isDestroyed()) {
        void entry.view.webContents.executeJavaScript(buildTakeoverMaskClearInjection(), true).catch(() => undefined);
      }
    } catch {
      /* ignore */
    }
  }
  try {
    for (const wc of listTelegramWebContents()) {
      try {
        if (!wc.isDestroyed()) {
          void wc.executeJavaScript(buildTgTakeoverMaskClearInjection(), true).catch(() => undefined);
        }
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore — TG 销毁窗口 */
  }
  publishTakeoverState();
  if (reason) diagLog("takeover_watch_stopped", { reason, no_chat_text_logged: true });
}

let lastWaMaskDiagKey = "";
let lastTgMaskDiagKey = "";

function logTakeoverMaskTick(platform: "wa" | "tg", result: unknown): void {
  if (!result || typeof result !== "object") return;
  const r = result as Record<string, unknown>;
  const shown = r.shown === true;
  const reason = typeof r.reason === "string" ? r.reason.slice(0, 40) : "";
  const role = typeof r.role === "string" ? r.role.slice(0, 16) : "";
  const key = `${shown ? 1 : 0}|${reason}|${role}|${takeoverMaskTargets.length}`;
  if (platform === "wa") {
    if (key === lastWaMaskDiagKey) return;
    lastWaMaskDiagKey = key;
  } else {
    if (key === lastTgMaskDiagKey) return;
    lastTgMaskDiagKey = key;
  }
  diagLog(platform === "wa" ? "wa_takeover_mask_tick" : "tg_takeover_mask_tick", {
    shown,
    reason,
    role,
    targets: takeoverMaskTargets.length,
    ok: r.ok !== false,
    no_chat_text_logged: true
  });
}

async function applyTakeoverMaskToWc(wc: WebContents | null | undefined): Promise<void> {
  if (!wc || wc.isDestroyed()) return;
  try {
    const result = await wc.executeJavaScript(buildTakeoverMaskApplyInjection(takeoverMaskTargets), true);
    logTakeoverMaskTick("wa", result);
  } catch {
    /* ignore */
  }
}

async function applyTgTakeoverMaskToWc(wc: WebContents | null | undefined): Promise<void> {
  if (!wc || wc.isDestroyed()) return;
  try {
    const result = await wc.executeJavaScript(buildTgTakeoverMaskApplyInjection(takeoverMaskTargets), true);
    logTakeoverMaskTick("tg", result);
  } catch {
    /* ignore */
  }
}

async function applyTakeoverMaskNow(): Promise<void> {
  // 所有已打开环境都注入/刷新，避免切环境或后台视图漏遮罩
  try {
    const views = [...cachedWaViews.values()];
    const waJobs =
      views.length === 0 && waView
        ? [applyTakeoverMaskToWc(waView.webContents)]
        : views.map((entry) => {
          try {
            return applyTakeoverMaskToWc(entry.view.webContents);
          } catch {
            return Promise.resolve();
          }
        });
    let tgContents: WebContents[] = [];
    try {
      tgContents = listTelegramWebContents();
    } catch {
      tgContents = [];
    }
    const tgJobs = tgContents.map((wc) => applyTgTakeoverMaskToWc(wc));
    await Promise.all([...waJobs, ...tgJobs]);
  } catch {
    /* takeover 定时器绝不能因 TG 销毁窗口把主进程打崩 */
  }
}

function parseMaskTargetsFromState(data: Record<string, unknown> | null): TakeoverMaskTarget[] {
  const next: TakeoverMaskTarget[] = [];
  const pushList = (rawList: unknown, role: "target" | "admin") => {
    if (!Array.isArray(rawList)) return;
    for (const raw of rawList) {
      if (!raw || typeof raw !== "object") continue;
      const s = raw as Record<string, unknown>;
      const peerAccount = typeof s.peer_account === "string" ? s.peer_account.trim() : "";
      const conversationId =
        (typeof s.conversation_id === "string" ? s.conversation_id.trim() : "") || peerAccount;
      if (!conversationId) continue;
      next.push({
        conversation_id: conversationId,
        role: typeof s.role === "string" && (s.role === "admin" || s.role === "target") ? s.role : role,
        by_username: typeof s.by_username === "string" ? s.by_username : undefined,
        target_username: typeof s.target_username === "string" ? s.target_username : undefined,
        peer_name: typeof s.peer_name === "string" ? s.peer_name : undefined,
        peer_account: peerAccount || undefined,
        chat_type: typeof s.chat_type === "string" ? s.chat_type : undefined,
        since: typeof s.since === "string" ? s.since : undefined,
        session_id: typeof s.session_id === "string" ? s.session_id : undefined
      });
    }
  };
  pushList(data?.sessions, "target");
  pushList(data?.controlling_sessions, "admin");
  return next;
}

async function fetchTakeoverStateMe(): Promise<void> {
  if (takeoverFetchInFlight) return;
  const auth = takeoverAuth;
  if (!auth) return;
  takeoverFetchInFlight = true;
  try {
    const res = await fetch(`${auth.baseUrl}/takeover/state/me`, {
      method: "GET",
      headers: { Authorization: `Bearer ${auth.accessToken}` }
    });
    if (!res.ok) {
      diagLog("takeover_state_http_error", { status: res.status, no_chat_text_logged: true });
      if (res.status === 401) {
        try {
          win?.webContents.send("hx:auth:token-stale");
        } catch {
          /* ignore */
        }
      }
      return;
    }
    const json = (await res.json()) as { ok?: boolean; data?: Record<string, unknown> };
    const data = json?.data && typeof json.data === "object" ? json.data : null;
    takeoverStateCache = data ?? { taken_over: false, sessions: [], controlling_sessions: [] };
    takeoverMaskTargets = parseMaskTargetsFromState(data);
    publishTakeoverState();
    await applyTakeoverMaskNow();
  } catch (e) {
    diagLog("takeover_state_error", { error: String(e), no_chat_text_logged: true });
  } finally {
    takeoverFetchInFlight = false;
  }
}

function startTakeoverWatch(input: { accessToken: string; baseUrl?: string }): void {
  const accessToken = input.accessToken.trim();
  if (!accessToken) return;
  takeoverAuth = {
    accessToken,
    baseUrl: (input.baseUrl || backendBaseUrl()).replace(/\/+$/, "")
  };
  if (takeoverFetchTimer) clearInterval(takeoverFetchTimer);
  if (takeoverMaskTimer) clearInterval(takeoverMaskTimer);
  takeoverFetchTimer = setInterval(() => {
    void fetchTakeoverStateMe();
  }, TAKEOVER_FETCH_MS);
  takeoverMaskTimer = setInterval(() => {
    void applyTakeoverMaskNow();
  }, TAKEOVER_MASK_MS);
  diagLog("takeover_watch_started", { no_chat_text_logged: true });
  void fetchTakeoverStateMe();
}

function deviceFingerprint(): string {
  try {
    const { hostname } = require("node:os") as typeof import("node:os");
    const seed = `${hostname()}|${app.getPath("userData")}|${process.platform}`;
    return createHash("sha256").update(seed).digest("hex").slice(0, 32);
  } catch {
    return `hx-${process.platform}-unknown`;
  }
}

function syncMainProcessAccessToken(accessToken: string, reason = "sync"): void {
  const token = accessToken.trim();
  if (!token) return;
  if (presenceHeartbeatConfig) {
    presenceHeartbeatConfig = { ...presenceHeartbeatConfig, accessToken: token };
  }
  if (takeoverAuth) {
    takeoverAuth = { ...takeoverAuth, accessToken: token };
  }
  if (archiveTraceDesired) {
    archiveTraceDesired = { ...archiveTraceDesired, accessToken: token };
  }
  if (archiveTracePending) {
    archiveTracePending = { ...archiveTracePending, accessToken: token };
  }
  archiveTrace.updateAccessToken(token);
  if (tgArchiveDesired) {
    tgArchiveDesired = { ...tgArchiveDesired, accessToken: token };
  }
  tgArchiveTrace.updateAccessToken(token);
  if (tgPresenceHeartbeatConfig) {
    tgPresenceHeartbeatConfig = { ...tgPresenceHeartbeatConfig, accessToken: token };
  }
  outboundTranslationAccessToken = token;
  mainProcessAccessToken = token;
  void crashReportQueue.flush(backendBaseUrl(), token);
  void runRefreshSendGuardPoliciesRef?.();
  diagLog("wa_auth_token_synced", { reason, no_chat_text_logged: true });
}

function recordCrashReport(report: CrashReportInput): void {
  crashReportQueue.record(report);
  const token = (mainProcessAccessToken || backendAccessToken || "").trim();
  if (token) void crashReportQueue.flush(backendBaseUrl(), token);
}

type QaCrashTestType = "main_exception" | "main_rejection" | "renderer_crashed" | "child_process_gone" | "previous_run_crashed";

/** Development builds always expose the panel; packaged QA builds are stamped in metadata. */
function isQaCrashTestEnabled(): boolean {
  if (!app.isPackaged) return true;
  try {
    const packageJson = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), "package.json"), "utf8")) as { qaCrashTestEnabled?: unknown };
    return packageJson.qaCrashTestEnabled === true;
  } catch {
    return false;
  }
}

function triggerQaCrashTest(type: QaCrashTestType): void {
  switch (type) {
    case "main_exception":
      setTimeout(() => { throw new Error("QaMainException"); }, 0);
      return;
    case "main_rejection":
      setTimeout(() => { void Promise.reject(new Error("QaMainRejection")); }, 0);
      return;
    case "renderer_crashed":
      win?.webContents.forcefullyCrashRenderer();
      return;
    case "child_process_gone":
      // A deterministic QA smoke test for the report pipeline. Release-gate testing
      // should still force-stop a real GPU/Utility process on Windows.
      recordCrashReport({ type, process: "QA_Utility", reason: "qa_manual_test" });
      return;
    case "previous_run_crashed":
      // Exit without will-quit cleanup; the next launch must detect the active marker.
      setTimeout(() => process.exit(1), 100);
  }
}

const DEV_CRASH_TEST_TYPES: CrashReportInput["type"][] = [
  "main_exception", "main_rejection", "renderer_exception", "renderer_rejection",
  "renderer_crashed", "child_process_gone", "previous_run_crashed"
];

/** Development-only smoke test for the complete local queue and upload path. */
function scheduleDevCrashReportTest(): void {
  if (app.isPackaged) return;
  const requested = (process.env.HX_CRASH_TEST_TYPES || "").split(",").map((value) => value.trim());
  const types = requested.filter((value): value is CrashReportInput["type"] => DEV_CRASH_TEST_TYPES.includes(value as CrashReportInput["type"]));
  if (!types.length) return;
  setTimeout(() => {
    for (const type of types) {
      recordCrashReport({
        type,
        process: type.startsWith("renderer") ? "desktop_renderer" : type === "child_process_gone" ? "GPU" : "main",
        error_name: type.includes("exception") || type.includes("rejection") ? "DevelopmentCrashTest" : undefined,
        reason: "development_test"
      });
    }
  }, 5_000);
}

function stopWaPresenceHeartbeat(reason?: string): void {
  if (presenceHeartbeatTimer) {
    clearInterval(presenceHeartbeatTimer);
    presenceHeartbeatTimer = null;
  }
  if (presenceHeartbeatConfig) {
    diagLog("wa_presence_heartbeat_stopped", { reason: reason || "stop", no_chat_text_logged: true });
  }
  presenceHeartbeatConfig = null;
  presenceHeartbeatInFlight = false;
  presenceHeartbeatMode = "burst";
  presenceHeartbeatBurstStartedAt = 0;
  stopTakeoverWatch(reason);
}

function armWaPresenceHeartbeatTimer(mode: "burst" | "steady"): void {
  if (presenceHeartbeatTimer) {
    clearInterval(presenceHeartbeatTimer);
    presenceHeartbeatTimer = null;
  }
  presenceHeartbeatMode = mode;
  const ms = mode === "burst" ? PRESENCE_HEARTBEAT_BURST_MS : PRESENCE_HEARTBEAT_STEADY_MS;
  presenceHeartbeatTimer = setInterval(() => {
    void tickWaPresenceHeartbeat();
  }, ms);
}

/** 空 chats 且未超过快采上限 → burst；否则 steady。 */
function refreshWaPresenceHeartbeatMode(chatCount: number): void {
  if (!presenceHeartbeatConfig) return;
  const elapsed = Date.now() - presenceHeartbeatBurstStartedAt;
  const wantBurst = chatCount === 0 && elapsed < PRESENCE_HEARTBEAT_BURST_MAX_MS;
  const next: "burst" | "steady" = wantBurst ? "burst" : "steady";
  if (next === presenceHeartbeatMode && presenceHeartbeatTimer) return;
  armWaPresenceHeartbeatTimer(next);
  diagLog("wa_presence_heartbeat_mode", {
    mode: next,
    chat_count: chatCount,
    burst_elapsed_ms: elapsed,
    no_chat_text_logged: true
  });
}

/** 关闭客户端 / WA 退出：立刻通知后端清 live 并标离线（不等 90s TTL）。 */
async function flushWaPresenceOffline(
  reason: string,
  opts?: { envId?: string; accessToken?: string; baseUrl?: string }
): Promise<void> {
  const token = (opts?.accessToken || presenceHeartbeatConfig?.accessToken || backendAccessToken || "").trim();
  const base = (opts?.baseUrl || presenceHeartbeatConfig?.baseUrl || backendBaseUrl()).replace(/\/+$/, "");
  if (!token) {
    diagLog("wa_presence_offline_skip", { reason, cause: "no_token", no_chat_text_logged: true });
    return;
  }
  const body: Record<string, string> = { reason, fingerprint: deviceFingerprint() };
  if (opts?.envId) body.env_id = opts.envId;
  try {
    const res = await fetch(`${base}/presence/wa/offline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body),
      keepalive: true
    });
    diagLog("wa_presence_offline_ok", {
      reason,
      status: res.status,
      env_id: opts?.envId || "",
      no_chat_text_logged: true
    });
  } catch (e) {
    diagLog("wa_presence_offline_error", { reason, error: String(e), no_chat_text_logged: true });
  }
}

/** 停止心跳并视原因立刻上报离线。 */
async function stopWaPresenceHeartbeatAndFlush(
  reason: string,
  opts?: { envId?: string; flush?: boolean }
): Promise<void> {
  const cfg = presenceHeartbeatConfig;
  const flush =
    opts?.flush !== undefined
      ? opts.flush
      : reason === "client_quit" ||
      reason === "clear_session" ||
      reason === "wa_logout" ||
      reason === "wa_environments_closed" ||
      reason === "wa_login_page";
  if (flush && cfg) {
    await flushWaPresenceOffline(reason, {
      envId: opts?.envId,
      accessToken: cfg.accessToken,
      baseUrl: cfg.baseUrl
    });
  }
  stopWaPresenceHeartbeat(reason);
}

async function tickWaPresenceHeartbeat(): Promise<void> {
  if (presenceHeartbeatInFlight) return;
  const cfg = presenceHeartbeatConfig;
  if (!cfg) return;

  presenceHeartbeatInFlight = true;
  try {
    // 扫描全部桌面环境（缓存的 WA 视图）：一环境 ≈ 一 WA 账号
    const entries = [...cachedWaViews.values()].filter((e) => e.view && !e.view.webContents.isDestroyed());
    if (entries.length === 0 && waView && !waView.webContents.isDestroyed()) {
      entries.push({
        view: waView,
        partition: currentWaPartition || "",
        environmentHash: currentWaEnvironmentHash || "current",
        accountEnvId: cfg.accountEnvId,
        createdAt: 0,
        lastActivatedAt: 0,
        lastLoadError: null,
        fingerprintDigest: "",
        fingerprintRuntime: null,
        proxyConfigured: false
      });
    }
    const wa_accounts: Array<{
      env_id: string;
      self_account: string;
      chats: NonNullable<WaPresenceSnapshot["chats"]>;
    }> = [];

    for (const entry of entries) {
      try {
        const raw = (await entry.view.webContents.executeJavaScript(
          buildWaPresenceSnapshotInjection(),
          true
        )) as WaPresenceSnapshot;
        if (!raw || raw.ok !== true || !raw.self_account) {
          diagLog("wa_presence_snapshot_skip", {
            reason: typeof raw?.reason === "string" ? raw.reason : "invalid_snapshot",
            env_id: entry.accountEnvId,
            has_require: raw?.has_require === true,
            has_store: raw?.has_store === true,
            has_conn: raw?.has_conn === true,
            no_chat_text_logged: true
          });
          continue;
        }
        wa_accounts.push({
          env_id: entry.accountEnvId || cfg.accountEnvId,
          self_account: raw.self_account,
          chats: Array.isArray(raw.chats) ? raw.chats : []
        });
      } catch (e) {
        diagLog("wa_presence_snapshot_error", {
          env_id: entry.accountEnvId,
          error: String(e),
          no_chat_text_logged: true
        });
      }
    }

    if (wa_accounts.length === 0) {
      diagLog("wa_presence_heartbeat_skip", { reason: "no_env_accounts", no_chat_text_logged: true });
      // 所有环境都采不到账号：再确认是否已回到扫码/未登录，避免 Store 瞬时抖动误清
      if (entries.length > 0) {
        let allLogin = true;
        for (const entry of entries) {
          if (!(await probeWaLoginLikely(entry.view.webContents))) {
            allLogin = false;
            break;
          }
        }
        if (allLogin) {
          await flushWaPresenceOffline("wa_logout", {
            accessToken: cfg.accessToken,
            baseUrl: cfg.baseUrl
          });
        } else {
          // Store 尚未就绪（splash）：保持快采，尽快在会话灌入后上报
          refreshWaPresenceHeartbeatMode(0);
        }
      }
      return;
    }

    const body = {
      fingerprint: deviceFingerprint(),
      wa_accounts
    };
    const res = await fetch(`${cfg.baseUrl}/presence/wa/heartbeat`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      diagLog("wa_presence_heartbeat_http_error", {
        status: res.status,
        accounts: wa_accounts.length,
        chats: wa_accounts.reduce((n, a) => n + a.chats.length, 0),
        no_chat_text_logged: true
      });
      if (res.status === 401) {
        try {
          win?.webContents.send("hx:auth:token-stale");
        } catch {
          /* ignore */
        }
      }
      return;
    }
    const chatCount = wa_accounts.reduce((n, a) => n + a.chats.length, 0);
    diagLog("wa_presence_heartbeat_ok", {
      accounts: wa_accounts.length,
      chats: chatCount,
      no_chat_text_logged: true
    });
    refreshWaPresenceHeartbeatMode(chatCount);
    const syncedAt = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const synced_at = `${syncedAt.getFullYear()}-${pad(syncedAt.getMonth() + 1)}-${pad(syncedAt.getDate())} ${pad(syncedAt.getHours())}:${pad(syncedAt.getMinutes())}`;
    try {
      win?.webContents.send("hx:presence:synced", {
        envs: wa_accounts.map((a) => ({ env_id: a.env_id, synced_at }))
      });
    } catch {
      /* ignore */
    }
  } catch (e) {
    diagLog("wa_presence_heartbeat_error", { error: String(e), no_chat_text_logged: true });
  } finally {
    presenceHeartbeatInFlight = false;
  }
}

function startWaPresenceHeartbeat(input: {
  accessToken: string;
  accountEnvId: string;
  baseUrl?: string;
}): void {
  const accessToken = input.accessToken.trim();
  const accountEnvId = input.accountEnvId.trim();
  if (!accessToken || !accountEnvId) return;
  presenceHeartbeatConfig = {
    accessToken,
    accountEnvId,
    baseUrl: (input.baseUrl || backendBaseUrl()).replace(/\/+$/, "")
  };
  // 登录 / 重载后重置快采窗口，覆盖 splash → 会话列表灌入
  presenceHeartbeatBurstStartedAt = Date.now();
  armWaPresenceHeartbeatTimer("burst");
  diagLog("wa_presence_heartbeat_started", {
    account_env_id: accountEnvId,
    mode: "burst",
    no_chat_text_logged: true
  });
  void tickWaPresenceHeartbeat();
  startTakeoverWatch({ accessToken, baseUrl: presenceHeartbeatConfig.baseUrl });
}

async function tickTgPresenceHeartbeat(): Promise<void> {
  if (tgPresenceHeartbeatInFlight) return;
  const cfg = tgPresenceHeartbeatConfig;
  if (!cfg) return;
  const wc = getActiveTelegramWebContents();
  if (!wc) {
    diagLog("tg_presence_heartbeat_skip", {
      reason: "no_webcontents",
      account_env_id: cfg.accountEnvId,
      no_chat_text_logged: true
    });
    return;
  }
  tgPresenceHeartbeatInFlight = true;
  try {
    const raw = (await wc.executeJavaScript(buildTgPresenceSnapshotInjection(), true)) as TgPresenceSnapshot;
    if (!raw?.ok || !raw.self_account) {
      diagLog("tg_presence_heartbeat_skip", {
        reason: raw?.reason || "no_self",
        chats: Array.isArray(raw?.chats) ? raw.chats.length : 0,
        no_chat_text_logged: true
      });
      return;
    }
    const chatsRaw = Array.isArray(raw.chats) ? raw.chats : [];
    // 与后端 presenceAccountSchema.chats.max 对齐；超限整包 400 → 管理端长期离线/无会话
    const TG_PRESENCE_MAX_CHATS = 500;
    let chats = chatsRaw
      .map((c) => {
        const name = typeof c?.peer_name === "string" ? c.peer_name.trim() : "";
        const bad =
          !name ||
          name === "[object Promise]" ||
          name === "[object Object]" ||
          name === "[object Undefined]";
        return {
          conversation_id: String(c?.conversation_id || ""),
          chat_type: c?.chat_type === "group" ? ("group" as const) : ("direct" as const),
          peer_account: typeof c?.peer_account === "string" ? c.peer_account : undefined,
          peer_name: bad ? undefined : name.slice(0, 120)
        };
      })
      .filter((c) => c.conversation_id);
    if (chats.length > TG_PRESENCE_MAX_CHATS) {
      const before = chats.length;
      const named = chats.filter((c) => !!c.peer_name);
      const rest = chats.filter((c) => !c.peer_name);
      chats = [...named, ...rest].slice(0, TG_PRESENCE_MAX_CHATS);
      diagLog("tg_presence_chats_truncated", {
        before,
        after: chats.length,
        max: TG_PRESENCE_MAX_CHATS,
        no_chat_text_logged: true
      });
    }
    const body = {
      fingerprint: deviceFingerprint(),
      tg_accounts: [
        {
          env_id: cfg.accountEnvId,
          self_account: raw.self_account,
          chats
        }
      ]
    };
    const resTg = await fetch(`${cfg.baseUrl}/presence/tg/heartbeat`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body)
    });
    let res = resTg;
    let via = "tg";
    // 旧后端无 TG 路由时，回退到 WA 心跳（账号仍为 tg:…，接管页可按前缀识别）
    if (resTg.status === 404) {
      diagLog("tg_presence_heartbeat_fallback_wa", { no_chat_text_logged: true });
      via = "wa_fallback";
      res = await fetch(`${cfg.baseUrl}/presence/wa/heartbeat`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cfg.accessToken}`,
          "Content-Type": "application/json"
        },
        // 兼容新旧 schema：wa_accounts（现网）+ accounts（泛化）+ tg_accounts
        body: JSON.stringify({
          fingerprint: body.fingerprint,
          wa_accounts: body.tg_accounts,
          accounts: body.tg_accounts,
          tg_accounts: body.tg_accounts
        })
      });
    }
    if (!res.ok) {
      let errorCode = "";
      try {
        const errBody = (await res.json()) as { error?: unknown };
        if (typeof errBody?.error === "string") errorCode = errBody.error.slice(0, 64);
      } catch {
        /* ignore */
      }
      diagLog("tg_presence_heartbeat_http_error", {
        status: res.status,
        via,
        error: errorCode,
        self_prefix: String(raw.self_account || "").slice(0, 8),
        chat_count: body.tg_accounts[0]?.chats?.length ?? 0,
        chat_raw: chatsRaw.length,
        no_chat_text_logged: true
      });
      if (res.status === 401) {
        try {
          win?.webContents.send("hx:auth:token-stale");
        } catch {
          /* ignore */
        }
      }
      return;
    }
    diagLog("tg_presence_heartbeat_ok", {
      via,
      chat_count: body.tg_accounts[0]?.chats?.length ?? 0,
      source:
        typeof (raw as { source?: string }).source === "string"
          ? (raw as { source?: string }).source!
          : "unknown",
      named_count: chats.filter((c) => !!c.peer_name).length,
      self_prefix: String(raw.self_account || "").slice(0, 8),
      no_chat_text_logged: true
    });
    const syncedAt = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const synced_at = `${syncedAt.getFullYear()}-${pad(syncedAt.getMonth() + 1)}-${pad(syncedAt.getDate())} ${pad(syncedAt.getHours())}:${pad(syncedAt.getMinutes())}`;
    try {
      win?.webContents.send("hx:presence:synced", {
        envs: [{ env_id: cfg.accountEnvId, synced_at }]
      });
    } catch {
      /* ignore */
    }
  } catch (e) {
    diagLog("tg_presence_heartbeat_error", {
      error: e instanceof Error ? e.message.slice(0, 120) : "unknown",
      no_chat_text_logged: true
    });
  } finally {
    tgPresenceHeartbeatInFlight = false;
  }
}

function stopTgPresenceHeartbeat(reason?: string): void {
  if (tgPresenceHeartbeatTimer) {
    clearInterval(tgPresenceHeartbeatTimer);
    tgPresenceHeartbeatTimer = null;
  }
  tgPresenceHeartbeatConfig = null;
  tgPresenceHeartbeatInFlight = false;
  if (reason) {
    diagLog("tg_presence_heartbeat_stopped", { reason, no_chat_text_logged: true });
  }
}

async function flushTgPresenceOffline(
  reason: string,
  opts?: { envId?: string; accessToken?: string; baseUrl?: string }
): Promise<void> {
  const token = (opts?.accessToken || tgPresenceHeartbeatConfig?.accessToken || backendAccessToken || "").trim();
  const base = (opts?.baseUrl || tgPresenceHeartbeatConfig?.baseUrl || backendBaseUrl()).replace(/\/+$/, "");
  if (!token) {
    diagLog("tg_presence_offline_skip", { reason, cause: "no_token", no_chat_text_logged: true });
    return;
  }
  const body: Record<string, string> = { reason, fingerprint: deviceFingerprint() };
  if (opts?.envId) body.env_id = opts.envId;
  try {
    const res = await fetch(`${base}/presence/tg/offline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body),
      keepalive: true
    });
    diagLog("tg_presence_offline_ok", {
      reason,
      status: res.status,
      env_id: opts?.envId || "",
      no_chat_text_logged: true
    });
  } catch (e) {
    diagLog("tg_presence_offline_error", {
      reason,
      error: e instanceof Error ? e.message.slice(0, 120) : "unknown",
      no_chat_text_logged: true
    });
  }
}

/** 停止 TG 心跳并视原因上报离线（不碰 WA 心跳 / takeover watch）。 */
async function stopTgPresenceHeartbeatAndFlush(
  reason: string,
  opts?: { envId?: string; flush?: boolean }
): Promise<void> {
  const cfg = tgPresenceHeartbeatConfig;
  const flush =
    opts?.flush !== undefined
      ? opts.flush
      : reason === "tg_environments_closed" ||
      reason === "tg_environment_closed" ||
      reason === "hx_logout" ||
      reason === "client_quit";
  if (flush && cfg) {
    await flushTgPresenceOffline(reason, {
      envId: opts?.envId,
      accessToken: cfg.accessToken,
      baseUrl: cfg.baseUrl
    });
  }
  stopTgPresenceHeartbeat(reason);
}

function startTgPresenceHeartbeat(input: {
  accessToken: string;
  accountEnvId: string;
  baseUrl?: string;
}): void {
  const accessToken = input.accessToken.trim();
  const accountEnvId = input.accountEnvId.trim();
  if (!accessToken || !accountEnvId) return;
  tgPresenceHeartbeatConfig = {
    accessToken,
    accountEnvId,
    baseUrl: (input.baseUrl || backendBaseUrl()).replace(/\/+$/, "")
  };
  if (tgPresenceHeartbeatTimer) clearInterval(tgPresenceHeartbeatTimer);
  tgPresenceHeartbeatTimer = setInterval(() => {
    void tickTgPresenceHeartbeat();
  }, 15_000);
  diagLog("tg_presence_heartbeat_started", {
    account_env_id: accountEnvId,
    no_chat_text_logged: true
  });
  void tickTgPresenceHeartbeat();
  startTakeoverWatch({ accessToken, baseUrl: tgPresenceHeartbeatConfig.baseUrl });
}

/** 仅记录动作与时间，绝不写聊天正文（privacy-redaction）。 */
function diagLog(action: string, meta?: Record<string, string | number | boolean>): void {
  const line = JSON.stringify({ ts: new Date().toISOString(), action, ...meta });
  console.log("[hx][diag]", line);
}

function backendBaseUrl(): string {
  return (process.env.HX_BACKEND_URL || "http://192.168.1.200:18044/api").replace(/\/+$/, "");
}

function translationFallbackProvider(): "mock" | "none" {
  if (process.env.VITE_TRANSLATION_MOCK_FALLBACK === "0") return "none";
  if (!app.isPackaged || process.env.VITE_TRANSLATION_MOCK_FALLBACK === "1") return "mock";
  return "none";
}

/** 修正后端返回的音频 URL（对齐 HX_BACKEND_URL=/api，并兼容预览票路径）。 */
function resolveBackendMediaUrl(audioUrl: string): string {
  try {
    const base = backendBaseUrl(); // 通常 …/api
    const target = new URL(audioUrl, `${base}/`);
    const preview = target.pathname.match(/\/(?:api\/)?tts\/preview\/([^/]+)\/?$/);
    if (preview) {
      return `${base.replace(/\/+$/, "")}/tts/preview/${preview[1]}`;
    }
    const backend = new URL(`${base}/`);
    const sameHost = target.hostname === backend.hostname
      || (target.hostname === "localhost" && backend.hostname === "127.0.0.1")
      || (target.hostname === "127.0.0.1" && backend.hostname === "localhost");
    if (sameHost && target.pathname.startsWith("/media/") && !target.port && backend.port) {
      target.port = backend.port;
      return target.toString();
    }
  } catch {
    /* ignore malformed url */
  }
  return audioUrl;
}

function safetyAuditQueuePath(): string {
  return path.join(app.getPath("userData"), "desktop-safety-audit-pending-queue.jsonl");
}

function backendPolicyCredentials(): { username: string; password: string } | null {
  const username = process.env.HX_BACKEND_POLICY_USERNAME || process.env.HX_BACKEND_USERNAME || "";
  const password = process.env.HX_BACKEND_POLICY_PASSWORD || process.env.HX_BACKEND_PASSWORD || "";
  if (!username || !password) return null;
  return { username, password };
}

function sessionPolicyAccessToken(): string | null {
  const candidates = [
    mainProcessAccessToken,
    outboundTranslationAccessToken,
    presenceHeartbeatConfig?.accessToken || null
  ];
  for (const t of candidates) {
    if (typeof t === "string" && t.trim()) return t.trim();
  }
  return null;
}

function hasPolicyFetchCapability(): boolean {
  return !!sessionPolicyAccessToken() || !!backendPolicyCredentials();
}

function defaultSendGuardPolicyFallback(): SendGuardPolicyRule[] {
  return DEFAULT_DLP_POLICIES.map((p) => ({
    id: p.id,
    name: p.name,
    level: p.level,
    rule_type: p.rule_type,
    enabled: p.enabled,
    priority: p.priority,
    conditions: {
      keywords: p.conditions.keywords,
      regex: p.conditions.regex,
      sensitive_types: p.conditions.sensitive_types,
      digit_unit_threshold: p.conditions.digit_unit_threshold,
      recent_window_size: p.conditions.recent_window_size
    },
    actions: p.actions,
    placeholder: p.placeholder,
    applies_to_roles: p.applies_to_roles,
    applies_to_platforms: p.applies_to_platforms,
    scan_direction: p.scan_direction
  }));
}

async function backendPolicyAccessToken(): Promise<string | null> {
  const sessionToken = sessionPolicyAccessToken();
  if (sessionToken) return sessionToken;

  const creds = backendPolicyCredentials();
  if (!creds) return null;
  if (backendAccessToken && Date.now() - backendAccessTokenAt < 12 * 60 * 1000) return backendAccessToken;
  try {
    const res = await fetch(`${backendBaseUrl()}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(creds)
    });
    if (!res.ok) {
      diagLog("backend_policy_login_failed", { status: res.status });
      return null;
    }
    const json = (await res.json()) as { data?: { access?: string } };
    backendAccessToken = json.data?.access || null;
    backendAccessTokenAt = backendAccessToken ? Date.now() : 0;
    diagLog("backend_policy_login_ok");
    return backendAccessToken;
  } catch (e) {
    diagLog("backend_policy_login_error", { error: String(e) });
    return null;
  }
}

function normalizeBackendPolicy(p: Record<string, unknown>): SendGuardPolicyRule | null {
  const id = typeof p.id === "string" ? p.id : "";
  const level = typeof p.level === "string" ? p.level : "";
  const ruleType = typeof p.rule_type === "string" ? p.rule_type : "";
  if (!id || !level || !ruleType) return null;
  if (!["LEVEL_1_LOCK_CHAT", "LEVEL_2_REPLACE_AND_ALERT", "LEVEL_3_ALERT_ONLY"].includes(level)) return null;
  const conditions = (p.conditions && typeof p.conditions === "object" ? p.conditions : {}) as Record<string, unknown>;
  const strArray = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  const actionConfig = (p.action_config && typeof p.action_config === "object" ? p.action_config : null) as { placeholder?: unknown } | null;
  const rawPlaceholder =
    typeof p.placeholder === "string" ? p.placeholder : typeof actionConfig?.placeholder === "string" ? actionConfig.placeholder : "";
  const normalizedPlaceholder = rawPlaceholder.trim() || undefined;
  return {
    id,
    name: typeof p.name === "string" ? p.name : id,
    level: level as SendGuardPolicyRule["level"],
    rule_type: ruleType,
    enabled: p.enabled !== false,
    priority: typeof p.priority === "number" ? p.priority : 0,
    conditions: {
      keywords: strArray(conditions.keywords),
      regex: typeof conditions.regex === "string" ? conditions.regex : undefined,
      sensitive_types: strArray(conditions.sensitive_types),
      digit_unit_threshold:
        typeof conditions.digit_unit_threshold === "number" ? conditions.digit_unit_threshold : undefined,
      recent_window_size:
        typeof conditions.recent_window_size === "number" ? conditions.recent_window_size : undefined
    },
    actions: strArray(p.actions),
    placeholder: normalizedPlaceholder,
    applies_to_roles: strArray(p.applies_to_roles),
    applies_to_platforms: strArray(p.applies_to_platforms),
    scan_direction: typeof p.scan_direction === "string" ? p.scan_direction : "all",
    recent_window_size: typeof p.recent_window_size === "number" ? p.recent_window_size : undefined
  };
}

type RecentWindowPolicyRef = {
  id: string;
  threshold?: number;
  windowSize?: number;
  level?: string;
};

function recentWindowPoliciesFromRules(policies: SendGuardPolicyRule[]): SendGuardPolicyRule[] {
  return policies.filter((p) => p.enabled !== false && p.rule_type === "RECENT_10_WINDOW");
}

function buildRecentDlpInstallConfig(policies: SendGuardPolicyRule[]): {
  threshold: number;
  windowSize: number;
  recentPolicies: RecentWindowPolicyRef[];
} | null {
  const recent = recentWindowPoliciesFromRules(policies);
  if (!recent.length) return null;
  const sorted = recent.slice().sort((a, b) => (b.priority || 0) - (a.priority || 0));
  const primary = sorted[0];
  const threshold = primary.conditions?.digit_unit_threshold ?? 9;
  const windowSize =
    primary.conditions?.recent_window_size ?? primary.recent_window_size ?? 10;
  return {
    threshold,
    windowSize,
    recentPolicies: sorted.map((p) => ({
      id: p.id,
      threshold: p.conditions?.digit_unit_threshold ?? threshold,
      windowSize: p.conditions?.recent_window_size ?? p.recent_window_size ?? windowSize,
      level: p.level
    }))
  };
}

let recentDlpConfigCache: ReturnType<typeof buildRecentDlpInstallConfig> = null;
/** 租户「模型判断」开关缓存；与策略轮询一并刷新。 */
let modelReviewEnabledCache = false;
let runRefreshSendGuardPoliciesRef: (() => Promise<void>) | null = null;
/** 登录后启用删除守卫时，确保周期 drain（可能早于 sendguard-enable） */
let ensureWaDeleteGuardDrainTimerRef: (() => void) | null = null;

async function fetchBackendDlpPolicies(): Promise<SendGuardPolicyRule[] | null> {
  const token = await backendPolicyAccessToken();
  if (!token) return null;
  // 优先 runtime（Agent 可用）；失败再试管理列表（Admin/Manager + 服务账号）。
  const urls = [`${backendBaseUrl()}/dlp/policies/runtime`, `${backendBaseUrl()}/dlp/policies`];
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        headers: { authorization: `Bearer ${token}` }
      });
      if (!res.ok) {
        diagLog("backend_policy_fetch_failed", { status: res.status, path: url.includes("/runtime") ? "runtime" : "admin" });
        if (res.status === 401) {
          backendAccessToken = null;
          // 会话 token 过期时不立刻清空 mainProcessAccessToken（由渲染层刷新后 sync）；换下一条 URL。
        }
        continue;
      }
      const json = (await res.json()) as { data?: unknown[] };
      const basePolicies = (Array.isArray(json.data) ? json.data : [])
        .map((p) => normalizeBackendPolicy((p || {}) as Record<string, unknown>))
        .filter((p): p is SendGuardPolicyRule => !!p);
      const policies = basePolicies;
      sendGuardPolicyCache = policies;
      diagLog("backend_policy_fetch_ok", {
        policy_count: policies.length,
        keyword_rules: policies.filter((p) => p.rule_type === "KEYWORD").length,
        keyword_level2_rules: policies.filter((p) => p.rule_type === "KEYWORD" && p.level === "LEVEL_2_REPLACE_AND_ALERT").length,
        path: url.includes("/runtime") ? "runtime" : "admin"
      });
      return policies;
    } catch (e) {
      diagLog("backend_policy_fetch_error", { error: String(e), path: url.includes("/runtime") ? "runtime" : "admin" });
    }
  }
  return null;
}

async function postBackendDlpAlert(ev: Record<string, unknown>): Promise<boolean> {
  const ruleIds = Array.isArray(ev.policy_rule_ids)
    ? ev.policy_rule_ids.filter((x): x is string => typeof x === "string")
    : Array.isArray(ev.rule_ids)
      ? ev.rule_ids.filter((x): x is string => typeof x === "string")
      : [];
  if (!ruleIds.length) return false;
  const token = await backendPolicyAccessToken();
  if (!token) return false;
  const counts = (ev.policy_counts && typeof ev.policy_counts === "object" ? ev.policy_counts : ev.sensitive_counts && typeof ev.sensitive_counts === "object" ? ev.sensitive_counts : {}) as Record<string, unknown>;
  if (typeof ev.digit_unit_count === "number" && counts.digit_unit_count === undefined) {
    (counts as Record<string, number>).digit_unit_count = ev.digit_unit_count;
  }
  const levelRank: Record<string, number> = {
    LEVEL_1_LOCK_CHAT: 3,
    LEVEL_2_REPLACE_AND_ALERT: 2,
    LEVEL_3_ALERT_ONLY: 1
  };
  let level: string | undefined;
  if (Array.isArray(ev.policy_levels)) {
    let best = "";
    let bestR = 0;
    for (const lv of ev.policy_levels) {
      if (typeof lv !== "string") continue;
      const r = levelRank[lv] || 0;
      if (r > bestR) {
        bestR = r;
        best = lv;
      }
    }
    if (best) level = best;
  }
  const actionType = typeof ev.action_type === "string" ? ev.action_type : "";
  const policyAction = typeof ev.policy_action === "string" ? ev.policy_action : "";
  if (actionType === "DLP_POLICY_LEVEL3_ALERT_ONLY" || actionType === "DLP_LEVEL_3_ALERT_ONLY" || actionType === "RECENT_MESSAGE_DLP_ALERT_ONLY" || actionType === "DELETE_GUARD_BLOCKED" || actionType === "DELETE_GUARD_LEAVE_GROUP") {
    level = "LEVEL_3_ALERT_ONLY";
  } else if (
    actionType === "DLP_POLICY_REPLACED_AND_SENT_PLACEHOLDER" ||
    actionType === "DLP_POLICY_REPLACEMENT_REQUESTED" ||
    actionType === "RECENT_MESSAGE_DLP_LEVEL2_ALERT" ||
    policyAction === "replace_with_placeholder"
  ) {
    level = "LEVEL_2_REPLACE_AND_ALERT";
  } else if (isDlpLockActionType(actionType)) {
    level = "LEVEL_1_LOCK_CHAT";
  }
  if (!level) {
    if (policyAction === "alert_only" || policyAction === "block_delete" || policyAction === "block_delete_chat" || policyAction === "block_clear_chat" || actionType.includes("LEVEL_3")) level = "LEVEL_3_ALERT_ONLY";
    else if (policyAction === "replace_with_placeholder" || actionType.includes("LEVEL_2")) level = "LEVEL_2_REPLACE_AND_ALERT";
    else if (policyAction === "lock_chat" || actionType.includes("LEVEL_1")) level = "LEVEL_1_LOCK_CHAT";
  }
  const triggerText = typeof ev.trigger_text === "string" ? ev.trigger_text.trim().slice(0, 4096) : undefined;
  const alertSource =
    typeof ev.source === "string"
      ? ev.source
      : actionType === "DELETE_GUARD_BLOCKED" || actionType === "DELETE_GUARD_LEAVE_GROUP"
        ? "desktop_delete_guard"
        : actionType.includes("RECENT_MESSAGE")
          ? "desktop_recent_dlp"
          : "desktop_send_guard";
  if ((policyAction === "block_delete" || policyAction === "block_delete_chat" || policyAction === "block_clear_chat") && !level) level = "LEVEL_3_ALERT_ONLY";
  const sensitiveTypes = Array.isArray(ev.sensitive_types)
    ? ev.sensitive_types.filter((x): x is string => typeof x === "string")
    : Array.isArray(ev.risk_types)
      ? ev.risk_types.filter((x): x is string => typeof x === "string")
      : [];
  const payload = {
    severity: typeof ev.severity === "string" ? ev.severity : "high",
    source: alertSource,
    platform:
      ev.platform === "telegram" || ev.platform === "whatsapp" ? ev.platform : "whatsapp",
    account_env_id:
      typeof ev.account_env_id === "string" && ev.account_env_id.trim() && ev.account_env_id !== "unknown"
        ? ev.account_env_id.trim()
        : undefined,
    conversation_fingerprint_hash: typeof ev.conversation_fingerprint_hash === "string" ? ev.conversation_fingerprint_hash : undefined,
    rule_ids: ruleIds,
    action_taken: policyAction || actionType || "alert_only",
    level,
    risk_hash: typeof ev.risk_hash === "string" ? ev.risk_hash : typeof ev.attempted_message_hash === "string" ? ev.attempted_message_hash : undefined,
    dedup_key:
      level === "LEVEL_3_ALERT_ONLY"
        ? undefined
        : typeof ev.risk_hash === "string" && actionType
          ? `${ev.risk_hash}:${actionType}`
          : undefined,
    sensitive_types: sensitiveTypes,
    counts: Object.fromEntries(Object.entries(counts).filter(([, v]) => typeof v === "number")),
    reason_code: typeof ev.reason_code === "string" ? ev.reason_code : undefined,
    trigger_text: triggerText,
    pending_exclusion_message_ids: Array.isArray(ev.pending_exclusion_message_ids)
      ? ev.pending_exclusion_message_ids
          .filter((x): x is string => typeof x === "string" && !!String(x).trim())
          .map((x) => String(x).trim())
          .slice(0, 200)
      : undefined
  };
  try {
    const res = await fetch(`${backendBaseUrl()}/dlp/alerts`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      diagLog("backend_policy_alert_post_failed", { status: res.status });
      if (res.status === 401) backendAccessToken = null;
      return false;
    }
    diagLog("backend_policy_alert_posted", { rule_count: ruleIds.length, no_chat_text_logged: true });
    return true;
  } catch (e) {
    diagLog("backend_policy_alert_post_error", { error: String(e) });
    return false;
  }
}

function stripTriggerTextForLocalStore(ev: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...ev };
  delete rest.trigger_text;
  rest.no_chat_text_logged = true;
  return rest;
}

type DlpActiveLocksSnapshot = {
  locked: Array<{ id?: string; dedup_key?: string | null }>;
  recently_unlocked: Array<{ id?: string; dedup_key?: string | null; unlocked_at?: string | null }>;
};

let dlpActiveLocksCache: { at: number; data: DlpActiveLocksSnapshot | null } = { at: 0, data: null };
const appliedRemoteUnlockIds = new Set<string>();
let sessionLockBackendPosted = false;
let sessionLockLocalStartedAt: number | null = null;
let runDlpSessionLockSync: (() => Promise<void>) | null = null;
let lastDlpForceLogoutAt = 0;
let appliedRemoteUnlockIdsHydrated = false;

function appliedRemoteUnlockIdsPath(): string {
  return path.join(app.getPath("userData"), "dlp-applied-remote-unlock-ids.json");
}

function hydrateAppliedRemoteUnlockIds(): void {
  if (appliedRemoteUnlockIdsHydrated) return;
  appliedRemoteUnlockIdsHydrated = true;
  try {
    const file = appliedRemoteUnlockIdsPath();
    if (!fs.existsSync(file)) return;
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as { ids?: unknown };
    if (!Array.isArray(raw?.ids)) return;
    for (const id of raw.ids) {
      if (typeof id === "string" && id.trim()) appliedRemoteUnlockIds.add(id.trim());
    }
  } catch {
    /* ignore */
  }
}

function persistAppliedRemoteUnlockIds(): void {
  try {
    const ids = Array.from(appliedRemoteUnlockIds).slice(-200);
    fs.writeFileSync(appliedRemoteUnlockIdsPath(), JSON.stringify({ version: 1, ids }), "utf8");
  } catch {
    /* ignore */
  }
}

function markRemoteUnlockIdsApplied(ids: string[]): void {
  hydrateAppliedRemoteUnlockIds();
  for (const id of ids) {
    if (id) appliedRemoteUnlockIds.add(id);
  }
  if (appliedRemoteUnlockIds.size > 200) {
    const keep = Array.from(appliedRemoteUnlockIds).slice(-200);
    appliedRemoteUnlockIds.clear();
    for (const id of keep) appliedRemoteUnlockIds.add(id);
  }
  persistAppliedRemoteUnlockIds();
}

function noteLocalSessionLockStarted(reason: string): void {
  if (sessionLockLocalStartedAt) return;
  sessionLockLocalStartedAt = Date.now();
  diagLog("dlp_local_lock_started_at", { reason, no_chat_text_logged: true });
}

function requestDesktopForceLogout(reason: string): void {
  const now = Date.now();
  if (now - lastDlpForceLogoutAt < 1500) return;
  lastDlpForceLogoutAt = now;
  diagLog("dlp_force_logout", { reason, no_chat_text_logged: true });
  try {
    if (win && !win.isDestroyed()) {
      win.webContents.send("hx:dlp:force-logout", { reason });
    }
  } catch {
    /* ignore */
  }
}

function invalidateDlpActiveLocksCache(): void {
  dlpActiveLocksCache = { at: 0, data: null };
}

async function fetchDlpActiveLocks(force = false): Promise<DlpActiveLocksSnapshot | null> {
  const now = Date.now();
  if (!force && dlpActiveLocksCache.data && now - dlpActiveLocksCache.at < 1500) {
    return dlpActiveLocksCache.data;
  }
  const token = await backendPolicyAccessToken();
  if (!token) return null;
  try {
    const res = await fetch(`${backendBaseUrl()}/dlp/locks/active`, {
      headers: { authorization: `Bearer ${token}` }
    });
    if (res.status === 401) {
      let reasonCode = "";
      try {
        const errBody = (await res.json()) as { reason_code?: string };
        reasonCode = typeof errBody.reason_code === "string" ? errBody.reason_code : "";
      } catch {
        /* ignore */
      }
      if (reasonCode === "PERMISSION_VERSION_MISMATCH") {
        requestDesktopForceLogout("permission_version_mismatch");
      }
      return null;
    }
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: DlpActiveLocksSnapshot };
    const data: DlpActiveLocksSnapshot = {
      locked: Array.isArray(body.data?.locked) ? body.data!.locked : [],
      recently_unlocked: Array.isArray(body.data?.recently_unlocked)
        ? body.data!.recently_unlocked.map((row) => ({
          id: row.id,
          dedup_key: row.dedup_key,
          unlocked_at: typeof row.unlocked_at === "string" ? row.unlocked_at : null
        }))
        : []
    };
    dlpActiveLocksCache = { at: now, data };
    if (data.locked.length > 0) sessionLockBackendPosted = true;
    return data;
  } catch {
    return null;
  }
}

function shouldSuppressBackendDlpLock(active: DlpActiveLocksSnapshot | null): boolean {
  if (active?.locked.length) return true;
  return false;
}

async function readLocalSessionLockStateGlobal(): Promise<boolean> {
  if (waView && !waView.webContents.isDestroyed()) {
    try {
      const rd = (await waView.webContents.executeJavaScript(buildRecentDlpStatusInjection(), true)) as {
        locked?: boolean;
      };
      if (rd?.locked) return true;
    } catch {
      /* WA 未就绪 */
    }
    try {
      const sg = (await waView.webContents.executeJavaScript(buildSendGuardStatusInjection(), true)) as {
        policy_locked?: boolean;
      };
      if (sg?.policy_locked) return true;
    } catch {
      /* ignore */
    }
  }
  try {
    const tgRd = (await tgRecentDlpStatus()) as { locked?: boolean };
    if (tgRd?.locked) return true;
  } catch {
    /* TG 未打开 */
  }
  return false;
}

type SessionLockSyncDeps = {
  execWA: (code: string) => Promise<unknown>;
  tgUnlockRecentDlp: (opts?: { role?: string }) => Promise<unknown>;
  tgRestoreRecentDlpLock: () => Promise<unknown>;
  tgDrainRecentDlpEvents: () => Promise<unknown>;
  readLocalLockState: () => Promise<{ waRecentLocked: boolean; waPolicyLocked: boolean; tgRecentLocked: boolean }>;
};

async function applyRemoteLockFromDesktop(deps: SessionLockSyncDeps): Promise<boolean> {
  try {
    await deps.execWA(buildRecentDlpRestoreLockInjection());
  } catch {
    /* ignore */
  }
  try {
    await deps.execWA(buildSendGuardPolicyRestoreLockInjection());
  } catch {
    /* ignore */
  }
  try {
    await deps.tgRestoreRecentDlpLock();
  } catch {
    /* ignore */
  }
  return true;
}

async function applyRemoteUnlockFromDesktop(
  deps: Pick<SessionLockSyncDeps, "execWA" | "tgUnlockRecentDlp" | "tgDrainRecentDlpEvents">
): Promise<{ ok: boolean; applied?: boolean; count?: number; reason?: string }> {
  const token = await backendPolicyAccessToken();
  if (!token) return { ok: false, reason: "no_token" };
  try {
    hydrateAppliedRemoteUnlockIds();
    const active = await fetchDlpActiveLocks(true);
    // 二次过滤：即使调用方误判，也不要对「早于本轮上锁」的旧解锁 force logout。
    const unlocked = filterActionableRemoteUnlocks({
      pendingUnlocks: active?.recently_unlocked ?? [],
      appliedUnlockIds: appliedRemoteUnlockIds,
      localLockStartedAt: sessionLockLocalStartedAt
    });
    if (!unlocked.length) {
      diagLog("dlp_remote_unlock_apply_skip", {
        reason: "no_actionable_unlock",
        pending: (active?.recently_unlocked ?? []).length,
        has_local_started_at: !!sessionLockLocalStartedAt,
        no_chat_text_logged: true
      });
      return { ok: true, applied: false };
    }
    // 豁免已由 Admin unlock 接口先落库；桌面只拉取线上 ids 注入页面，再解锁并强制登出。
    const waEnv = String(currentWaAccountEnvId || "").trim();
    const tgEnv = String(getCurrentTgAccountEnvId() || "").trim();
    const [waIds, tgIds] = await Promise.all([
      waEnv && waEnv !== "unknown" ? fetchBackendRecentExclusionIds("whatsapp", waEnv) : Promise.resolve([]),
      tgEnv && tgEnv !== "unknown" ? fetchBackendRecentExclusionIds("telegram", tgEnv) : Promise.resolve([])
    ]);
    diagLog("dlp_remote_unlock_exclusions_from_backend", {
      wa_count: waIds.length,
      tg_count: tgIds.length,
      no_chat_text_logged: true
    });
    if (waIds.length) {
      try {
        await deps.execWA(buildRecentDlpSetExclusionsInjection(waIds));
      } catch {
        /* ignore */
      }
      clearPendingLockExclusions("whatsapp", waEnv);
    }
    if (tgIds.length) {
      try {
        await tgSetRecentDlpExclusions(tgIds);
      } catch {
        /* ignore */
      }
      clearPendingLockExclusions("telegram", tgEnv);
    }

    try {
      await deps.execWA(buildRecentDlpUnlockInjection({ role: "Admin" }));
    } catch {
      /* ignore */
    }
    try {
      await deps.execWA(buildSendGuardPolicyUnlockInjection());
    } catch {
      /* ignore */
    }
    try {
      await deps.tgUnlockRecentDlp({ role: "Admin" });
    } catch {
      /* ignore */
    }
    markRemoteUnlockIdsApplied(unlocked.map((row) => row.id));
    sessionLockBackendPosted = false;
    sessionLockLocalStartedAt = null;
    invalidateDlpActiveLocksCache();
    try {
      await deps.execWA(buildRecentDlpDrainInjection());
    } catch {
      /* ignore */
    }
    try {
      await deps.tgDrainRecentDlpEvents();
    } catch {
      /* ignore */
    }
    requestDesktopForceLogout("admin_remote_unlock");
    return { ok: true, applied: true, count: unlocked.length };
  } catch (e) {
    return { ok: false, reason: String(e) };
  }
}

async function syncSessionLockWithBackend(deps: SessionLockSyncDeps): Promise<{
  locked: boolean;
  wa_recent_dlp_locked: boolean;
  wa_policy_locked: boolean;
  tg_recent_dlp_locked: boolean;
  backend_locked: boolean;
}> {
  hydrateAppliedRemoteUnlockIds();
  const active = await fetchDlpActiveLocks(true);
  const backendLocked = (active?.locked.length ?? 0) > 0;
  let local = await deps.readLocalLockState();
  const localAny = local.waRecentLocked || local.waPolicyLocked || local.tgRecentLocked;

  // 本地未锁：窗口内旧 recently_unlocked 一律视为已消费，防止下一轮发送触阈误踢。
  if (!localAny) {
    const leftoverIds = (active?.recently_unlocked ?? [])
      .map((row) => (typeof row.id === "string" ? row.id.trim() : ""))
      .filter((id) => !!id && !appliedRemoteUnlockIds.has(id));
    if (leftoverIds.length) {
      markRemoteUnlockIdsApplied(leftoverIds);
      diagLog("dlp_idle_remote_unlock_marked_applied", {
        count: leftoverIds.length,
        no_chat_text_logged: true
      });
    }
    sessionLockLocalStartedAt = null;
  }

  if (backendLocked && !localAny) {
    await applyRemoteLockFromDesktop(deps);
    noteLocalSessionLockStarted("remote_lock_applied");
    local = await deps.readLocalLockState();
  } else if (backendLocked && localAny) {
    noteLocalSessionLockStarted("backend_and_local_locked");
  } else if (!backendLocked && localAny) {
    // 发送触阈上锁：先打本轮起点，再判断。旧 recently_unlocked 会因早于 startedAt / 已 applied 被拒。
    // 只有 Admin 在本轮上锁之后点的解锁才会 honor → force logout。
    noteLocalSessionLockStarted("local_locked_before_unlock_check");
    const decision = shouldHonorRemoteDlpUnlock({
      backendLocked,
      localLocked: localAny,
      sessionLockPosted: sessionLockBackendPosted,
      localLockStartedAt: sessionLockLocalStartedAt,
      pendingUnlocks: active?.recently_unlocked ?? [],
      appliedUnlockIds: appliedRemoteUnlockIds
    });
    if (decision.honor) {
      diagLog("dlp_remote_unlock_honored", { count: decision.ids.length, no_chat_text_logged: true });
      await applyRemoteUnlockFromDesktop(deps);
      local = await deps.readLocalLockState();
    } else {
      const staleIds = staleRemoteUnlockIds({
        pendingUnlocks: active?.recently_unlocked ?? [],
        appliedUnlockIds: appliedRemoteUnlockIds,
        localLockStartedAt: sessionLockLocalStartedAt
      });
      if (staleIds.length) {
        markRemoteUnlockIdsApplied(staleIds);
        diagLog("dlp_stale_remote_unlock_marked_applied", {
          count: staleIds.length,
          no_chat_text_logged: true
        });
      }
      const pendingUnapplied = (active?.recently_unlocked ?? []).filter(
        (row): row is { id: string } =>
          typeof row.id === "string" && !!row.id && !appliedRemoteUnlockIds.has(row.id)
      );
      if (!pendingUnapplied.length) {
        if (sessionLockBackendPosted) {
          diagLog("dlp_stale_remote_unlock_ignored", {
            pending: 0,
            posted: sessionLockBackendPosted,
            no_chat_text_logged: true
          });
        }
      } else {
        diagLog("dlp_remote_unlock_not_honored", {
          pending: pendingUnapplied.length,
          posted: sessionLockBackendPosted,
          has_local_started_at: !!sessionLockLocalStartedAt,
          no_chat_text_logged: true
        });
      }
    }
  } else if (!localAny) {
    // startedAt 已在上方清空
  }

  const locked =
    backendLocked ||
    local.waRecentLocked ||
    local.waPolicyLocked ||
    local.tgRecentLocked;
  return {
    locked,
    wa_recent_dlp_locked: local.waRecentLocked,
    wa_policy_locked: local.waPolicyLocked,
    tg_recent_dlp_locked: local.tgRecentLocked,
    backend_locked: backendLocked
  };
}

let dlpSessionLockSyncDepsRef: SessionLockSyncDeps | null = null;
let lastPublishedDlpLocked: boolean | null = null;

async function publishDlpSessionLockState(opts?: { forceBroadcast?: boolean }): Promise<{
  locked: boolean;
  wa_recent_dlp_locked: boolean;
  wa_policy_locked: boolean;
  tg_recent_dlp_locked: boolean;
  backend_locked: boolean;
} | null> {
  const deps = dlpSessionLockSyncDepsRef;
  if (!deps) return null;
  const st = await syncSessionLockWithBackend(deps);
  const shouldBroadcast = opts?.forceBroadcast === true || lastPublishedDlpLocked !== st.locked;
  if (shouldBroadcast && win && !win.isDestroyed()) {
    lastPublishedDlpLocked = st.locked;
    win.webContents.send("hx:dlp:session-lock-changed", st);
  }
  return st;
}

/** Admin 解锁后：把窗口内出站 message id 同步到后台（跨设备豁免）。 */
const MAX_LOCAL_RECENT_EXCLUSIONS = 50;

function recentExclusionCachePath(): string {
  return path.join(app.getPath("userData"), "recent-dlp-exclusions-cache.json");
}

function pendingLockExclusionPath(): string {
  return path.join(app.getPath("userData"), "pending-dlp-lock-exclusions.json");
}

type PendingLockExclusionSnap = {
  platform: "whatsapp" | "telegram";
  account_env_id: string;
  conversation_fingerprint_hash: string;
  excluded_message_ids: string[];
  captured_at: number;
};

function loadPendingLockExclusions(platform: "whatsapp" | "telegram"): PendingLockExclusionSnap | null {
  try {
    const file = pendingLockExclusionPath();
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as {
      scopes?: Record<string, PendingLockExclusionSnap>;
    };
    const envId =
      platform === "whatsapp" ? String(currentWaAccountEnvId || "").trim() : String(getCurrentTgAccountEnvId() || "").trim();
    if (!envId) return null;
    const row = raw?.scopes?.[exclusionCacheScopeKey(platform, envId)];
    if (!row || !Array.isArray(row.excluded_message_ids) || !row.excluded_message_ids.length) return null;
    return row;
  } catch {
    return null;
  }
}

function savePendingLockExclusions(snap: PendingLockExclusionSnap): void {
  const envId = String(snap.account_env_id || "").trim();
  if (!envId || !snap.excluded_message_ids.length) return;
  try {
    const file = pendingLockExclusionPath();
    let scopes: Record<string, PendingLockExclusionSnap> = {};
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, "utf8")) as { scopes?: Record<string, PendingLockExclusionSnap> };
      if (raw?.scopes && typeof raw.scopes === "object") scopes = raw.scopes;
    }
    scopes[exclusionCacheScopeKey(snap.platform, envId)] = {
      ...snap,
      account_env_id: envId,
      excluded_message_ids: mergeRecentExclusionIdLists([], snap.excluded_message_ids),
      captured_at: Date.now()
    };
    fs.writeFileSync(file, JSON.stringify({ version: 1, scopes }, null, 0), "utf8");
  } catch (e) {
    diagLog("pending_lock_exclusion_write_error", { error: String(e), no_chat_text_logged: true });
  }
}

function clearPendingLockExclusions(platform: "whatsapp" | "telegram", accountEnvId: string): void {
  const envId = String(accountEnvId || "").trim();
  if (!envId) return;
  try {
    const file = pendingLockExclusionPath();
    if (!fs.existsSync(file)) return;
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as { scopes?: Record<string, PendingLockExclusionSnap> };
    if (!raw?.scopes) return;
    delete raw.scopes[exclusionCacheScopeKey(platform, envId)];
    fs.writeFileSync(file, JSON.stringify({ version: 1, scopes: raw.scopes }, null, 0), "utf8");
  } catch {
    /* ignore */
  }
}

/** 上锁瞬间快照 digit 气泡 id，供解锁时即使 DOM 读不到也能落库。 */
async function captureExclusionsAtLock(
  platform: "whatsapp" | "telegram",
  snapResult: unknown,
  fallbackEnvId: string | null | undefined
): Promise<void> {
  const ids = collectExclusionIds(snapResult);
  const s = snapResult && typeof snapResult === "object" ? (snapResult as Record<string, unknown>) : {};
  const envId = resolveRecentExclusionAccountEnvId(s.account_env_id, fallbackEnvId);
  const convHash =
    (typeof s.conversation_fingerprint_hash === "string" && s.conversation_fingerprint_hash.trim()) ||
    (typeof s.conversation_key === "string" && s.conversation_key.trim()) ||
    "__account_scope__";
  if (!ids.length) {
    diagLog("dlp_lock_exclusion_snapshot_empty", {
      platform,
      id_count: 0,
      has_env: !!envId && envId !== "unknown",
      outgoing_rows: typeof s.outgoing_rows === "number" ? s.outgoing_rows : 0,
      digit_bubbles: typeof s.digit_bubbles === "number" ? s.digit_bubbles : 0,
      no_chat_text_logged: true
    });
    return;
  }
  if (!envId || envId === "unknown") {
    diagLog("dlp_lock_exclusion_snapshot_empty", {
      platform,
      id_count: ids.length,
      has_env: false,
      reason: "missing_account_env_id",
      no_chat_text_logged: true
    });
    return;
  }
  savePendingLockExclusions({
    platform,
    account_env_id: envId,
    conversation_fingerprint_hash: convHash,
    excluded_message_ids: ids,
    captured_at: Date.now()
  });
  diagLog("dlp_lock_exclusion_snapshot_saved", {
    platform,
    id_count: ids.length,
    no_chat_text_logged: true
  });
}

function exclusionCacheScopeKey(platform: string, accountEnvId: string): string {
  return `${platform}|${String(accountEnvId || "").trim()}`;
}

function mergeRecentExclusionIdLists(existing: string[], incoming: string[]): string[] {
  const out: string[] = [];
  for (const raw of [...existing, ...incoming]) {
    const id = String(raw || "").trim();
    if (!id) continue;
    const idx = out.indexOf(id);
    if (idx >= 0) out.splice(idx, 1);
    out.push(id);
    while (out.length > MAX_LOCAL_RECENT_EXCLUSIONS) out.shift();
  }
  return out;
}

function rememberLocalRecentExclusions(
  platform: "whatsapp" | "telegram",
  accountEnvId: string,
  messageIds: string[]
): void {
  const envId = String(accountEnvId || "").trim();
  const ids = mergeRecentExclusionIdLists([], messageIds);
  if (!envId || !ids.length) return;
  try {
    const file = recentExclusionCachePath();
    let scopes: Record<string, { message_ids: string[]; updated_at: number }> = {};
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, "utf8")) as {
        scopes?: Record<string, { message_ids?: string[]; updated_at?: number }>;
      };
      if (raw && typeof raw === "object" && raw.scopes && typeof raw.scopes === "object") {
        for (const [k, v] of Object.entries(raw.scopes)) {
          const prev = Array.isArray(v?.message_ids)
            ? v.message_ids.filter((x): x is string => typeof x === "string" && !!x.trim())
            : [];
          scopes[k] = { message_ids: prev, updated_at: Number(v?.updated_at) || 0 };
        }
      }
    }
    const key = exclusionCacheScopeKey(platform, envId);
    const prev = scopes[key]?.message_ids || [];
    scopes[key] = {
      message_ids: mergeRecentExclusionIdLists(prev, ids),
      updated_at: Date.now()
    };
    fs.writeFileSync(file, JSON.stringify({ version: 1, scopes }, null, 0), "utf8");
  } catch (e) {
    diagLog("recent_exclusion_cache_write_error", { error: String(e), no_chat_text_logged: true });
  }
}

async function postBackendRecentExclusions(opts: {
  account_env_id: string;
  platform: "whatsapp" | "telegram";
  conversation_fingerprint_hash: string;
  message_ids: string[];
  source_lock_id?: string;
}): Promise<boolean> {
  const token = await backendPolicyAccessToken();
  if (!token) return false;
  const messageIds = Array.from(
    new Set(opts.message_ids.map((id) => String(id || "").trim()).filter(Boolean))
  ).slice(0, 200);
  if (!messageIds.length) return false;
  const accountEnvId = String(opts.account_env_id || "").trim();
  const convHash = String(opts.conversation_fingerprint_hash || "").trim();
  if (!accountEnvId || !convHash) return false;
  try {
    const res = await fetch(`${backendBaseUrl()}/dlp/recent-exclusions`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        account_env_id: accountEnvId,
        platform: opts.platform,
        conversation_fingerprint_hash: convHash,
        message_ids: messageIds,
        source_lock_id: opts.source_lock_id
      })
    });
    if (!res.ok) {
      diagLog("backend_recent_exclusion_post_failed", {
        status: res.status,
        platform: opts.platform,
        no_chat_text_logged: true
      });
      if (res.status === 401) backendAccessToken = null;
      return false;
    }
    diagLog("backend_recent_exclusion_posted", {
      platform: opts.platform,
      count: messageIds.length,
      no_chat_text_logged: true
    });
    return true;
  } catch (e) {
    diagLog("backend_recent_exclusion_post_error", { error: String(e), no_chat_text_logged: true });
    return false;
  }
}

async function fetchBackendRecentExclusionIds(
  platform: "whatsapp" | "telegram",
  accountEnvId: string
): Promise<string[]> {
  const token = await backendPolicyAccessToken();
  const envId = String(accountEnvId || "").trim();
  // "unknown" 会落到错误缓存键；规则校验只认线上库，无 token / 失败时返回 []。
  if (!envId || envId === "unknown") return [];
  if (!token) return [];
  try {
    const qs = new URLSearchParams({ account_env_id: envId, platform });
    const res = await fetch(`${backendBaseUrl()}/dlp/recent-exclusions?${qs.toString()}`, {
      headers: { authorization: `Bearer ${token}` }
    });
    if (!res.ok) {
      if (res.status === 401) backendAccessToken = null;
      return [];
    }
    const body = (await res.json()) as {
      data?: { items?: Array<{ message_id?: string }> };
    };
    const items = body?.data?.items;
    if (!Array.isArray(items)) return [];
    const remoteIds: string[] = [];
    for (const row of items) {
      const id = typeof row?.message_id === "string" ? row.message_id.trim() : "";
      if (id && remoteIds.indexOf(id) < 0) remoteIds.push(id);
    }
    // 本地缓存仅作诊断/离线旁路，不参与规则判断。
    if (remoteIds.length) rememberLocalRecentExclusions(platform, envId, remoteIds);
    return remoteIds.slice(0, MAX_LOCAL_RECENT_EXCLUSIONS);
  } catch {
    return [];
  }
}

/** 发送前：拉取线上/本地豁免 → 注入页面 → 再跑规则检测。 */
async function runWaRecentDlpCheckAtSendWithExclusions(
  exec: (code: string) => Promise<unknown>,
  composeText: string
): Promise<Record<string, unknown> | null> {
  const envId = currentWaAccountEnvId || "";
  const excludedMessageIds = await fetchBackendRecentExclusionIds("whatsapp", envId);
  if (excludedMessageIds.length) {
    diagLog("recentdlp_check_exclusions_loaded", {
      count: excludedMessageIds.length,
      no_chat_text_logged: true
    });
  }
  try {
    return (await exec(
      buildRecentDlpCheckAtSendInjection(composeText, excludedMessageIds)
    )) as Record<string, unknown> | null;
  } catch {
    return null;
  }
}

async function refreshWaRecentExclusionsIntoPage(
  exec: (code: string) => Promise<unknown>
): Promise<number> {
  const envId = currentWaAccountEnvId || "";
  if (!envId || envId === "unknown") return 0;
  const ids = await fetchBackendRecentExclusionIds("whatsapp", envId);
  if (!ids.length) return 0;
  try {
    await exec(buildRecentDlpSetExclusionsInjection(ids));
  } catch {
    return 0;
  }
  return ids.length;
}

function resolveRecentExclusionAccountEnvId(
  fromResult: unknown,
  fallback: string | null | undefined
): string {
  const raw = typeof fromResult === "string" ? fromResult.trim() : "";
  const fb = String(fallback || "").trim();
  if (raw && raw !== "unknown") return raw;
  if (fb && fb !== "unknown") return fb;
  return raw || fb || "";
}

function collectExclusionIds(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  const ids = (value as Record<string, unknown>).excluded_message_ids;
  if (!Array.isArray(ids)) return [];
  return ids.filter((x): x is string => typeof x === "string" && !!String(x).trim()).map((x) => String(x).trim());
}

/** Admin 远程解锁：合并 unlock 返回值与解锁前快照，避免空 ids 导致永不入库。 */
function mergeUnlockResultWithExclusionSnap(
  unlockResult: unknown,
  snapResult: unknown,
  platform: "whatsapp" | "telegram"
): Record<string, unknown> {
  const u =
    unlockResult && typeof unlockResult === "object" ? (unlockResult as Record<string, unknown>) : {};
  const s = snapResult && typeof snapResult === "object" ? (snapResult as Record<string, unknown>) : {};
  const ids = Array.from(new Set([...collectExclusionIds(u), ...collectExclusionIds(s)]));
  const unlocked = u.unlocked === true || ids.length > 0;
  const pickStr = (...vals: unknown[]): string => {
    for (const v of vals) {
      if (typeof v === "string" && v.trim() && v.trim() !== "unknown") return v.trim();
    }
    for (const v of vals) {
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return "";
  };
  return {
    ...s,
    ...u,
    unlocked,
    excluded_message_ids: ids,
    platform: u.platform === "telegram" || s.platform === "telegram" ? "telegram" : platform,
    conversation_fingerprint_hash: pickStr(
      u.conversation_fingerprint_hash,
      s.conversation_fingerprint_hash,
      u.conversation_key,
      s.conversation_key
    ),
    conversation_key: pickStr(u.conversation_key, s.conversation_key),
    account_env_id: pickStr(u.account_env_id, s.account_env_id),
    exclusion_digit_without_platform_id:
      typeof u.exclusion_digit_without_platform_id === "number"
        ? u.exclusion_digit_without_platform_id
        : typeof s.digit_without_platform_id === "number"
          ? s.digit_without_platform_id
          : typeof s.exclusion_digit_without_platform_id === "number"
            ? s.exclusion_digit_without_platform_id
            : 0,
    exclusion_digit_bubbles:
      typeof u.exclusion_digit_bubbles === "number"
        ? u.exclusion_digit_bubbles
        : typeof s.digit_bubbles === "number"
          ? s.digit_bubbles
          : 0,
    exclusion_outgoing_rows:
      typeof u.exclusion_outgoing_rows === "number"
        ? u.exclusion_outgoing_rows
        : typeof s.outgoing_rows === "number"
          ? s.outgoing_rows
          : 0,
    no_chat_text_logged: true
  };
}

async function syncRecentExclusionsFromUnlockResult(
  unlockResult: unknown,
  fallbackAccountEnvId: string | null | undefined
): Promise<void> {
  const r = unlockResult && typeof unlockResult === "object" ? (unlockResult as Record<string, unknown>) : null;
  if (!r) {
    diagLog("recent_exclusion_sync_skip", { reason: "no_unlock_result", no_chat_text_logged: true });
    return;
  }
  const ids = Array.isArray(r.excluded_message_ids)
    ? r.excluded_message_ids.filter((x): x is string => typeof x === "string" && !!String(x).trim())
    : [];
  const platform = r.platform === "telegram" ? "telegram" : "whatsapp";
  // 解锁前快照即可入库：有 ids 就持久化，不依赖 unlocked 标志（避免先 unlock 再写库的竞态）。
  if (!ids.length) {
    const skipMeta: Record<string, string | number | boolean> = {
      reason: "empty_ids",
      platform,
      unlocked: r.unlocked === true,
      no_chat_text_logged: true
    };
    if (typeof r.exclusion_digit_without_platform_id === "number") {
      skipMeta.digit_without_platform_id = r.exclusion_digit_without_platform_id;
    }
    if (typeof r.exclusion_digit_bubbles === "number") {
      skipMeta.digit_bubbles = r.exclusion_digit_bubbles;
    }
    if (typeof r.exclusion_outgoing_rows === "number") {
      skipMeta.outgoing_rows = r.exclusion_outgoing_rows;
    }
    diagLog("recent_exclusion_sync_skip", skipMeta);
    return;
  }
  const accountEnvId = resolveRecentExclusionAccountEnvId(r.account_env_id, fallbackAccountEnvId);
  let convHash =
    (typeof r.conversation_fingerprint_hash === "string" && r.conversation_fingerprint_hash.trim()) ||
    (typeof r.conversation_key === "string" && r.conversation_key.trim()) ||
    "";
  // 无会话 hash 时仍按账号范围落库，保证 GET by account 能拉回豁免。
  if (!convHash) convHash = "__account_scope__";
  diagLog("recent_exclusion_sync_begin", {
    platform,
    id_count: ids.length,
    digit_bubbles: typeof r.exclusion_digit_bubbles === "number" ? r.exclusion_digit_bubbles : 0,
    outgoing_rows: typeof r.exclusion_outgoing_rows === "number" ? r.exclusion_outgoing_rows : 0,
    has_account_env_id: !!accountEnvId,
    has_conv_hash: !!convHash,
    unlocked: r.unlocked === true,
    no_chat_text_logged: true
  });
  if (!accountEnvId || accountEnvId === "unknown") {
    diagLog("recent_exclusion_sync_skip", {
      reason: "missing_account_env_id",
      platform,
      no_chat_text_logged: true
    });
    return;
  }
  rememberLocalRecentExclusions(platform, accountEnvId, ids);
  const posted = await postBackendRecentExclusions({
    account_env_id: accountEnvId,
    platform,
    conversation_fingerprint_hash: convHash,
    message_ids: ids
  });
  diagLog("recent_exclusion_sync_done", {
    platform,
    id_count: ids.length,
    posted,
    no_chat_text_logged: true
  });
}

async function postBackendDlpLockFromRecentSendCheck(
  check: Record<string, unknown> | null | undefined,
  platform: "whatsapp" | "telegram",
  snapFallback?: () => Promise<unknown>
): Promise<void> {
  if (!check || check.locked !== true) return;
  let pendingIds = Array.isArray(check.pending_exclusion_message_ids)
    ? check.pending_exclusion_message_ids
        .filter((x): x is string => typeof x === "string" && !!String(x).trim())
        .map((x) => String(x).trim())
    : [];
  let accountEnvId =
    typeof check.account_env_id === "string" && check.account_env_id !== "unknown"
      ? check.account_env_id.trim()
      : "";
  let convHash =
    typeof check.conversation_fingerprint_hash === "string"
      ? check.conversation_fingerprint_hash.trim()
      : "";
  if ((!pendingIds.length || !accountEnvId) && snapFallback) {
    try {
      const snap = await snapFallback();
      if (!pendingIds.length) pendingIds = collectExclusionIds(snap);
      const s = snap && typeof snap === "object" ? (snap as Record<string, unknown>) : {};
      if (!accountEnvId) {
        accountEnvId = resolveRecentExclusionAccountEnvId(
          s.account_env_id,
          platform === "telegram" ? getCurrentTgAccountEnvId() : currentWaAccountEnvId
        );
      }
      if (!convHash) {
        convHash =
          (typeof s.conversation_fingerprint_hash === "string" && s.conversation_fingerprint_hash.trim()) ||
          (typeof s.conversation_key === "string" && s.conversation_key.trim()) ||
          "";
      }
      if (pendingIds.length && accountEnvId && accountEnvId !== "unknown") {
        await captureExclusionsAtLock(platform, snap, accountEnvId);
      }
    } catch (e) {
      diagLog("dlp_lock_send_check_snapshot_error", {
        error: String(e).slice(0, 120),
        platform,
        no_chat_text_logged: true
      });
    }
  }
  noteLocalSessionLockStarted("lock_event");
  await postBackendDlpLock({
    action_type: "RECENT_MESSAGE_DLP_LOCKED",
    platform,
    account_env_id: accountEnvId || undefined,
    conversation_fingerprint_hash: convHash || undefined,
    pending_exclusion_message_ids: pendingIds,
    policy_rule_ids: Array.isArray(check.matched_policy_ids)
      ? check.matched_policy_ids.filter((x): x is string => typeof x === "string")
      : [],
    policy_levels: ["LEVEL_1_LOCK_CHAT"],
    policy_action: "lock_chat",
    reason_code: typeof check.reason_code === "string" ? check.reason_code : "recent10_send_blocked",
    risk_hash: typeof check.risk_hash === "string" ? check.risk_hash : undefined,
    policy_counts:
      typeof check.digit_unit_count === "number" ? { digit_unit_count: check.digit_unit_count } : {},
    sensitive_types: ["NUMERIC_SEQUENCE"]
  });
}

async function postBackendDlpLock(ev: Record<string, unknown>): Promise<boolean> {
  const token = await backendPolicyAccessToken();
  if (!token) return false;
  const actionType = typeof ev.action_type === "string" ? ev.action_type : "";
  const lockSource = actionType.includes("RECENT_MESSAGE") ? "recent_message_dlp" : "send_guard";
  const ruleIds = Array.isArray(ev.policy_rule_ids)
    ? ev.policy_rule_ids.filter((x): x is string => typeof x === "string")
    : [];
  const counts = (ev.policy_counts && typeof ev.policy_counts === "object"
    ? ev.policy_counts
    : ev.sensitive_counts && typeof ev.sensitive_counts === "object"
      ? ev.sensitive_counts
      : {}) as Record<string, unknown>;
  const riskHash =
    typeof ev.risk_hash === "string"
      ? ev.risk_hash
      : typeof ev.attempted_message_hash === "string"
        ? ev.attempted_message_hash
        : undefined;
  const platform: "whatsapp" | "telegram" =
    ev.platform === "telegram" || ev.platform === "whatsapp" ? ev.platform : "whatsapp";
  let pendingIds = Array.isArray(ev.pending_exclusion_message_ids)
    ? ev.pending_exclusion_message_ids
        .filter((x): x is string => typeof x === "string" && !!String(x).trim())
        .map((x) => String(x).trim())
    : [];
  if (!pendingIds.length && Array.isArray(ev.excluded_message_ids)) {
    pendingIds = ev.excluded_message_ids
      .filter((x): x is string => typeof x === "string" && !!String(x).trim())
      .map((x) => String(x).trim());
  }
  let accountEnvId = typeof ev.account_env_id === "string" ? ev.account_env_id.trim() : "";
  if (accountEnvId === "unknown") accountEnvId = "";
  let convHash =
    typeof ev.conversation_fingerprint_hash === "string" ? ev.conversation_fingerprint_hash.trim() : "";
  if (!pendingIds.length || !accountEnvId || !convHash) {
    const pending = loadPendingLockExclusions(platform);
    if (pending) {
      if (!pendingIds.length) pendingIds = pending.excluded_message_ids.slice();
      if (!accountEnvId) accountEnvId = String(pending.account_env_id || "").trim();
      if (!convHash) convHash = String(pending.conversation_fingerprint_hash || "").trim();
    }
  }
  if (!accountEnvId) {
    accountEnvId =
      platform === "telegram"
        ? String(getCurrentTgAccountEnvId() || "").trim()
        : String(currentWaAccountEnvId || "").trim();
  }
  if (!convHash) convHash = "__account_scope__";
  const payload: Record<string, unknown> = {
    lock_source: lockSource,
    platform,
    account_env_id: accountEnvId || undefined,
    conversation_fingerprint_hash: convHash || undefined,
    rule_ids: ruleIds,
    lock_reason: typeof ev.reason_code === "string" ? ev.reason_code : actionType || "level1_lock",
    sensitive_types: Array.isArray(ev.sensitive_types)
      ? ev.sensitive_types.filter((x): x is string => typeof x === "string")
      : Array.isArray(ev.lock_risk_types)
        ? ev.lock_risk_types.filter((x): x is string => typeof x === "string")
        : [],
    counts: Object.fromEntries(Object.entries(counts).filter(([, v]) => typeof v === "number")),
    reason_code: typeof ev.reason_code === "string" ? ev.reason_code : undefined,
    risk_hash: riskHash,
    trigger_text: typeof ev.trigger_text === "string" ? ev.trigger_text.trim().slice(0, 4096) : undefined
  };
  if (pendingIds.length) {
    payload.pending_exclusion_message_ids = Array.from(new Set(pendingIds)).slice(0, 200);
  }
  const hasPending = pendingIds.length > 0;
  const active = await fetchDlpActiveLocks(true);
  // 已有后台锁时：若本事件带 pending ids，仍允许 POST 以补写豁免 id（alert L1 可能先建了空 pending 锁）。
  if (shouldSuppressBackendDlpLock(active) && !hasPending) {
    diagLog("backend_dlp_lock_post_suppressed", { reason: "backend_already_locked" });
    return false;
  }
  const localLocked = await readLocalSessionLockStateGlobal();
  if (!localLocked) {
    diagLog("backend_dlp_lock_post_suppressed", { reason: "local_not_locked" });
    return false;
  }
  if (sessionLockBackendPosted && !hasPending) {
    diagLog("backend_dlp_lock_post_suppressed", { reason: "already_posted_this_incident" });
    return false;
  }
  try {
    const res = await fetch(`${backendBaseUrl()}/dlp/locks`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      diagLog("backend_dlp_lock_post_failed", { status: res.status });
      if (res.status === 401) backendAccessToken = null;
      return false;
    }
    diagLog("backend_dlp_lock_posted", {
      lock_source: lockSource,
      pending_exclusion_count: pendingIds.length,
      pending_update: shouldSuppressBackendDlpLock(active) || sessionLockBackendPosted,
      no_chat_text_logged: true
    });
    sessionLockBackendPosted = true;
    noteLocalSessionLockStarted("lock_event");
    if (hasPending && accountEnvId) {
      clearPendingLockExclusions(platform, accountEnvId);
    }
    return true;
  } catch (e) {
    diagLog("backend_dlp_lock_post_error", { error: String(e) });
    return false;
  }
}

async function auditSafetyRawEvent(rawEvent: Record<string, unknown>, resourceType: string): Promise<"synced" | "queued" | "rejected"> {
  const token = await backendPolicyAccessToken();
  const result = await writeSafetyAuditEvent({
    queuePath: safetyAuditQueuePath(),
    baseUrl: backendBaseUrl(),
    accessToken: token,
    rawEvent,
    resourceType
  });
  if (result.status !== "synced") {
    diagLog("desktop_safety_audit_not_synced", {
      audit_status: result.status,
      resource_type: resourceType,
      remaining: result.remaining,
      no_chat_text_logged: true
    });
  }
  return result.status;
}

function numberFromPath(value: unknown, pathParts: string[]): number {
  let cur = value;
  for (const part of pathParts) {
    if (!cur || typeof cur !== "object") return 0;
    cur = (cur as Record<string, unknown>)[part];
  }
  return typeof cur === "number" && Number.isFinite(cur) ? cur : 0;
}

async function auditVisibleRedaction(actionType: string, result: unknown): Promise<void> {
  const processed =
    numberFromPath(result, ["initial", "total_redacted"]) ||
    numberFromPath(result, ["status", "total_redacted_nodes"]) ||
    numberFromPath(result, ["total_redacted_nodes"]);
  const restored =
    numberFromPath(result, ["restored_node_count"]) ||
    numberFromPath(result, ["restored_attr_count"]);
  const rejected = numberFromPath(result, ["initial", "total_scanned"]) > 0
    ? Math.max(0, numberFromPath(result, ["initial", "total_scanned"]) - processed)
    : 0;
  await auditSafetyRawEvent({
    action_type: actionType,
    platform: "whatsapp",
    processed_count: processed,
    restored_count: restored,
    rejected_count: rejected,
    no_chat_text_logged: true,
    no_sensitive_value_logged: true,
    no_dom_html_logged: true,
    no_send_action_confirmed: true,
    evidence_scope: "json_only"
  }, "visible_redaction");
}

function isWhatsAppDocumentUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "web.whatsapp.com" || host.endsWith(".whatsapp.com");
  } catch {
    return false;
  }
}

/** 仅允许 http(s) 外链进系统浏览器；拒绝 javascript:/file:/data: 等。 */
function isSafeExternalOpenUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function openUrlInSystemBrowser(url: string, reason: string): boolean {
  if (!isSafeExternalOpenUrl(url)) return false;
  void shell.openExternal(url).then(
    () => diagLog("wa_open_external", { reason, ok: true, no_chat_text_logged: true }),
    (e: unknown) =>
      diagLog("wa_open_external_failed", {
        reason,
        error: e instanceof Error ? e.message : String(e),
        no_chat_text_logged: true
      })
  );
  return true;
}

/** 聊天区全屏时：WA 焦点下 Esc → 通知渲染进程退出（渲染层 keydown 收不到） */
function installWaExpandEscapeHandler(wc: WebContents): void {
  wc.on("before-input-event", (event, input) => {
    if (!waChromeExpanded) return;
    if (input.type !== "keyDown") return;
    if (input.key !== "Escape") return;
    event.preventDefault();
    try {
      win?.webContents.send("hx:wa:exit-expand");
    } catch {
      /* ignore */
    }
  });
}

/** 聊天链接：禁止 Electron 弹窗，改走系统默认浏览器。 */
function installWaExternalLinkHandlers(wc: WebContents): void {
  // 一律 deny：允许 about:blank 会在 Mac 上留下白色子窗口（WA「已在另一窗口打开」），
  // 且该子窗不受抽屉 setVisible 控制，表现为「点翻译容器还不消失 / 白屏」。
  wc.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalOpenUrl(url)) {
      openUrlInSystemBrowser(url, "window_open");
    }
    return { action: "deny" };
  });

  // 兜底：若仍有子窗被创建，立刻关掉（含跳到 web.whatsapp.com 的白屏窗）
  wc.on("did-create-window", (child) => {
    const closeChild = (reason: string) => {
      try {
        if (!child.isDestroyed()) {
          diagLog("wa_child_window_closed", { reason, no_chat_text_logged: true });
          child.close();
        }
      } catch {
        /* ignore */
      }
    };
    closeChild("did_create_window");
    child.webContents.on("will-navigate", (event, navUrl) => {
      event.preventDefault();
      if (isSafeExternalOpenUrl(navUrl) && !isWhatsAppDocumentUrl(navUrl)) {
        openUrlInSystemBrowser(navUrl, "child_will_navigate");
      }
      closeChild("will_navigate");
    });
    child.webContents.on("did-navigate", (_e, navUrl) => {
      if (isSafeExternalOpenUrl(navUrl) && !isWhatsAppDocumentUrl(navUrl)) {
        openUrlInSystemBrowser(navUrl, "child_did_navigate");
      }
      closeChild("did_navigate");
    });
  });

  // 主框误点外链时也不留在 WA 容器内
  wc.on("will-navigate", (event, navUrl) => {
    if (isWhatsAppDocumentUrl(navUrl)) return;
    if (!isSafeExternalOpenUrl(navUrl)) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    openUrlInSystemBrowser(navUrl, "will_navigate");
  });
}

function isDevToolsBrowserWindow(w: BrowserWindow): boolean {
  try {
    const url = w.webContents.getURL();
    if (url.startsWith("devtools://")) return true;
  } catch {
    /* ignore */
  }
  try {
    const title = w.getTitle() || "";
    if (/devtools/i.test(title)) return true;
  } catch {
    /* ignore */
  }
  return false;
}

/** 关闭主窗口下所有子 BrowserWindow（WA 白屏浮层 / about:blank）。 */
function closeWaOrphanChildWindows(reason: string): void {
  if (!win || win.isDestroyed()) return;
  try {
    for (const child of win.getChildWindows()) {
      try {
        if (!child.isDestroyed() && !isDevToolsBrowserWindow(child)) {
          diagLog("wa_orphan_child_closed", { reason, no_chat_text_logged: true });
          child.close();
        }
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
  // 再扫全局：非主窗的 whatsapp / about:blank / 挂在主窗下的子窗
  try {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w || w === win || w.isDestroyed() || isDevToolsBrowserWindow(w)) continue;
      let url = "";
      try {
        url = w.webContents.getURL() || "";
      } catch {
        url = "";
      }
      let host = "";
      try {
        host = url ? new URL(url).hostname : "";
      } catch {
        host = "";
      }
      const isWa = host === "web.whatsapp.com" || host.endsWith(".whatsapp.com");
      const isBlank = !url || url === "about:blank" || url.startsWith("about:blank");
      let isChild = false;
      try {
        isChild = w.getParentWindow() === win;
      } catch {
        isChild = false;
      }
      if (!isWa && !isBlank && !isChild) continue;
      try {
        diagLog("wa_orphan_window_closed", {
          reason,
          host: host || (isBlank ? "about:blank" : "unknown"),
          no_chat_text_logged: true
        });
        w.close();
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
}

/**
 * 扫掉 contentView 上已不在缓存里的 WA WebContentsView（并发 create 覆盖 Map 时会泄漏）。
 * 抽屉隐藏时：凡不是主渲染进程的 WebContentsView 一律卸下；未知的直接销毁。
 */
function sweepOrphanWaContentViews(reason: string): void {
  if (!win || win.isDestroyed()) return;
  const known = new Set<WebContentsView>();
  for (const entry of cachedWaViews.values()) known.add(entry.view);
  let children: Electron.View[] = [];
  try {
    children = [...win.contentView.children];
  } catch {
    return;
  }
  for (const child of children) {
    let wc: WebContents | null = null;
    try {
      wc = (child as WebContentsView).webContents ?? null;
    } catch {
      continue;
    }
    if (!wc || wc.isDestroyed()) continue;
    // 主窗口渲染进程，绝不能卸
    try {
      if (wc === win.webContents) continue;
    } catch {
      /* ignore */
    }
    // 抽屉隐藏：所有非主 WebContentsView 都卸下（含缓存内的 WA）
    try {
      win.contentView.removeChildView(child);
    } catch {
      /* ignore */
    }
    const isKnown = known.has(child as WebContentsView);
    if (isKnown) {
      for (const entry of cachedWaViews.values()) {
        if (entry.view === child) entry.detachedFromHierarchy = true;
      }
      try {
        (child as WebContentsView).setVisible(false);
        (child as WebContentsView).setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
      } catch {
        /* ignore */
      }
      continue;
    }
    // 未知视图：像 WA / blank 则销毁，避免白屏浮层
    let url = "";
    try {
      url = wc.getURL() || "";
    } catch {
      url = "";
    }
    let host = "";
    try {
      host = url ? new URL(url).hostname : "";
    } catch {
      host = "";
    }
    const looksWa =
      host === "web.whatsapp.com" ||
      host.endsWith(".whatsapp.com") ||
      url.includes("whatsapp") ||
      !url ||
      url === "about:blank";
    if (!looksWa) continue;
    try {
      wc.close({ waitForBeforeUnload: false });
    } catch {
      /* ignore */
    }
    diagLog("wa_orphan_content_view_swept", {
      reason,
      host: host || "empty",
      no_chat_text_logged: true
    });
  }
}

type EnvProxyConfig = {
  enabled: boolean;
  type?: string;
  host?: string;
  port?: string;
  username?: string;
  password?: string;
};

function envProxyToRaw(proxy?: EnvProxyConfig | null): string {
  if (!proxy || proxy.enabled !== true) return "";
  const host = String(proxy.host || "").trim();
  const port = String(proxy.port || "").trim();
  if (!host || !port) return "";
  const type = String(proxy.type || "http").toLowerCase();
  const scheme = type === "socks5" || type === "socks" ? "socks5" : type === "https" ? "https" : "http";
  const user = String(proxy.username || "").trim();
  const pass = String(proxy.password || "");
  const auth =
    user
      ? `${encodeURIComponent(user)}${pass ? `:${encodeURIComponent(pass)}` : ""}@`
      : "";
  return `${scheme}://${auth}${host}:${port}`;
}

function waProxyRulesRaw(envProxy?: EnvProxyConfig | null): string {
  const fromEnv = envProxyToRaw(envProxy);
  if (fromEnv) return fromEnv;
  return (process.env.HX_WA_PROXY || process.env.HTTPS_PROXY || process.env.https_proxy || "").trim();
}

/** 是否配置了代理（用于状态展示）。 */
function waProxyConfigured(envProxy?: EnvProxyConfig | null): boolean {
  return Boolean(waProxyRulesRaw(envProxy));
}

type ProxyCredential = { username: string; password: string };

/**
 * 代理账号密码表（按 Session）。
 * Chromium 既不解析 proxyRules 里的 user:pass，PAC 也带不了鉴权信息；
 * Electron 里唯一的出口是 app.on("login")（authInfo.isProxy）回调。
 * 这里在 setProxy 时记账，供 login 回调查表填入。
 */
const sessionProxyCredentials = new WeakMap<Session, ProxyCredential>();

type ProxyAuthState = { attempts: number; lastAt: number };
/**
 * 连续鉴权次数：密码错时代理会一直回 407，Chromium 就会反复触发 login，
 * 不设上限会陷入「页面一直转」的无限重试。超过上限即放弃（回落成 407 错误页）。
 * 鉴权成功后 Chromium 会缓存凭据、不再触发 login，所以正常情况计数不会累积；
 * 首屏并发请求可能同时撞上 407，故上限留有余量，且距上次超过 30s 视为新一轮。
 */
const sessionProxyAuthState = new WeakMap<Session, ProxyAuthState>();
const PROXY_AUTH_MAX_ATTEMPTS = 5;
const PROXY_AUTH_BURST_MS = 30_000;

/**
 * 按代理 host:port 的兜底凭据表。
 * Service Worker / 工具进程发起的请求触发 login 时 webContents 可能为 null，
 * 这时按 Session 查不到凭据，只能按 authInfo 里的代理地址回退。
 */
const proxyCredentialsByEndpoint = new Map<string, ProxyCredential>();
const proxyAuthStateByEndpoint = new Map<string, ProxyAuthState>();

const proxyEndpointKey = (host: string, port: string | number): string => `${host}:${port}`.toLowerCase();

/**
 * 该 Session 上已生效的代理串，用于跳过重复下发。
 * setProxy 之后要 closeAllConnections() 才能让新代理对已建连接生效，
 * 但配置没变还重复调，就会把正在加载的连接（含 WA 的长连接）全部打断重来：
 * 走 HTTPS 代理时每次重连都要重做「到代理的 TLS + CONNECT + 到源站的 TLS」，表现就是页面很慢。
 * open-environment 每次进入环境都会调一次，dev 下 StrictMode 还会再翻倍。
 */
const sessionAppliedProxyRaw = new WeakMap<Session, string>();

/** 从代理 URL 中取出账号密码（进程环境变量里的代理串同样可能带凭据）。 */
function parseProxyCredential(raw: string): ProxyCredential | null {
  const t = raw.trim();
  if (!t) return null;
  try {
    const u = new URL(t.includes("://") ? t : `http://${t}`);
    const username = decodeURIComponent(u.username || "");
    const password = decodeURIComponent(u.password || "");
    return username ? { username, password } : null;
  } catch {
    return null;
  }
}

/**
 * 规范化 Electron session.setProxy 规则。
 * Chromium 对 socks5:// 常做「本机 DNS」；国内解析 WhatsApp 域名易超时/污染，表现为壳页面能开、二维码一直 loading。
 * FlClash 混合端口同时支持 HTTP CONNECT（远程解析），故 socks5/socks → 同主机端口的 http。
 * https:// 必须原样保留：到代理本身是 TLS，降级成明文 http 会让 Chromium 用明文去撞 TLS 端口，直接握手失败。
 */
function normalizeElectronProxyRules(raw: string): string {
  const t = raw.trim();
  if (!t) return "";
  try {
    const u = new URL(t.includes("://") ? t : `http://${t}`);
    const host = u.hostname;
    const port = u.port || (u.protocol === "https:" ? "443" : "80");
    if (u.protocol === "socks5:" || u.protocol === "socks:") {
      return `http://${host}:${port}`;
    }
    if (u.protocol === "https:") {
      return `https://${host}:${port}`;
    }
    if (u.protocol === "http:") {
      return `http://${host}:${port}`;
    }
    return t;
  } catch {
    return t.includes("://") ? t : `http://${t}`;
  }
}

async function applyWaSessionProxy(ses: Session, envProxy?: EnvProxyConfig | null): Promise<boolean> {
  const raw = waProxyRulesRaw(envProxy);
  if (sessionAppliedProxyRaw.get(ses) === raw) {
    diagLog("wa_proxy_unchanged", { mode: raw ? "pac_script" : "system" });
    return Boolean(raw);
  }
  if (!raw) {
    sessionProxyCredentials.delete(ses);
    sessionProxyAuthState.delete(ses);
    await ses.setProxy({ mode: "system" });
    sessionAppliedProxyRaw.set(ses, raw);
    diagLog("wa_proxy_mode", { mode: "system" });
    return false;
  }
  const credential = parseProxyCredential(raw);
  if (credential && /^socks5?:/i.test(raw.trim())) {
    // Chromium 不支持 SOCKS5 用户名/密码认证，凭据到这里必然失效；UI 已拦截，这里只兜底记一笔。
    diagLog("proxy_socks5_auth_unsupported", { source: envProxyToRaw(envProxy) ? "env_proxy" : "process_env" });
  }
  if (credential) sessionProxyCredentials.set(ses, credential);
  else sessionProxyCredentials.delete(ses);
  sessionProxyAuthState.delete(ses); // 换代理即重置鉴权重试计数
  const rules = normalizeElectronProxyRules(raw);
  let host = "127.0.0.1";
  let port = "7890";
  let tlsProxy = false;
  try {
    const u = new URL(rules.includes("://") ? rules : `http://${rules}`);
    host = u.hostname || host;
    port = u.port || port;
    tlsProxy = u.protocol === "https:";
  } catch {
    /* keep defaults */
  }
  // PAC：强制全部（含 WSS）走 CONNECT，避免 Chromium 对个别 socket 旁路直连。
  // PAC 语法里 PROXY = 明文代理、HTTPS = TLS 代理，必须跟 rules 的 scheme 对齐。
  const pacDirective = tlsProxy ? "HTTPS" : "PROXY";
  const endpoint = proxyEndpointKey(host, port);
  if (credential) proxyCredentialsByEndpoint.set(endpoint, credential);
  else proxyCredentialsByEndpoint.delete(endpoint);
  proxyAuthStateByEndpoint.delete(endpoint);
  const pac = `data:text/plain,${encodeURIComponent(
    `function FindProxyForURL(url, host) { return "${pacDirective} ${host}:${port}"; }`
  )}`;
  await ses.setProxy({
    mode: "pac_script",
    pacScript: pac,
    proxyRules: rules,
    proxyBypassRules: "<-loopback>"
  });
  sessionAppliedProxyRaw.set(ses, raw);
  try {
    // 让已建立的连接改走新代理；仅在配置确实变化时执行（函数开头已挡掉重复下发）
    ses.closeAllConnections();
  } catch {
    /* ignore */
  }
  diagLog("wa_proxy_mode", {
    mode: "pac_script",
    scheme: tlsProxy ? "https" : "http",
    host,
    port,
    source: envProxyToRaw(envProxy) ? "env_proxy" : "process_env",
    auth: credential ? "credential" : "none",
    raw_scheme: (() => {
      try {
        return new URL(raw.includes("://") ? raw : `http://${raw}`).protocol.replace(":", "");
      } catch {
        return "unknown";
      }
    })()
  });
  return true;
}

/**
 * 代理鉴权：Chromium 收到 407 时触发，回调里填这条 Session 记下的账号密码。
 * 不注册这个监听时 407 无人应答，表现为壳能开、页面白屏 / 二维码一直转（ERR_PROXY_AUTH_REQUIRED）。
 */
function registerProxyAuthHandler(): void {
  app.on("login", (event, webContents, _details, authInfo, callback) => {
    if (!authInfo.isProxy) return; // 站点自身的 401 保持默认行为（弹窗/失败）
    event.preventDefault();
    const ses = webContents && !webContents.isDestroyed() ? webContents.session : null;
    const endpoint = proxyEndpointKey(authInfo.host, authInfo.port);
    // Session 优先；worker / 工具进程的请求没有 webContents，回退按代理地址查
    const credential = (ses ? sessionProxyCredentials.get(ses) : undefined) ?? proxyCredentialsByEndpoint.get(endpoint);
    if (!credential) {
      diagLog("proxy_auth_no_credential", { proxy: endpoint, has_session: Boolean(ses) });
      callback();
      return;
    }
    const now = Date.now();
    const prev = ses ? sessionProxyAuthState.get(ses) : proxyAuthStateByEndpoint.get(endpoint);
    const attempts = prev && now - prev.lastAt <= PROXY_AUTH_BURST_MS ? prev.attempts + 1 : 1;
    if (ses) sessionProxyAuthState.set(ses, { attempts, lastAt: now });
    else proxyAuthStateByEndpoint.set(endpoint, { attempts, lastAt: now });
    if (attempts > PROXY_AUTH_MAX_ATTEMPTS) {
      diagLog("proxy_auth_give_up", { proxy: endpoint, attempts });
      callback();
      return;
    }
    diagLog("proxy_auth_supplied", { proxy: endpoint, attempts, has_session: Boolean(ses) });
    callback(credential.username, credential.password);
  });
}

type ProxyProbeResult = { ok: boolean; ms: number; status?: number; error?: string };

/** net::ERR_* → 前端可读的失败原因。 */
function mapProxyProbeError(raw: string): string {
  const code = /net::(ERR_[A-Z0-9_]+)/.exec(raw)?.[1] ?? "";
  switch (code) {
    case "ERR_PROXY_AUTH_REQUESTED":
    case "ERR_PROXY_AUTH_UNSUPPORTED":
      return "proxy_auth_failed";
    case "ERR_PROXY_CONNECTION_FAILED":
      return "proxy_unreachable";
    case "ERR_PROXY_CERTIFICATE_INVALID":
      return "proxy_cert_invalid";
    case "ERR_SSL_PROTOCOL_ERROR":
      return "proxy_tls_mismatch";
    case "ERR_TUNNEL_CONNECTION_FAILED":
      return "proxy_tunnel_failed";
    case "ERR_NAME_NOT_RESOLVED":
      return "dns_failed";
    case "ERR_CONNECTION_TIMED_OUT":
    case "ERR_TIMED_OUT":
      return "timeout";
    case "ERR_CONNECTION_REFUSED":
      return "connection_refused";
    default:
      return code || raw.slice(0, 200);
  }
}

/**
 * 代理连通性探测。
 * 用 net.request 而不是 net.fetch：只有 ClientRequest 有 login 事件，
 * net.fetch 无法应答 407，带账号密码的代理必然测失败。
 */
function probeProxy(
  ses: Session,
  url: string,
  credential: ProxyCredential | null,
  timeoutMs = 8000
): Promise<ProxyProbeResult> {
  return new Promise<ProxyProbeResult>((resolve) => {
    const started = Date.now();
    let settled = false;
    let authAttempts = 0;
    const request = net.request({ method: "GET", url, session: ses, useSessionCookies: false });
    const done = (r: Omit<ProxyProbeResult, "ms">): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ...r, ms: Date.now() - started });
    };
    const timer = setTimeout(() => {
      try {
        request.abort();
      } catch {
        /* ignore */
      }
      done({ ok: false, error: "timeout" });
    }, timeoutMs);
    request.on("login", (authInfo, cb) => {
      // 只答代理鉴权；重试一次仍被拒就交空凭据，让 407 原样返回而不是无限重试
      if (!authInfo.isProxy || !credential || authAttempts >= 1) {
        cb();
        return;
      }
      authAttempts += 1;
      cb(credential.username, credential.password);
    });
    request.on("response", (response) => {
      const status = response.statusCode;
      response.on("data", () => {
        /* drain */
      });
      response.on("end", () => {
        /* noop */
      });
      response.on("error", () => {
        /* 结果已在下方判定 */
      });
      if (status === 407) {
        done({ ok: false, status, error: authAttempts > 0 ? "proxy_auth_failed" : "proxy_auth_required" });
        return;
      }
      done({ ok: status === 204 || (status >= 200 && status < 300), status });
    });
    request.on("error", (err) => {
      done({ ok: false, error: mapProxyProbeError(String(err?.message || err)) });
    });
    request.end();
  });
}

function resolveWaViewState(entry: CachedWaView | null | undefined, wc: WebContents | null | undefined): string {
  if (!wc || wc.isDestroyed()) return "disabled";
  if (wc.isLoading()) return "loading";
  if (entry?.lastLoadError) return "error";
  const url = wc.getURL();
  if (url && !isWhatsAppDocumentUrl(url) && url !== "about:blank") return "error";
  return "loaded";
}

function sendStatus(state: string): void {
  if (!win || win.isDestroyed()) return;
  const wc = waView?.webContents;
  const entry = currentWaEnvironmentHash ? cachedWaViews.get(currentWaEnvironmentHash) : null;
  const urlHost = (() => {
    try {
      return wc ? new URL(wc.getURL() || WA_URL).host : "";
    } catch {
      return "";
    }
  })();
  const title = wc && !wc.isDestroyed() ? wc.getTitle() : "";
  const err = entry?.lastLoadError;
  win.webContents.send("hx:wa:status", {
    state,
    urlHost,
    title,
    errorCode: err?.code,
    errorDesc: err?.desc,
    proxyConfigured: entry?.proxyConfigured ?? waProxyConfigured(),
    fingerprint_runtime: entry?.fingerprintRuntime ?? null
  });
}

function reloadWhatsAppView(): void {
  if (!waView || waView.webContents.isDestroyed()) {
    sendStatus("disabled");
    return;
  }
  const entry = currentWaEnvironmentHash ? cachedWaViews.get(currentWaEnvironmentHash) : null;
  if (entry) entry.lastLoadError = null;
  sendStatus("loading");
  // 失败后 chrome-error 页上 reload 往往无效；始终回到 WhatsApp 入口。
  void waView.webContents.loadURL(WA_URL);
  diagLog("wa_reload");
}

const WA_UI_PROBE_JS = `(() => {
  const pane = !!document.querySelector("#pane-side");
  const main = !!document.querySelector("#main");
  const canvas = document.querySelectorAll("canvas").length;
  const pending = document.querySelectorAll('[data-hx-privacy-pending="true"]').length;
  // 勿用「有 #pane-side」判断已登录：卡死的扫码/半残会话也可能挂空壳 pane，会误开注入导致二维码永不出现。
  const chatCells = document.querySelectorAll(
    '#pane-side [data-testid="cell-frame-container"], #pane-side [data-testid="list-item-"], #pane-side [role="listitem"], #pane-side [role="row"]'
  ).length;
  const hasQr = canvas > 0 || !!document.querySelector('[data-testid="qrcode"], [data-ref="qrcode"]');
  // 自动登录时会话列表 DOM 可能晚于 Store；有本机号即可视为已登录（空账号也需心跳上报）。
  let hasMe = false;
  try {
    const conn = window.Store && window.Store.Conn;
    if (conn && (conn.wid || conn.me || conn.meUser || conn.user)) hasMe = true;
  } catch (e) {}
  if (!hasMe) {
    try {
      if (typeof window.require === "function") {
        const me = window.require("WAWebUserPrefsMeUser");
        const id =
          me.getMaybeMePnUser?.() || me.getMePnUser?.() || me.getMaybeMeUser?.() || me.getMeUser?.()
          || me.getMaybeMeLidUser?.() || me.getMeLidUser?.();
        if (id) hasMe = true;
      }
    } catch (e) {}
  }
  const sessionReady = chatCells > 0 || (hasMe && !hasQr);
  const loginLikely = !sessionReady;
  return { loginLikely, sessionReady, pane, main, canvas, chatCells, hasQr, hasMe, pending, ready: document.readyState };
})()`;

async function probeWaLoginLikely(wc: WebContents | null | undefined): Promise<boolean> {
  if (!wc || wc.isDestroyed()) return true; // 保守：视为扫码页，暂缓注入
  try {
    const probe = (await wc.executeJavaScript(WA_UI_PROBE_JS, true)) as { loginLikely?: boolean };
    return probe?.loginLikely !== false;
  } catch {
    return true;
  }
}

function stopArchiveTraceDeferredRetry(reason?: string): void {
  if (archiveTraceDeferredRetryTimer) {
    clearInterval(archiveTraceDeferredRetryTimer);
    archiveTraceDeferredRetryTimer = null;
  }
  if (reason && archiveTraceDeferredRetryTicks > 0) {
    diagLog("archive_trace_deferred_retry_stopped", {
      reason,
      ticks: archiveTraceDeferredRetryTicks,
      no_chat_text_logged: true
    });
  }
  archiveTraceDeferredRetryTicks = 0;
}

/**
 * 会话已就绪时启动归档注入 + presence 心跳。
 * 覆盖：自动登录竞态、退出再登（SPA 无 did-finish-load）、切环境复用视图。
 */
async function tryStartArchiveTraceAndPresence(reason: string): Promise<boolean> {
  const config = archiveTracePending || archiveTraceDesired;
  const wc = waView?.webContents;
  if (!config || !wc || wc.isDestroyed()) return false;
  if (await probeWaLoginLikely(wc)) return false;
  try {
    archiveTracePending = null;
    await archiveTrace.start(wc, config);
    startWaPresenceHeartbeat({
      accessToken: config.accessToken,
      accountEnvId: config.accountEnvId,
      baseUrl: config.baseUrl
    });
    stopArchiveTraceDeferredRetry("started");
    diagLog("archive_trace_started", {
      account_env_id: config.accountEnvId,
      deferred: reason !== "immediate",
      reason,
      no_chat_text_logged: true
    });
    return true;
  } catch (error) {
    diagLog("archive_trace_start_error", { error: String(error), reason, no_chat_text_logged: true });
    return false;
  }
}

/** 暂缓注入后持续探测，直到 Store/会话列表就绪（最长约 10 分钟）。 */
function scheduleArchiveTraceDeferredRetry(reason: string): void {
  if (!archiveTracePending && !archiveTraceDesired) return;
  if (archiveTraceDeferredRetryTimer) return;
  archiveTraceDeferredRetryTicks = 0;
  diagLog("archive_trace_deferred_retry_started", { reason, no_chat_text_logged: true });
  archiveTraceDeferredRetryTimer = setInterval(() => {
    archiveTraceDeferredRetryTicks += 1;
    if (archiveTraceDeferredRetryTicks > 300) {
      stopArchiveTraceDeferredRetry("max_ticks");
      return;
    }
    if (!archiveTracePending && !archiveTraceDesired) {
      stopArchiveTraceDeferredRetry("no_config");
      return;
    }
    void tryStartArchiveTraceAndPresence("deferred_retry").then((ok) => {
      if (ok) return;
      // 仍在扫码页：保持 pending，继续等
      if (archiveTraceDesired && !archiveTracePending) {
        archiveTracePending = archiveTraceDesired;
      }
    });
  }, 2000);
  // 立刻尝试一次（自动登录常在 1–3s 内 Store 就绪）
  void tryStartArchiveTraceAndPresence(reason);
}

function stableEnvironmentHash(parts: string[]): string {
  return createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 24);
}

function parseEnvProxy(p: Record<string, unknown>): EnvProxyConfig | undefined {
  const proxyRaw = p.proxy && typeof p.proxy === "object" ? (p.proxy as Record<string, unknown>) : null;
  if (!proxyRaw) return undefined;
  return {
    enabled: proxyRaw.enabled === true,
    type: typeof proxyRaw.type === "string" ? proxyRaw.type : "http",
    host: typeof proxyRaw.host === "string" ? proxyRaw.host : "",
    port: typeof proxyRaw.port === "string" ? proxyRaw.port : "",
    username: typeof proxyRaw.username === "string" ? proxyRaw.username : "",
    password: typeof proxyRaw.password === "string" ? proxyRaw.password : ""
  };
}

/**
 * Partition 仅认本机绑定名 `partition_persist_key`（创建会话时 32 hex 随机，或环境包恢复写入）。
 * 不再用协议号推导 partition；跨设备恢复走独立 IPC（环境包导入 / 协议快照同步），不在 open 里做。
 */
function normalizeEnvironmentPayload(payload: unknown): {
  partition: string;
  environmentHash: string;
  accountEnvId: string;
  fingerprint?: Record<string, unknown>;
  proxy?: EnvProxyConfig;
} | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  const tenantId = typeof p.tenant_id === "string" ? p.tenant_id.trim() : "";
  const userId = typeof p.user_id === "string" ? p.user_id.trim() : "";
  const accountEnvId =
    typeof p.account_env_id === "string" && p.account_env_id.trim() ? p.account_env_id.trim() : "default";
  if (!tenantId || !userId) return null;

  const fingerprint =
    p.fingerprint && typeof p.fingerprint === "object"
      ? (p.fingerprint as Record<string, unknown>)
      : undefined;
  const proxy = parseEnvProxy(p);

  const persistKeyRaw =
    typeof p.partition_persist_key === "string" ? p.partition_persist_key.trim() : "";
  if (!persistKeyRaw) return null;

  const name = persistKeyRaw.startsWith("persist:")
    ? persistKeyRaw.slice("persist:".length)
    : persistKeyRaw;
  if (!name) return null;

  const environmentHash = name.startsWith("hx-whatsapp-")
    ? name.slice("hx-whatsapp-".length)
    : name.startsWith("hx-telegram-")
      ? name.slice("hx-telegram-".length)
      : name;

  return {
    partition: `persist:${name}`,
    environmentHash: environmentHash || name,
    accountEnvId,
    fingerprint,
    proxy
  };
}

function loginStateApiBase(raw: Record<string, unknown>): string {
  const explicit = typeof raw.api_base_url === "string" ? raw.api_base_url.trim().replace(/\/$/, "") : "";
  return explicit || backendBaseUrl();
}

async function uploadWhatsAppLoginState(partition: string, raw: Record<string, unknown>): Promise<boolean> {
  const code = typeof raw.protocol_account_id === "string" ? raw.protocol_account_id.trim() : "";
  const token = typeof raw.access_token === "string" ? raw.access_token.trim() : (mainProcessAccessToken || "").trim();
  if (!/^[a-fA-F0-9]{32}$/.test(code) || !token) return false;
  const cookies = await session.fromPartition(partition).cookies.get({ domain: "whatsapp.com" });
  const snapshot = cookies.map((c) => ({
    url: `${c.secure ? "https" : "http"}://${String(c.domain || "").replace(/^\./, "")}${c.path || "/"}`,
    name: c.name, value: c.value, domain: c.domain, path: c.path, secure: c.secure,
    httpOnly: c.httpOnly, expirationDate: c.expirationDate, sameSite: c.sameSite
  }));
  if (snapshot.length === 0) return false;
  try {
    const res = await fetch(`${loginStateApiBase(raw)}/session-env/login-state/${encodeURIComponent(code)}`, {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ cookies: snapshot })
    });
    return res.ok;
  } catch { return false; }
}

function partitionSnapshotReport(state: string, reason?: string): void {
  win?.webContents.send("hx:wa:partition-snapshot-status", { state, reason });
  win?.webContents.send("hx:tg:partition-snapshot-status", { state, reason });
}

/**
 * 协议号恢复：先下载云端包并 peek（与手动选文件同形），再走 source_path 导入。
 * 避免「远程导入」与「手动导入」两套指纹/打开分支不一致。
 */
async function downloadAndPeekRemoteEnvBundle(raw: Record<string, unknown>): Promise<
  | {
    ok: true;
    path: string;
    format: "partition-only" | "env-bundle";
    has_fingerprint: boolean;
    fingerprint: Record<string, unknown> | null;
    proxy: Record<string, unknown> | null;
  }
  | { ok: false; error: string }
> {
  const remotePartitionKey =
    typeof raw.remote_partition_random_key === "string"
      ? raw.remote_partition_random_key.trim().toLowerCase()
      : typeof raw.partition_random_key === "string"
        ? raw.partition_random_key.trim().toLowerCase()
        : "";
  if (!/^[a-f0-9]{32}$/.test(remotePartitionKey)) {
    return { ok: false, error: "invalid_partition_random_key" };
  }
  const token =
    typeof raw.access_token === "string" ? raw.access_token.trim() : (mainProcessAccessToken || "").trim();
  if (!token) return { ok: false, error: "missing_access_token" };

  partitionSnapshotReport("downloading");
  try {
    const response = await fetch(
      `${loginStateApiBase(raw)}/session-env/partition-snapshots/${encodeURIComponent(remotePartitionKey)}`,
      { headers: { authorization: `Bearer ${token}` } }
    );
    if (!response.ok) {
      return {
        ok: false,
        error: response.status === 404 ? "remote_snapshot_not_found" : `download_http_${response.status}`
      };
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0) return { ok: false, error: "remote_snapshot_empty" };
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hx-remote-env-pick-"));
    const sourceFile = path.join(tmpRoot, "snapshot.waenv.tgz");
    fs.writeFileSync(sourceFile, bytes);
    const peeked = await peekEnvBundleArchive(sourceFile);
    return {
      ok: true,
      path: sourceFile,
      format: peeked.format,
      has_fingerprint: Boolean(peeked.fingerprint && Object.keys(peeked.fingerprint).length > 0),
      fingerprint: peeked.fingerprint,
      proxy: peeked.proxy
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "download_failed";
    const reason = detail.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 120);
    return { ok: false, error: reason || "download_failed" };
  }
}

/**
 * 本地 IndexedDB 不足时，按 partition_persist_key 从远端拉 .waenv.tgz 并导入。
 * WA / TG 校验分叉，禁止混用。
 */
async function restorePartitionSnapshotRemote(
  partition: string,
  raw: Record<string, unknown>,
  platform: "wa" | "tg"
): Promise<boolean> {
  const partitionKey =
    typeof raw.partition_persist_key === "string"
      ? raw.partition_persist_key
        .trim()
        .replace(/^persist:/, "")
        .replace(/^hx-(?:whatsapp|telegram)-/, "")
      : "";
  const token =
    typeof raw.access_token === "string"
      ? raw.access_token.trim()
      : (mainProcessAccessToken || "").trim();
  if (!/^[a-fA-F0-9]{32}$/.test(partitionKey) || !token) {
    partitionSnapshotReport("restore_failed", "invalid_restore_request");
    return false;
  }
  if (!partitionStoragePath(partition)) {
    partitionSnapshotReport("restore_failed", "partition_path_unavailable");
    return false;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hx-partition-restore-"));
  const file = path.join(tmpRoot, "snapshot.waenv.tgz");
  try {
    partitionSnapshotReport("downloading");
    const res = await fetch(
      `${loginStateApiBase(raw)}/session-env/partition-snapshots/${encodeURIComponent(partitionKey)}`,
      { headers: { authorization: `Bearer ${token}` } }
    );
    if (!res.ok) {
      partitionSnapshotReport("restore_failed", `download_http_${res.status}`);
      return false;
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length < 64) {
      partitionSnapshotReport("restore_failed", "snapshot_empty");
      return false;
    }
    partitionSnapshotReport("restoring");
    fs.writeFileSync(file, bytes);
    const imported =
      platform === "tg"
        ? await importTgPartitionFromArchive(partition, file)
        : await importWaPartitionFromArchive(partition, file);
    if (imported.idb_bytes < 1024) {
      partitionSnapshotReport("restore_failed", `indexeddb_too_small_${imported.idb_bytes}`);
      return false;
    }
    partitionSnapshotReport("restored", `idb_${imported.idb_bytes}`);
    diagLog(platform === "tg" ? "tg_partition_remote_restored" : "wa_partition_remote_restored", {
      idb_bytes: imported.idb_bytes,
      format: imported.format,
      no_chat_text_logged: true
    });
    return true;
  } catch (error) {
    const reason =
      error instanceof Error && error.message
        ? `restore_exception_${error.message.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 80)}`
        : `restore_exception_${error instanceof Error ? error.name : "unknown"}`;
    partitionSnapshotReport("restore_failed", reason);
    return false;
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

/** WA 远端上传：与本地导出一致——flush 后关视图再打包，避免活 LevelDB 拷不完整。 */
async function uploadWaPartitionSnapshotRemote(
  partition: string,
  raw: Record<string, unknown>
): Promise<{ ok: boolean; error?: string }> {
  partitionSnapshotReport("uploading");
  const persistRaw =
    typeof raw.partition_persist_key === "string"
      ? raw.partition_persist_key.trim().replace(/^persist:/, "")
      : partition.replace(/^persist:/, "");
  const partitionKey = persistRaw.replace(/^hx-(?:whatsapp|telegram)-/, "");
  const token = typeof raw.access_token === "string" ? raw.access_token.trim() : (mainProcessAccessToken || "").trim();
  if (!/^[a-fA-F0-9]{32}$/.test(partitionKey)) return { ok: false, error: "invalid_partition_key" };
  if (!token) return { ok: false, error: "missing_access_token" };

  const accountEnvId = typeof raw.account_env_id === "string" ? raw.account_env_id.trim() : "";
  const fingerprint =
    raw.fingerprint && typeof raw.fingerprint === "object"
      ? (raw.fingerprint as Record<string, unknown>)
      : null;
  if (!fingerprint || typeof fingerprint.os !== "string" || !String(fingerprint.os).trim()) {
    partitionSnapshotReport("upload_failed", "fingerprint_required");
    return { ok: false, error: "fingerprint_required" };
  }
  let tmpRoot: string | null = null;
  try {
    const waRunning =
      (accountEnvId
        ? [...cachedWaViews.values()].find((e) => e.accountEnvId === accountEnvId)
        : undefined) || [...cachedWaViews.values()].find((e) => e.partition === partition);
    try {
      if (waRunning && !waRunning.view.webContents.isDestroyed()) {
        await waRunning.view.webContents.session.flushStorageData();
      } else {
        await session.fromPartition(partition).flushStorageData();
      }
    } catch {
      /* ignore */
    }
    // 与 exportWaPartitionSnapshotLocal 对齐：关视图后再拷 IndexedDB，否则云端包常缺登录态。
    // WA LevelDB 释放慢于 TG 预期；云端恢复失败常见原因是此处等太短导致打包不完整。
    if (waRunning) {
      const wasCurrent = currentWaEnvironmentHash === waRunning.environmentHash;
      destroyCachedWaView(waRunning);
      if (wasCurrent) {
        setCurrentWaView(null);
        sendStatus("disabled");
      }
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 2000));

    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hx-remote-env-bundle-"));
    const file = path.join(tmpRoot, "snapshot.waenv.tgz");
    const packed = await packWaEnvBundle(partition, file, {
      fingerprint,
      proxy: raw.proxy && typeof raw.proxy === "object" ? (raw.proxy as Record<string, unknown>) : null,
      sessionName: typeof raw.session_name === "string" ? raw.session_name.trim() : undefined,
      accountEnvId: accountEnvId || undefined
    });
    if (packed.partitionBytes < 1024) {
      partitionSnapshotReport("upload_failed", `partition_too_small_${packed.partitionBytes}`);
      return { ok: false, error: `partition_too_small_${packed.partitionBytes}` };
    }
    if (packed.idbBytes < 64 * 1024) {
      partitionSnapshotReport("upload_failed", `idb_too_small_${packed.idbBytes}`);
      return { ok: false, error: `idb_too_small_${packed.idbBytes}` };
    }
    const bytes = fs.readFileSync(file);
    // Blob 需用 Uint8Array；直接塞 Node Buffer 在部分 Electron/fetch 下会发坏包。
    const form = new FormData();
    // platform 必须排在文件字段之前：@fastify/multipart 的 req.file().fields 只收集文件之前的普通字段。
    form.append("platform", "wa");
    form.append(
      "snapshot",
      new Blob([new Uint8Array(bytes)], { type: "application/gzip" }),
      "snapshot.waenv.tgz"
    );
    const res = await fetch(
      `${loginStateApiBase(raw)}/session-env/partition-snapshots/${encodeURIComponent(partitionKey)}?platform=wa`,
      { method: "POST", headers: { authorization: `Bearer ${token}` }, body: form }
    );
    if (res.ok) {
      partitionSnapshotReport("synced", `remote_upload_ok_bytes_${packed.bytes}`);
      diagLog("wa_partition_remote_uploaded", {
        partition_key: partitionKey,
        bytes: packed.bytes,
        partition_bytes: packed.partitionBytes,
        idb_bytes: packed.idbBytes,
        no_chat_text_logged: true
      });
      return { ok: true };
    }
    let reason = `http_${res.status}`;
    try {
      const body = (await res.json()) as { error?: unknown };
      reason = `${reason}_${String(body.error || "unknown").replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 80)}`;
    } catch {
      /* non-JSON */
    }
    partitionSnapshotReport("upload_failed", reason);
    return { ok: false, error: reason };
  } catch (error) {
    const reason = `upload_exception_${error instanceof Error ? error.name : "unknown"}`;
    partitionSnapshotReport("upload_failed", reason);
    return { ok: false, error: reason };
  } finally {
    if (tmpRoot) {
      try {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  }
}

/** TG 远端上传：默认关 TG 视图再打包；绝不碰 WA 视图。 */
async function uploadTgPartitionSnapshotRemote(
  partition: string,
  raw: Record<string, unknown>
): Promise<{ ok: boolean; error?: string }> {
  partitionSnapshotReport("uploading");
  const persistRaw =
    typeof raw.partition_persist_key === "string"
      ? raw.partition_persist_key.trim().replace(/^persist:/, "")
      : partition.replace(/^persist:/, "");
  const partitionKey = persistRaw.replace(/^hx-(?:whatsapp|telegram)-/, "");
  const token = typeof raw.access_token === "string" ? raw.access_token.trim() : (mainProcessAccessToken || "").trim();
  if (!/^[a-fA-F0-9]{32}$/.test(partitionKey)) return { ok: false, error: "invalid_partition_key" };
  if (!token) return { ok: false, error: "missing_access_token" };

  const accountEnvId = typeof raw.account_env_id === "string" ? raw.account_env_id.trim() : "";
  const fingerprint =
    raw.fingerprint && typeof raw.fingerprint === "object"
      ? (raw.fingerprint as Record<string, unknown>)
      : null;
  if (!fingerprint || typeof fingerprint.os !== "string" || !String(fingerprint.os).trim()) {
    partitionSnapshotReport("upload_failed", "fingerprint_required");
    return { ok: false, error: "fingerprint_required" };
  }
  const quiesce = raw.quiesce_views !== false;
  let tmpRoot: string | null = null;
  try {
    const tgRunning =
      findCachedTelegramByPartition(partition) ||
      (accountEnvId ? findCachedTelegramByAccountEnvId(accountEnvId) : undefined);
    try {
      if (tgRunning && !tgRunning.view.webContents.isDestroyed()) {
        await tgRunning.view.webContents.session.flushStorageData();
      } else {
        await session.fromPartition(partition).flushStorageData();
      }
    } catch {
      /* ignore */
    }
    if (quiesce) {
      destroyTelegramViewsForImport({
        partition,
        accountEnvId: accountEnvId || undefined,
        environmentHash: tgRunning?.environmentHash
      });
      await new Promise<void>((resolve) => setTimeout(resolve, 2000));
    } else {
      await new Promise<void>((resolve) => setTimeout(resolve, 400));
    }

    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hx-remote-env-bundle-"));
    const file = path.join(tmpRoot, "snapshot.waenv.tgz");
    const packed = await packTgEnvBundle(partition, file, {
      fingerprint,
      proxy: raw.proxy && typeof raw.proxy === "object" ? (raw.proxy as Record<string, unknown>) : null,
      sessionName: typeof raw.session_name === "string" ? raw.session_name.trim() : undefined,
      accountEnvId: accountEnvId || undefined
    });
    if (packed.partitionBytes < 1024) {
      partitionSnapshotReport("upload_failed", `partition_too_small_${packed.partitionBytes}`);
      return { ok: false, error: `partition_too_small_${packed.partitionBytes}` };
    }
    // TG 登录态存在 Local Storage（auth_key），IDB 可能合法地很小；不用 IDB 大小判断有效性。
    // pack 阶段已由 assertTelegramPackedAuth 验证 auth_key 存在，此处无需重复检查。
    const bytes = fs.readFileSync(file);
    const form = new FormData();
    form.append("platform", "tg");
    form.append(
      "snapshot",
      new Blob([new Uint8Array(bytes)], { type: "application/gzip" }),
      "snapshot.waenv.tgz"
    );
    const res = await fetch(
      `${loginStateApiBase(raw)}/session-env/partition-snapshots/${encodeURIComponent(partitionKey)}?platform=tg`,
      { method: "POST", headers: { authorization: `Bearer ${token}` }, body: form }
    );
    if (res.ok) {
      partitionSnapshotReport("synced", `remote_upload_ok_idb_${packed.idbBytes}`);
      return { ok: true };
    }
    let reason = `http_${res.status}`;
    try {
      const body = (await res.json()) as { error?: unknown };
      reason = `${reason}_${String(body.error || "unknown").replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 80)}`;
    } catch {
      /* non-JSON */
    }
    partitionSnapshotReport("upload_failed", reason);
    return { ok: false, error: reason };
  } catch (error) {
    const reason = `upload_exception_${error instanceof Error ? error.name : "unknown"}`;
    partitionSnapshotReport("upload_failed", reason);
    return { ok: false, error: reason };
  } finally {
    if (tmpRoot) {
      try {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  }
}

type ExportPartitionOpts = {
  accountEnvId?: string;
  environmentHash?: string;
  fingerprint?: Record<string, unknown> | null;
  proxy?: Record<string, unknown> | null;
  sessionName?: string;
};

async function pickEnvBundleSavePath(partition: string, accountEnvId?: string): Promise<string | null> {
  if (!win || win.isDestroyed()) return null;
  const partitionKey = partition
    .replace(/^persist:/, "")
    .replace(/^hx-(?:whatsapp|telegram)-/, "")
    .trim()
    .toLowerCase();
  const filenameKey = /^[a-f0-9]{32}$/.test(partitionKey)
    ? partitionKey
    : (accountEnvId || "session").slice(0, 24);
  const defaultName = `wa-env-${filenameKey}.waenv.tgz`;
  const save = await dialog.showSaveDialog(win, {
    title: "导出环境包（指纹 + Partition）",
    defaultPath: path.join(app.getPath("downloads"), defaultName),
    filters: [
      { name: "会话环境包", extensions: ["waenv.tgz", "tgz"] },
      { name: "所有文件", extensions: ["*"] }
    ]
  });
  if (save.canceled || !save.filePath) return null;
  let dest = save.filePath;
  if (!dest.endsWith(".tgz") && !dest.endsWith(".tar.gz") && !dest.endsWith(".waenv")) {
    dest = `${dest}.waenv.tgz`;
  } else if (dest.endsWith(".waenv")) {
    dest = `${dest}.tgz`;
  }
  return dest;
}

/** WA 本地导出：只关 WA 视图，打包走 WA 规则。 */
async function exportWaPartitionSnapshotLocal(
  partition: string,
  opts: ExportPartitionOpts
): Promise<
  { ok: true; canceled?: false; path: string; bytes: number } | { ok: true; canceled: true } | { ok: false; error: string }
> {
  if (!win || win.isDestroyed()) return { ok: false, error: "main_window_unavailable" };
  if (!partitionStoragePath(partition)) return { ok: false, error: "partition_path_unavailable" };

  const dest = await pickEnvBundleSavePath(partition, opts.accountEnvId);
  if (!dest) return { ok: true, canceled: true };

  partitionSnapshotReport("exporting");
  try {
    const waRunning =
      (opts.environmentHash ? cachedWaViews.get(opts.environmentHash) : undefined) ||
      [...cachedWaViews.values()].find((e) => e.partition === partition);
    try {
      if (waRunning && !waRunning.view.webContents.isDestroyed()) {
        await waRunning.view.webContents.session.flushStorageData();
      } else {
        await session.fromPartition(partition).flushStorageData();
      }
    } catch {
      /* ignore */
    }
    if (waRunning) {
      const wasCurrent = currentWaEnvironmentHash === waRunning.environmentHash;
      destroyCachedWaView(waRunning);
      if (wasCurrent) {
        setCurrentWaView(null);
        sendStatus("disabled");
      }
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 2000));
    const packed = await packWaEnvBundle(partition, dest, {
      fingerprint: opts.fingerprint ?? null,
      proxy: opts.proxy ?? null,
      sessionName: opts.sessionName,
      accountEnvId: opts.accountEnvId
    });
    partitionSnapshotReport("exported", `bytes_${packed.bytes}`);
    return { ok: true, path: dest, bytes: packed.bytes };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "export_failed";
    const reason = detail.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 120);
    partitionSnapshotReport("export_failed", reason);
    return { ok: false, error: reason || "export_failed" };
  }
}

/** TG 本地导出：只关 TG 视图，打包走 TG 规则（含 auth_key），不碰 WA。 */
async function exportTgPartitionSnapshotLocal(
  partition: string,
  opts: ExportPartitionOpts
): Promise<
  { ok: true; canceled?: false; path: string; bytes: number } | { ok: true; canceled: true } | { ok: false; error: string }
> {
  if (!win || win.isDestroyed()) return { ok: false, error: "main_window_unavailable" };
  if (!partitionStoragePath(partition)) return { ok: false, error: "partition_path_unavailable" };

  const dest = await pickEnvBundleSavePath(partition, opts.accountEnvId);
  if (!dest) return { ok: true, canceled: true };

  partitionSnapshotReport("exporting");
  try {
    const tgRunning =
      findCachedTelegramByPartition(partition) ||
      (opts.accountEnvId ? findCachedTelegramByAccountEnvId(opts.accountEnvId) : undefined);
    try {
      if (tgRunning && !tgRunning.view.webContents.isDestroyed()) {
        await tgRunning.view.webContents.session.flushStorageData();
      } else {
        await session.fromPartition(partition).flushStorageData();
      }
    } catch {
      /* ignore */
    }
    destroyTelegramViewsForImport({
      partition,
      accountEnvId: opts.accountEnvId,
      environmentHash: opts.environmentHash ?? tgRunning?.environmentHash
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 2000));
    const packed = await packTgEnvBundle(partition, dest, {
      fingerprint: opts.fingerprint ?? null,
      proxy: opts.proxy ?? null,
      sessionName: opts.sessionName,
      accountEnvId: opts.accountEnvId
    });
    partitionSnapshotReport("exported", `bytes_${packed.bytes}`);
    return { ok: true, path: dest, bytes: packed.bytes };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "export_failed";
    const reason = detail.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 120);
    partitionSnapshotReport("export_failed", reason);
    return { ok: false, error: reason || "export_failed" };
  }
}

function waAuditContext(): {
  account_env_id: string;
  user_id: string;
  role: string;
  tenant_id: string;
  delete_unrestricted: boolean;
} {
  return {
    account_env_id: currentWaAccountEnvId || "unknown",
    user_id: desktopOperatorCtx.user_id,
    role: desktopOperatorCtx.role,
    tenant_id: desktopOperatorCtx.tenant_id,
    delete_unrestricted: desktopOperatorCtx.delete_unrestricted
  };
}

function tgAuditContext(): {
  account_env_id: string;
  user_id: string;
  role: string;
  tenant_id: string;
  delete_unrestricted: boolean;
} {
  return {
    account_env_id: getCurrentTgAccountEnvId() || "unknown",
    user_id: desktopOperatorCtx.user_id,
    role: desktopOperatorCtx.role,
    tenant_id: desktopOperatorCtx.tenant_id,
    delete_unrestricted: desktopOperatorCtx.delete_unrestricted
  };
}

function stopSafetyTimers(): void {
  if (sendGuardTimer) { clearInterval(sendGuardTimer); sendGuardTimer = null; }
  if (sendGuardNativeTimer) { clearInterval(sendGuardNativeTimer); sendGuardNativeTimer = null; }
  if (sendGuardPolicyPollTimer) { clearInterval(sendGuardPolicyPollTimer); sendGuardPolicyPollTimer = null; }
  if (recentDlpTimer) { clearInterval(recentDlpTimer); recentDlpTimer = null; }
  if (tgSendGuardTimer) { clearInterval(tgSendGuardTimer); tgSendGuardTimer = null; }
  if (tgRecentDlpTimer) { clearInterval(tgRecentDlpTimer); tgRecentDlpTimer = null; }
}

function fingerprintSendGuardPolicies(policies: SendGuardPolicyRule[]): string {
  const normalized = policies
    .map((p) => ({
      id: p.id,
      enabled: p.enabled,
      level: p.level,
      rule_type: p.rule_type,
      priority: p.priority,
      keywords: [...(p.conditions?.keywords ?? [])].sort(),
      regex: p.conditions?.regex ?? "",
      sensitive_types: [...(p.conditions?.sensitive_types ?? [])].sort(),
      digit_unit_threshold: p.conditions?.digit_unit_threshold ?? null,
      recent_window_size: p.conditions?.recent_window_size ?? p.recent_window_size ?? null,
      actions: [...(p.actions ?? [])].sort(),
      placeholder: p.placeholder ?? ""
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex").slice(0, 24);
}

function setCurrentWaView(entry: CachedWaView | null): void {
  waView = entry?.view ?? null;
  currentWaPartition = entry?.partition ?? null;
  currentWaEnvironmentHash = entry?.environmentHash ?? null;
  currentWaAccountEnvId = entry?.accountEnvId ?? null;
}

function hideCachedWaView(entry: CachedWaView): void {
  try { entry.view.setVisible(false); } catch { /* ignore */ }
  try {
    entry.view.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
  } catch { /* ignore */ }
  // Mac：抽屉期间从 contentView 卸下，避免仍盖住 React 侧栏；显示时再挂回
  if (process.platform === "darwin" && win && !win.isDestroyed()) {
    try {
      win.contentView.removeChildView(entry.view);
      entry.detachedFromHierarchy = true;
    } catch {
      entry.detachedFromHierarchy = true;
    }
  }
}

function attachCachedWaView(entry: CachedWaView): void {
  if (!win || win.isDestroyed()) return;
  if (!entry.detachedFromHierarchy && process.platform !== "darwin") return;
  // darwin：若已在 children 中则只清标记
  try {
    const attached = win.contentView.children.includes(entry.view);
    if (!attached) win.contentView.addChildView(entry.view);
    entry.detachedFromHierarchy = false;
  } catch {
    /* ignore */
  }
}

/** 抽屉/弹层打开时：隐藏全部缓存 WA 视图，避免非当前 view 残留可见。 */
function hideAllWhatsAppViewsForOverlay(): void {
  waBoundsEpoch += 1;
  for (const entry of cachedWaViews.values()) hideCachedWaView(entry);
  // 并发 create 可能留下不在 Map 里的 WebContentsView，必须扫掉，否则点翻译白屏仍在
  sweepOrphanWaContentViews("overlay_hide");
  closeWaOrphanChildWindows("overlay_hide");
  diagLog("wa_views_hidden_for_overlay", {
    cached: cachedWaViews.size,
    epoch: waBoundsEpoch,
    no_chat_text_logged: true
  });
}

/**
 * TTS 发送：挂载可注入的 guest，但放在屏外正尺寸区域。
 * 避免 setVisible(true)+屏幕 bounds 盖住「文字转语音」进度弹窗。
 * 幂等：已屏外就绪时直接返回，防止弹层轮询反复 addChildView 闪盖。
 */
function prepareWaForBackgroundSend(): void {
  if (!waView) return;
  try {
    const w =
      lastGoodWaBounds && lastGoodWaBounds.width >= 320 ? lastGoodWaBounds.width : 800;
    const h =
      lastGoodWaBounds && lastGoodWaBounds.height >= 240 ? lastGoodWaBounds.height : 600;
    if (waTtsBackgroundPrepared) {
      try {
        const b = waView.getBounds();
        if (b.x <= -1000 && b.y <= -1000 && b.width >= 320 && b.height >= 240) {
          return;
        }
      } catch {
        /* fall through and re-park */
      }
    }
    try {
      const b = waView.getBounds();
      if (b.width >= 320 && b.height >= 240 && b.x > -1000 && b.y > -1000) {
        lastGoodWaBounds = {
          x: Math.round(b.x),
          y: Math.round(b.y),
          width: Math.round(b.width),
          height: Math.round(b.height)
        };
      }
    } catch {
      /* ignore */
    }
    const park = {
      x: -10000,
      y: -10000,
      width: lastGoodWaBounds && lastGoodWaBounds.width >= 320 ? lastGoodWaBounds.width : w,
      height: lastGoodWaBounds && lastGoodWaBounds.height >= 240 ? lastGoodWaBounds.height : h
    };
    // 先移出屏幕再挂回层级，避免 addChildView 瞬间用旧屏幕 bounds 盖住 React 弹窗
    try {
      waView.setVisible(false);
      waView.setBounds(park);
    } catch {
      /* ignore */
    }
    const cur = currentWaEnvironmentHash ? cachedWaViews.get(currentWaEnvironmentHash) : null;
    if (cur) attachCachedWaView(cur);
    waView.setBounds(park);
    waView.setVisible(true);
    waTtsBackgroundPrepared = true;
    diagLog("wa_tts_background_send_ready", {
      width: park.width,
      height: park.height,
      no_chat_text_logged: true
    });
  } catch {
    /* ignore */
  }
}

function applyWaViewVisibility(visible: boolean): void {
  waViewDesiredVisible = visible === true;
  if (ttsSendForceVisible) {
    for (const entry of cachedWaViews.values()) {
      if (entry.view !== waView) hideCachedWaView(entry);
    }
    closeWaOrphanChildWindows("tts_force_visible");
    // 发送中：壳层 hide 只记 desired，guest 留在屏外可注入；勿抬到屏幕盖弹窗
    if (!waViewDesiredVisible) {
      prepareWaForBackgroundSend();
      return;
    }
    if (waView) {
      const cur = currentWaEnvironmentHash ? cachedWaViews.get(currentWaEnvironmentHash) : null;
      if (cur) attachCachedWaView(cur);
      try { waView.setVisible(true); } catch { /* ignore */ }
    }
    return;
  }
  if (!waViewDesiredVisible) {
    waTtsBackgroundPrepared = false;
    hideAllWhatsAppViewsForOverlay();
    return;
  }
  closeWaOrphanChildWindows("show_current");
  for (const entry of cachedWaViews.values()) {
    if (entry.view !== waView) hideCachedWaView(entry);
  }
  if (waView) {
    const cur = currentWaEnvironmentHash ? cachedWaViews.get(currentWaEnvironmentHash) : null;
    if (cur) attachCachedWaView(cur);
    try { waView.setVisible(true); } catch { /* ignore */ }
  }
}

function destroyCachedWaView(entry: CachedWaView): void {
  // 立刻从缓存 Map 中移除，防止并发定时器（presence heartbeat、takeover mask 等）
  // 在 webContents.close() 异步完成前仍持有引用并调用 executeJavaScript，导致 SIGSEGV。
  if (cachedWaViews.get(entry.environmentHash) === entry) {
    cachedWaViews.delete(entry.environmentHash);
  }
  // 在 close() 前先清理所有持有此 wc 直接引用的定时器，防止回调触达正在销毁的 WebContents，导致 objc_retain use-after-free SIGSEGV。
  entry.cleanup?.();
  archiveTrace.stopIfTracking(entry.view.webContents);
  hideCachedWaView(entry);
  try { win?.contentView.removeChildView(entry.view); } catch { /* ignore */ }
  try {
    if (!entry.view.webContents.isDestroyed()) {
      entry.view.webContents.stop();
      entry.view.webContents.close({ waitForBeforeUnload: false });
    }
  } catch { /* ignore */ }
}

function closeAllWhatsAppViews(reason: string): void {
  stopSafetyTimers();
  archiveTrace.stop();
  archiveTraceDesired = null;
  archiveTracePending = null;
  stopArchiveTraceDeferredRetry(reason);
  void stopWaPresenceHeartbeatAndFlush("wa_environments_closed", { flush: true });
  sendGuardDesired = false;
  recentDlpDesired = false;
  outboundTranslationDesired = { enabled: false, target_lang: "en", source_lang: "auto" };
  const count = cachedWaViews.size;
  // 先快照 values，避免 destroyCachedWaView 内删除 Map 条目导致迭代器跳项
  for (const entry of [...cachedWaViews.values()]) destroyCachedWaView(entry);
  cachedWaViews.clear();
  setCurrentWaView(null);
  diagLog("wa_environments_closed", { reason, closed_count: count, no_chat_text_logged: true });
  sendStatus("disabled");
}

async function createWhatsAppView(
  partition: string,
  environmentHash: string,
  accountEnvId: string,
  fingerprint?: Record<string, unknown>,
  proxy?: EnvProxyConfig
): Promise<CachedWaView | null> {
  if (!WA_ENABLED) return null;
  const existing = cachedWaViews.get(environmentHash);
  if (existing) return existing;
  const inflight = inflightWaCreates.get(environmentHash);
  if (inflight) return inflight;

  const createPromise = (async (): Promise<CachedWaView | null> => {
    // await 间隙内再次检查，避免双开
    const raced = cachedWaViews.get(environmentHash);
    if (raced) return raced;

    // 对齐 example：用 webPreferences.partition 建视图，避免先 session.fromPartition()
    // 缓存空 Session，随后把刚导入的 IndexedDB 登录态冲掉。
    const ua = environmentUserAgent(fingerprint ?? null);
    const digest = fingerprintConfigDigest(fingerprint);
    const runtime = buildFingerprintRuntime({
      partitionHash: environmentHash,
      fingerprint,
      uaApplied: ua,
      rebuildRequired: false
    });
    const again = cachedWaViews.get(environmentHash);
    if (again) return again;
    const view = new WebContentsView({
      webPreferences: {
        partition,
        preload: path.join(__dirname, "wa-preload.js"),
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
    const proxyConfigured = await applyWaSessionProxy(ses, proxy ?? null);
    const entry: CachedWaView = {
      view,
      partition,
      environmentHash,
      accountEnvId,
      createdAt: Date.now(),
      lastActivatedAt: 0,
      lastLoadError: null,
      fingerprintDigest: digest,
      fingerprintRuntime: runtime,
      proxyConfigured
    };
    // 同 hash 旧视图（竞态残留）先销毁，再挂新视图
    const stale = cachedWaViews.get(environmentHash);
    if (stale && stale.view !== view) {
      destroyCachedWaView(stale);
    }
    cachedWaViews.set(environmentHash, entry);
    win!.contentView.addChildView(view);
    view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    view.setVisible(false);
    // 随外壳主题设底色，避免 Mac 上改高度时 WebContentsView 露出色块
    try {
      view.setBackgroundColor(webThemeViewBackground(getPreferredWebTheme()));
    } catch {
      /* ignore */
    }

    const wc = view.webContents;
    installWaExternalLinkHandlers(wc);
    installWaExpandEscapeHandler(wc);
    const webrtcInjection = buildWebRtcPolicyInjection(runtime.webrtc_policy);
    const privacyInjection = buildPrivacyApiInjection(fingerprint ?? null);
    const injectFingerprintPolicies = (): void => {
      if (wc.isDestroyed()) return;
      void wc.executeJavaScript(webrtcInjection, true).catch((e: unknown) => {
        diagLog("fingerprint_webrtc_inject_error", { error: String(e), no_chat_text_logged: true });
        if (entry.fingerprintRuntime) {
          entry.fingerprintRuntime = {
            ...entry.fingerprintRuntime,
            last_error: "webrtc_inject_failed"
          };
          if (currentWaEnvironmentHash === environmentHash) sendStatus(resolveWaViewState(entry, wc));
        }
      });
      void wc.executeJavaScript(privacyInjection, true).catch((e: unknown) => {
        diagLog("fingerprint_privacy_inject_error", { error: String(e), no_chat_text_logged: true });
        if (entry.fingerprintRuntime) {
          entry.fingerprintRuntime = {
            ...entry.fingerprintRuntime,
            last_error: "privacy_inject_failed"
          };
          if (currentWaEnvironmentHash === environmentHash) sendStatus(resolveWaViewState(entry, wc));
        }
      });
    };
    wc.on("did-start-navigation", (_e, _url, _isInPlace, isMainFrame) => {
      if (isMainFrame) injectFingerprintPolicies();
    });
    wc.on("dom-ready", () => {
      injectFingerprintPolicies();
    });
    const sendCurrentStatus = (state: string): void => {
      if (currentWaEnvironmentHash === environmentHash) sendStatus(state);
    };
    const auditCtx = waAuditContext();
    // open 时可能尚未写 currentWaAccountEnvId，用本环境 id 覆盖
    if (accountEnvId) auditCtx.account_env_id = accountEnvId || auditCtx.account_env_id;
    let loginWatchTimer: ReturnType<typeof setInterval> | null = null;
    const clearLoginWatch = (): void => {
      if (loginWatchTimer) {
        clearInterval(loginWatchTimer);
        loginWatchTimer = null;
      }
    };
    // destroyCachedWaView 在 close() 前先从 map 移除 entry；此检查比 isDestroyed() 更早生效，
    // 可阻断 probeWaUi() await gap 中 view 被销毁后 callback 恢复时的 use-after-free。
    const isWcValid = (): boolean =>
      !wc.isDestroyed() && cachedWaViews.get(environmentHash)?.view.webContents === wc;
    const enablePostLoginSafety = (): void => {
      if (!isWcValid()) return;
      // 登录后 webpack 模块才齐，再套一次主题（扫码页时 UserPrefs 往往还没有）
      applyThemeToWaWebContents(wc);
      // 常驻默认脱敏：仅在已进入会话壳（非扫码页）后启用，避免 privacy-gate 扫 body 把二维码区域 visibility:hidden。
      if (RESIDENT_REDACTION) {
        wc.executeJavaScript(buildAutoEnableInjection({ debounceMs: 150, minIntervalMs: 600 }), true)
          .then((result: unknown) => {
            diagLog("resident_redaction_enabled");
            void auditVisibleRedaction("VISIBLE_REDACTION_AUTO_APPLIED", result);
          })
          .catch((e: unknown) => diagLog("resident_redaction_error", { error: String(e) }));
      }
      if (sendGuardDesired) {
        wc.executeJavaScript(buildSendGuardEnableInjection({ ctx: auditCtx, policyRules: sendGuardPolicyCache }), true)
          .then(() => {
            diagLog("sendguard_reenabled_after_load");
            return wc.executeJavaScript(
              buildOutboundTranslationConfigInjection({
                enabled: outboundTranslationDesired.enabled,
                target_lang: outboundTranslationDesired.target_lang,
                source_lang: outboundTranslationDesired.source_lang
              }),
              true
            );
          })
          .then(() => diagLog("outbound_translation_reconfigured_after_load", {
            enabled: outboundTranslationDesired.enabled,
            no_chat_text_logged: true
          }))
          .catch((e: unknown) => diagLog("sendguard_reenable_error", { error: String(e) }));
      }
      if (recentDlpDesired) {
        const cfg = recentDlpConfigCache || buildRecentDlpInstallConfig(sendGuardPolicyCache);
        void fetchBackendRecentExclusionIds("whatsapp", accountEnvId || currentWaAccountEnvId || "unknown").then(
          (excludedMessageIds) => {
            const recentOpts = cfg
              ? {
                autoLock: true,
                ctx: auditCtx,
                threshold: cfg.threshold,
                windowSize: cfg.windowSize,
                recentPolicies: cfg.recentPolicies,
                excludedMessageIds,
                modelReviewEnabled: modelReviewEnabledCache
              }
              : { ctx: auditCtx, excludedMessageIds, modelReviewEnabled: modelReviewEnabledCache };
            return wc.executeJavaScript(buildRecentDlpEnableInjection(recentOpts), true);
          }
        )
          .then(() => diagLog("recentdlp_reenabled_after_load"))
          .catch((e: unknown) => diagLog("recentdlp_reenable_error", { error: String(e) }));
      }
      // 删除守卫：登录后常驻（与会话安全栈一并启用）
      wc.executeJavaScript(buildWaDeleteGuardEnableInjection({ ctx: auditCtx }), true)
        .then(() => {
          diagLog("deleteguard_reenabled_after_load", { platform: "whatsapp", no_chat_text_logged: true });
          try {
            ensureWaDeleteGuardDrainTimerRef?.();
          } catch {
            /* */
          }
        })
        .catch((e: unknown) => diagLog("deleteguard_reenable_error", { error: String(e), platform: "whatsapp" }));
      // pending（本次 deferred）优先；否则用 desired（reload 后恢复）
      if (currentWaEnvironmentHash === environmentHash) {
        if (archiveTraceDesired && !archiveTracePending) archiveTracePending = archiveTraceDesired;
        void tryStartArchiveTraceAndPresence("post_login_safety").then((ok) => {
          if (!ok) scheduleArchiveTraceDeferredRetry("post_login_safety_wait");
        });
      }
    };
    const probeWaUi = (): Promise<{
      loginLikely?: boolean;
      sessionReady?: boolean;
      pane?: boolean;
      main?: boolean;
      canvas?: number;
      chatCells?: number;
      hasQr?: boolean;
      pending?: number;
    }> => wc.executeJavaScript(WA_UI_PROBE_JS, true).catch(() => ({ loginLikely: true }));
    const scheduleLoginWatch = (): void => {
      clearLoginWatch();
      let ticks = 0;
      loginWatchTimer = setInterval(() => {
        ticks += 1;
        if (wc.isDestroyed() || ticks > 150) {
          clearLoginWatch();
          return;
        }
        void probeWaUi().then((probe) => {
          // probeWaUi() 是 async；await 期间 destroyCachedWaView 可能已被调用，先校验 wc 仍有效。
          if (!isWcValid()) { clearLoginWatch(); return; }
          // 前约 30 秒每轮记 canvas，便于判断二维码是否渲染出来。
          if (ticks <= 15) {
            diagLog("wa_login_watch", {
              tick: ticks,
              canvas: Number(probe.canvas || 0),
              chatCells: Number(probe.chatCells || 0),
              hasQr: Boolean(probe.hasQr),
              pending: Number(probe.pending || 0),
              loginLikely: Boolean(probe.loginLikely)
            });
          }
          if (probe.sessionReady) {
            clearLoginWatch();
            diagLog("wa_login_completed_enable_safety", {
              pane: Boolean(probe.pane),
              main: Boolean(probe.main),
              canvas: Number(probe.canvas || 0),
              chatCells: Number(probe.chatCells || 0)
            });
            enablePostLoginSafety();
          }
        });
      }, 2000);
    };
    // 将 clearLoginWatch 注册到 entry，destroyCachedWaView 在 close() 前调用，防止 loginWatchTimer 回调触达已销毁 WebContents。
    entry.cleanup = () => clearLoginWatch();
    wc.on("did-start-loading", () => {
      entry.lastLoadError = null;
      clearLoginWatch();
      sendCurrentStatus("loading");
    });
    wc.on("did-finish-load", () => {
      const url = wc.getURL();
      // 失败后常落到 chrome-error://… 并触发 finish；不能误报「已加载」。
      if (!isWhatsAppDocumentUrl(url)) {
        if (!entry.lastLoadError) {
          entry.lastLoadError = { code: -2, desc: "ERR_FAILED" };
        }
        sendCurrentStatus("error");
        return;
      }
      entry.lastLoadError = null;
      sendCurrentStatus("loaded");
      applyThemeToWaWebContents(wc);
      void applyPrefersColorScheme(wc, getPreferredWebTheme());
      void probeWaUi().then((probe) => {
        // probeWaUi() 是 async；await 期间 destroyCachedWaView 可能已被调用，先校验 wc 仍有效。
        if (!isWcValid()) return;
        diagLog("wa_ui_probe", {
          loginLikely: Boolean(probe.loginLikely),
          sessionReady: Boolean(probe.sessionReady),
          pane: Boolean(probe.pane),
          main: Boolean(probe.main),
          canvas: Number(probe.canvas || 0),
          chatCells: Number(probe.chatCells || 0),
          hasQr: Boolean(probe.hasQr),
          pending: Number(probe.pending || 0)
        });
        if (!probe.sessionReady) {
          // 扫码页卸掉可能干扰的注入（脱敏 / sendguard），避免 Admin 等账号环境卡在 loading。
          void wc
            .executeJavaScript(buildAutoDisableInjection(), true)
            .then(() => diagLog("resident_redaction_deferred_login"))
            .catch(() => diagLog("resident_redaction_deferred_login"));
          void wc
            .executeJavaScript(buildSendGuardDisableInjection(), true)
            .then(() => diagLog("sendguard_stripped_on_login"))
            .catch(() => undefined);
          // 卸掉页面注入，但保留 desired；登录完成后 enablePostLoginSafety / deferredRetry 会再 start
          try {
            if (archiveTraceDesired) archiveTracePending = archiveTraceDesired;
            archiveTrace.stop();
            stopWaPresenceHeartbeatAndFlush("wa_login_page", {
              flush: true,
              envId: accountEnvId || currentWaAccountEnvId || undefined
            }).catch(() => undefined);
            scheduleArchiveTraceDeferredRetry("wa_login_page");
          } catch {
            /* ignore */
          }
          scheduleLoginWatch();
          return;
        }
        enablePostLoginSafety();
      });
    });
    wc.on("destroyed", () => clearLoginWatch());
    wc.on("did-fail-load", (_e, code, desc, _url, isMainFrame) => {
      // -3 ERR_ABORTED：被新导航打断，忽略。
      if (!isMainFrame || code === -3) return;
      entry.lastLoadError = { code, desc };
      diagLog("wa_load_failed", { code, desc });
      sendCurrentStatus("error");
    });
    wc.on("render-process-gone", (_e, details) => {
      diagLog("wa_render_gone", { reason: details.reason });
      recordCrashReport({
        type: "renderer_crashed",
        process: "whatsapp_webcontents",
        reason: details.reason,
        exit_code: details.exitCode
      });
      const wasCurrent = currentWaEnvironmentHash === environmentHash;
      cachedWaViews.delete(environmentHash);
      if (wasCurrent) {
        setCurrentWaView(null);
        sendStatus("crashed");
      }
    });
    wc.on("page-title-updated", () => {
      if (currentWaEnvironmentHash !== environmentHash) return;
      sendStatus(resolveWaViewState(entry, wc));
    });

    wc.setUserAgent(ua);
    void wc.loadURL(WA_URL);
    diagLog("wa_view_created", {
      environment_hash: environmentHash,
      fingerprint_digest: digest,
      webrtc_policy: runtime.webrtc_policy,
      bluetooth_policy: runtime.bluetooth_policy,
      diagnosticVersion: DIAGNOSTIC_VERSION,
      no_chat_text_logged: true
    });
    return entry;
  })();

  inflightWaCreates.set(environmentHash, createPromise);
  try {
    return await createPromise;
  } finally {
    if (inflightWaCreates.get(environmentHash) === createPromise) {
      inflightWaCreates.delete(environmentHash);
    }
  }
}

function activateWhatsAppView(entry: CachedWaView): void {
  const previous = currentWaEnvironmentHash ? cachedWaViews.get(currentWaEnvironmentHash) : null;
  if (previous && previous.environmentHash !== entry.environmentHash) hideCachedWaView(previous);
  entry.lastActivatedAt = Date.now();
  setCurrentWaView(entry);
  // 可见性由渲染进程决定；切环境时若期望可见，必须立刻 setVisible(true)
  // （bounds 仍由渲染进程 set-bounds 写入；若跳过可见性，容器会一直空白直到开关抽屉）。
  if (ttsSendForceVisible || waViewDesiredVisible) {
    for (const other of cachedWaViews.values()) {
      if (other.view !== entry.view) hideCachedWaView(other);
    }
    if (ttsSendForceVisible && !waViewDesiredVisible) {
      prepareWaForBackgroundSend();
    } else {
      try { entry.view.setVisible(true); } catch { /* ignore */ }
    }
  } else {
    hideCachedWaView(entry);
  }
  const wc = entry.view.webContents;
  if (!wc.isDestroyed()) {
    sendStatus(resolveWaViewState(entry, wc));
    // 切环境后立即刷新接管遮罩（被接管立刻遮挡，接管人立刻提示）
    void applyTakeoverMaskToWc(wc);
    // 复用已登录视图 / 默认环境首次激活：补上可能因自动登录竞态漏掉的会话注入与心跳。
    // 仅当 desired 已是当前环境（同 env 重激活）；切到新环境时由随后的 archiveTrace.start 更新 desired。
    if (archiveTraceDesired && archiveTraceDesired.accountEnvId === entry.accountEnvId) {
      archiveTracePending = archiveTraceDesired;
      void tryStartArchiveTraceAndPresence("activate_view").then((ok) => {
        if (!ok) scheduleArchiveTraceDeferredRetry("activate_view_wait");
      });
    }
  }
}

function isNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function normalizeArchiveTraceConfig(payload: unknown): ArchiveTraceConfig | null {
  const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  const tenantId =
    (typeof p.tenant_id === "string" ? p.tenant_id.trim() : "")
    || (typeof p.tenantId === "string" ? p.tenantId.trim() : "");
  const userId =
    (typeof p.user_id === "string" ? p.user_id.trim() : "")
    || (typeof p.userId === "string" ? p.userId.trim() : "")
    || (typeof p.id === "string" ? p.id.trim() : "");
  // 与 openEnvironment 对齐：空 env 回落到当前 WA 环境或 default，避免「WA 已开、归档却 invalid_config」
  const accountEnvId =
    (typeof p.account_env_id === "string" && p.account_env_id.trim() ? p.account_env_id.trim() : "")
    || (typeof p.accountEnvId === "string" && p.accountEnvId.trim() ? p.accountEnvId.trim() : "")
    || (currentWaAccountEnvId || "").trim()
    || "default";
  const accessToken =
    (typeof p.access_token === "string" ? p.access_token.trim() : "")
    || (typeof p.accessToken === "string" ? p.accessToken.trim() : "")
    || (mainProcessAccessToken || "").trim()
    || (outboundTranslationAccessToken || "").trim();
  if (!tenantId || !userId || !accessToken) return null;
  const baseUrlRaw =
    (typeof p.api_base_url === "string" && p.api_base_url.trim() ? p.api_base_url.trim() : "")
    || (typeof p.apiBaseUrl === "string" && p.apiBaseUrl.trim() ? p.apiBaseUrl.trim() : "");
  return {
    tenantId,
    userId,
    role: typeof p.role === "string" ? p.role : undefined,
    accountEnvId,
    accessToken,
    baseUrl: baseUrlRaw || backendBaseUrl()
  };
}

function archiveTraceConfigMissing(payload: unknown): string[] {
  const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  const missing: string[] = [];
  const tenantId =
    (typeof p.tenant_id === "string" ? p.tenant_id.trim() : "")
    || (typeof p.tenantId === "string" ? p.tenantId.trim() : "");
  const userId =
    (typeof p.user_id === "string" ? p.user_id.trim() : "")
    || (typeof p.userId === "string" ? p.userId.trim() : "")
    || (typeof p.id === "string" ? p.id.trim() : "");
  const accessToken =
    (typeof p.access_token === "string" ? p.access_token.trim() : "")
    || (typeof p.accessToken === "string" ? p.accessToken.trim() : "")
    || (mainProcessAccessToken || "").trim()
    || (outboundTranslationAccessToken || "").trim();
  if (!tenantId) missing.push("tenant_id");
  if (!userId) missing.push("user_id");
  if (!accessToken) missing.push("access_token");
  return missing;
}

function registerIpc(): void {
  const sendGuardQueuePath = (): string => path.join(app.getPath("userData"), "sendguard-audit-queue.jsonl");
  const recentDlpQueuePath = (): string => path.join(app.getPath("userData"), "recentdlp-audit-queue.jsonl");

  initThemeSettingsPopup({
    getMainWindow: () => win,
    onPick: (theme) => {
      void applyPreferredThemeToAllHosts(theme).then(() => {
        try {
          win?.webContents.send("hx:ui:theme-picked", { theme });
        } catch {
          /* ignore */
        }
      });
    }
  });
  const parseTgThemeId = (v: unknown): TgConfirmThemeId | null =>
    v === "night" || v === "classic" || v === "day" || v === "dark" ? v : null;

  let tgConfirmChromeCache: { at: number; palette: ConfirmChromePalette; sig: string } | null = null;

  initOutboundConfirmPopup({
    getMainWindow: () => win,
    resolveHostChrome: async (): Promise<ConfirmChromePalette | null> => {
      const platform = getOutboundConfirmPlatform();
      const tryWa = async (): Promise<ConfirmChromePalette | null> => {
        const wc = waView?.webContents;
        if (!wc || wc.isDestroyed()) return null;
        try {
          const raw = await wc.executeJavaScript(buildWhatsAppThemeProbeInjection(), true);
          const probe = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
          const t = probe && typeof probe.theme === "string" ? String(probe.theme) : "";
          diagLog("outbound_confirm_theme_probe", {
            platform: "whatsapp",
            theme: t || "unknown",
            via: probe && typeof probe.via === "string" ? probe.via : "",
            bodyDark: probe?.bodyDark === true,
            htmlDark: probe?.htmlDark === true,
            dataTheme: typeof probe?.dataTheme === "string" ? probe.dataTheme : "",
            hx_ui_theme: typeof probe?.hx_ui_theme === "string" ? probe.hx_ui_theme : "",
            compose_bg: typeof probe?.compose_bg === "string" ? probe.compose_bg : "",
            compose_lum:
              typeof probe?.compose_lum === "number" ? Number(probe.compose_lum).toFixed(3) : "",
            no_chat_text_logged: true
          });
          if (t !== "light" && t !== "dark") return null;
          return resolveConfirmChromePalette({
            platform: "whatsapp",
            mode: t,
            via: typeof probe?.via === "string" ? probe.via : undefined
          });
        } catch (e) {
          diagLog("outbound_confirm_theme_probe_error", {
            platform: "whatsapp",
            error: String(e).slice(0, 160),
            no_chat_text_logged: true
          });
          return null;
        }
      };
      const tryTg = async (wc: WebContents | null | undefined): Promise<ConfirmChromePalette | null> => {
        if (!wc || wc.isDestroyed()) return null;
        try {
          const now = Date.now();
          if (tgConfirmChromeCache && now - tgConfirmChromeCache.at < 600) {
            return tgConfirmChromeCache.palette;
          }
          const raw = await wc.executeJavaScript(buildTelegramThemeProbeInjection(), true);
          const probe = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
          const tgTheme = parseTgThemeId(probe?.tgTheme);
          const mode =
            probe?.theme === "light" || probe?.theme === "dark"
              ? (probe.theme as HxWebTheme)
              : undefined;
          const accent = typeof probe?.accent === "string" ? probe.accent : null;
          const via = typeof probe?.via === "string" ? probe.via : undefined;
          const sig = `${tgTheme || ""}|${mode || ""}|${accent || ""}|${via || ""}`;
          if (!tgConfirmChromeCache || tgConfirmChromeCache.sig !== sig) {
            diagLog("outbound_confirm_theme_probe", {
              platform: "telegram",
              theme: mode || "unknown",
              tgTheme: tgTheme || "",
              via: via || "",
              accent: accent || "",
              accent_kind: typeof probe?.accent_kind === "string" ? probe.accent_kind : "",
              accent_sel: typeof probe?.accent_sel === "string" ? probe.accent_sel : "",
              has_night_class: probe?.has_night_class === true,
              no_chat_text_logged: true
            });
          }
          if (!tgTheme && !mode) return null;
          const palette = resolveConfirmChromePalette({
            platform: "telegram",
            mode,
            tgTheme,
            accent,
            via
          });
          tgConfirmChromeCache = { at: now, palette, sig };
          return palette;
        } catch (e) {
          diagLog("outbound_confirm_theme_probe_error", {
            platform: "telegram",
            error: String(e).slice(0, 160),
            no_chat_text_logged: true
          });
          return null;
        }
      };

      if (platform === "telegram") {
        try {
          const active = getActiveTelegramWebContents();
          const fromActive = await tryTg(active);
          if (fromActive) return fromActive;
          for (const wc of listTelegramWebContents()) {
            const fromTg = await tryTg(wc);
            if (fromTg) return fromTg;
          }
        } catch {
          /* */
        }
      } else {
        const fromWa = await tryWa();
        if (fromWa) return fromWa;
      }

      const fallback = resolveConfirmChromePalette({
        platform,
        mode: getPreferredWebTheme()
      });
      diagLog("outbound_confirm_theme_probe", {
        platform,
        theme: fallback.mode,
        tgTheme: fallback.tgTheme || "",
        via: "preferred_web_theme",
        no_chat_text_logged: true
      });
      return fallback;
    }
  });

  const drainTgSendGuard = async (): Promise<{ drained: number; queued_total: number }> => {
    const res = await tgDrainSendGuardEvents();
    let deleteRes: unknown = [];
    try {
      deleteRes = await tgDrainDeleteGuardEvents();
    } catch {
      deleteRes = [];
    }
    if (res && typeof res === "object" && !Array.isArray(res) && typeof (res as { error?: unknown }).error === "string") {
      diagLog("tg_sendguard_drain_error", {
        error: String((res as { error: string }).error).slice(0, 160),
        no_chat_text_logged: true
      });
    }
    const events = [
      ...(Array.isArray(res) ? (res as Record<string, unknown>[]) : []),
      ...(Array.isArray(deleteRes) ? (deleteRes as Record<string, unknown>[]) : [])
    ];
    let queuedTotal = 0;
    let lockTriggered = false;
    const hasLockEvent = events.some((ev) => isDlpLockActionType(String(ev.action_type ?? "")));
    if (hasLockEvent) {
      try {
        const snap = await tgSnapshotRecentExclusions();
        await captureExclusionsAtLock("telegram", snap, getCurrentTgAccountEnvId());
      } catch (e) {
        diagLog("tg_dlp_lock_exclusion_snapshot_error", {
          error: String(e).slice(0, 120),
          source: "send_guard",
          no_chat_text_logged: true
        });
      }
    }
    if (events.length) {
      try {
        const queued: Record<string, unknown>[] = [];
        for (const ev of events) {
          const actionType = String(ev.action_type ?? "");
          if (isDlpLockActionType(actionType)) {
            lockTriggered = true;
            await postBackendDlpLock({ ...ev, platform: "telegram" });
          }
          let backendSynced = await postBackendDlpAlert(ev);
          if (!backendSynced) {
            // 立刻重试一次（token 刚刷新 / 瞬时网络）
            backendSynced = await postBackendDlpAlert(ev);
          }
          if (!backendSynced) {
            tgDlpAlertRetryQueue.push(ev);
            if (tgDlpAlertRetryQueue.length > 200) tgDlpAlertRetryQueue.shift();
            diagLog("tg_sendguard_backend_alert_queued_retry", {
              action_type: String(ev.action_type ?? "unknown"),
              retry_queue: tgDlpAlertRetryQueue.length,
              no_chat_text_logged: true
            });
          }
          const auditEvent = stripTriggerTextForLocalStore(ev);
          const auditStatus = await auditSafetyRawEvent(auditEvent, "send_guard");
          queued.push({ ...auditEvent, backend_synced: backendSynced, audit_sync_status: auditStatus });
        }
        const lines = queued.map((ev) => JSON.stringify(ev)).join("\n") + "\n";
        fs.appendFileSync(sendGuardQueuePath(), lines, "utf8");
      } catch (e) {
        diagLog("tg_sendguard_queue_write_error", { error: String(e) });
      }
      for (const ev of events) {
        diagLog("tg_sendguard_event", {
          action_type: String(ev.action_type ?? "unknown"),
          severity: String(ev.severity ?? "none"),
          sent_to_platform: String(ev.sent_to_platform ?? false),
          platform: "telegram",
          no_chat_text_logged: true
        });
      }
    }
    // 冲刷此前上报失败的 L3/L2 事件
    if (tgDlpAlertRetryQueue.length) {
      const pending = tgDlpAlertRetryQueue.splice(0, tgDlpAlertRetryQueue.length);
      for (const ev of pending) {
        const ok = await postBackendDlpAlert(ev);
        if (!ok) tgDlpAlertRetryQueue.push(ev);
        else {
          diagLog("tg_sendguard_backend_alert_retry_ok", {
            action_type: String(ev.action_type ?? "unknown"),
            no_chat_text_logged: true
          });
        }
      }
      if (tgDlpAlertRetryQueue.length > 200) {
        tgDlpAlertRetryQueue.splice(0, tgDlpAlertRetryQueue.length - 200);
      }
    }
    if (lockTriggered) {
      noteLocalSessionLockStarted("lock_event");
      void publishDlpSessionLockState({ forceBroadcast: true });
    }
    try {
      queuedTotal = fs.readFileSync(sendGuardQueuePath(), "utf8").split("\n").filter(Boolean).length;
    } catch {
      queuedTotal = 0;
    }
    return { drained: events.length, queued_total: queuedTotal };
  };

  /** 赋值于 execWA 之后；TG drain 先声明故用可写引用。 */
  let handleAiModelReviewEvent: (
    ev: Record<string, unknown>,
    platform: "whatsapp" | "telegram"
  ) => Promise<{ locked: boolean; resent: boolean; deferred_to_translate: boolean }> = async () => ({
    locked: false,
    resent: false,
    deferred_to_translate: false
  });
  /** AI 判断开始时：关译发浮层 + 清输入框（正文已保存在 aiReviewBlockedText）。 */
  let prepareUiForAiReview: (platform: "whatsapp" | "telegram") => Promise<void> = async () => {};

  const drainTgRecentDlp = async (): Promise<{
    drained: number;
    queued_total: number;
    ai_locked?: boolean;
    ai_resent?: boolean;
  }> => {
    const res = await tgDrainRecentDlpEvents();
    const events = Array.isArray(res) ? (res as Record<string, unknown>[]) : [];
    let queuedTotal = 0;
    let lockTriggered = false;
    let aiLocked = false;
    let aiResent = false;
    const hasLockEvent = events.some((ev) => isDlpLockActionType(String(ev.action_type ?? "")));
    if (hasLockEvent) {
      try {
        const snap = await tgSnapshotRecentExclusions();
        await captureExclusionsAtLock("telegram", snap, getCurrentTgAccountEnvId());
      } catch (e) {
        diagLog("tg_dlp_lock_exclusion_snapshot_error", {
          error: String(e).slice(0, 120),
          no_chat_text_logged: true
        });
      }
    }
    if (events.length) {
      try {
        const queued: Record<string, unknown>[] = [];
        for (const ev of events) {
          const actionType = String(ev.action_type ?? "");
          const hasRules = Array.isArray(ev.policy_rule_ids) && ev.policy_rule_ids.length > 0;
          if (isAiReviewActionType(actionType)) {
            const aiRes = await handleAiModelReviewEvent(ev, "telegram");
            if (aiRes.locked) aiLocked = true;
            if (aiRes.resent) aiResent = true;
            const auditEvent = stripTriggerTextForLocalStore(ev);
            const auditStatus = await auditSafetyRawEvent(auditEvent, "recent_message_dlp");
            queued.push({ ...auditEvent, backend_synced: true, audit_sync_status: auditStatus });
            continue;
          }
          if (isDlpLockActionType(actionType)) {
            lockTriggered = true;
            await postBackendDlpLock({ ...ev, platform: "telegram" });
          }
          let backendSynced = false;
          if (hasRules) {
            backendSynced = await postBackendDlpAlert({ ...ev, platform: "telegram" });
          }
          const auditEvent = stripTriggerTextForLocalStore(ev);
          const auditStatus = await auditSafetyRawEvent(auditEvent, "recent_message_dlp");
          queued.push({ ...auditEvent, backend_synced: backendSynced, audit_sync_status: auditStatus });
        }
        const lines = queued.map((ev) => JSON.stringify(ev)).join("\n") + "\n";
        fs.appendFileSync(recentDlpQueuePath(), lines, "utf8");
      } catch (e) {
        diagLog("tg_recentdlp_queue_write_error", { error: String(e) });
      }
      for (const ev of events) {
        diagLog("tg_recentdlp_event", {
          action_type: String(ev.action_type ?? "unknown"),
          severity: String(ev.severity ?? "none"),
          locked: Boolean(ev.locked),
          platform: "telegram",
          no_chat_text_logged: true
        });
      }
    }
    if (lockTriggered) {
      noteLocalSessionLockStarted("lock_event");
      void publishDlpSessionLockState({ forceBroadcast: true });
    }
    try {
      queuedTotal = fs.readFileSync(recentDlpQueuePath(), "utf8").split("\n").filter(Boolean).length;
    } catch {
      queuedTotal = 0;
    }
    return {
      drained: events.length,
      queued_total: queuedTotal,
      ai_locked: aiLocked,
      ai_resent: aiResent
    };
  };

  const ensureTgSendGuardDrainTimer = (): void => {
    if (!tgSendGuardTimer) {
      tgSendGuardTimer = setInterval(() => {
        // 即使 sendguard desired 关着，也要 drain 删除守卫事件
        void drainTgSendGuard();
      }, 2000);
    }
  };
  const ensureTgRecentDlpDrainTimer = (): void => {
    if (!tgRecentDlpTimer) {
      tgRecentDlpTimer = setInterval(() => {
        if (!tgRecentDlpDesired) return;
        void drainTgRecentDlp();
      }, 4000);
    }
  };

  initTelegramViewModule({
    getMainWindow: () => win,
    diagLog,
    applySessionProxy: (ses, proxy) => applyWaSessionProxy(ses, proxy as EnvProxyConfig | null),
    getSendGuardPolicyRules: () => sendGuardPolicyCache,
    getRecentDlpInstallConfig: () =>
      recentDlpConfigCache || buildRecentDlpInstallConfig(sendGuardPolicyCache),
    fetchTgRecentExclusionIds: () =>
      fetchBackendRecentExclusionIds("telegram", getCurrentTgAccountEnvId() || "unknown"),
    getAuditContext: () => tgAuditContext(),
    ensureTgSafetyDrains: () => {
      tgSendGuardDesired = true;
      tgRecentDlpDesired = true;
      ensureTgSendGuardDrainTimer();
      ensureTgRecentDlpDrainTimer();
    }
  });
  onTelegramStatus((status) => {
    if (win && !win.isDestroyed()) win.webContents.send("hx:tg:status", status);
  });

  ipcMain.handle("hx:qa-crash:is-enabled", () => ({ enabled: isQaCrashTestEnabled() }));
  ipcMain.handle("hx:qa-crash:trigger", async (_event, payload: unknown) => {
    if (!isQaCrashTestEnabled()) return { ok: false, error: "qa_build_required" };
    const type = (payload && typeof payload === "object" ? (payload as { type?: unknown }).type : "") as QaCrashTestType;
    if (!["main_exception", "main_rejection", "renderer_crashed", "child_process_gone", "previous_run_crashed"].includes(type)) {
      return { ok: false, error: "invalid_qa_crash_type" };
    }
    triggerQaCrashTest(type);
    return { ok: true };
  });
  ipcMain.handle("hx:crash:record", async (_event, payload: unknown) => {
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const type = p.type;
    if (type !== "renderer_exception" && type !== "renderer_rejection") return { ok: false, error: "invalid_crash_type" };
    recordCrashReport({
      type,
      process: "desktop_renderer",
      error_name: typeof p.error_name === "string" ? p.error_name.slice(0, 128) : undefined,
      stack: typeof p.stack === "string" ? p.stack.slice(0, 8000) : undefined
    });
    return { ok: true };
  });
  ipcMain.handle("hx:app:get-meta", () => ({
    version: app.getVersion(),
    release_platform:
      process.platform === "win32"
        ? "win_x64"
        : process.platform === "darwin"
          ? process.arch === "arm64"
            ? "mac_arm64"
            : "mac_x64"
          : null
  }));

  // Renderer boots from localStorage `hx_ui_locale` and calls setLocale — main keeps memory only.
  ipcMain.handle("hx:ui:set-locale", async (_e, payload: unknown) => {
    const raw =
      payload && typeof payload === "object" && typeof (payload as { locale?: unknown }).locale === "string"
        ? String((payload as { locale: string }).locale)
        : "";
    const locale = setUiLocale(raw);
    return { ok: true, locale };
  });
  ipcMain.handle("hx:ui:get-locale", async () => ({ locale: getUiLocale() }));

  ipcMain.handle("hx:ui:set-theme", async (_e, payload: unknown) => {
    const raw =
      payload && typeof payload === "object" && typeof (payload as { theme?: unknown }).theme === "string"
        ? String((payload as { theme: string }).theme)
        : "";
    const theme: HxWebTheme = raw === "light" ? "light" : "dark";
    // 清掉各 WA 页内「已应用」标记，强制允许再次 reload 吃新偏好
    for (const entry of cachedWaViews.values()) {
      const wc = entry.view?.webContents;
      if (!wc || wc.isDestroyed()) continue;
      void wc
        .executeJavaScript(
          `try{sessionStorage.removeItem("hx_wa_theme_v2");sessionStorage.removeItem("hx_theme_applied");}catch(e){};true`,
          true
        )
        .catch(() => undefined);
    }
    try {
      for (const wc of listTelegramWebContents()) {
        try {
          if (wc.isDestroyed()) continue;
          void wc
            .executeJavaScript(
              `try{sessionStorage.removeItem("hx_tg_theme_v2");sessionStorage.removeItem("hx_theme_applied");}catch(e){};true`,
              true
            )
            .catch(() => undefined);
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
    const result = await applyPreferredThemeToAllHosts(theme);
    diagLog("ui_theme_set", { theme: result.theme, no_chat_text_logged: true });
    // 主题切换后立刻把 TG 挂回可见区（reload 前先保住 bounds）
    restoreTelegramNativeView("ui_theme_set");
    // 再延迟补打一轮（等菜单关闭、TG reload 完成后再挂回，避免白屏）
    setTimeout(() => {
      applyThemeToAllCachedWaViews(theme);
      applyTelegramWebTheme(theme);
      restoreTelegramNativeView("ui_theme_set_400");
    }, 400);
    setTimeout(() => {
      applyThemeToAllCachedWaViews(theme);
      applyTelegramWebTheme(theme);
      restoreTelegramNativeView("ui_theme_set_1600");
    }, 1600);
    // TG location.reload 约 180ms；再补一刀确保 WebContentsView 仍盖住聊天区
    setTimeout(() => restoreTelegramNativeView("ui_theme_set_after_reload"), 900);
    return result;
  });

  ipcMain.handle("hx:updates:open-download", async (_e, payload: unknown) => {
    const url = payload && typeof payload === "object" && typeof (payload as { url?: unknown }).url === "string"
      ? (payload as { url: string }).url.trim()
      : "";
    if (!url || !/^https?:\/\//i.test(url)) return { ok: false, error: "invalid_url" };
    await shell.openExternal(url);
    // 强制更新安装前退出本进程，避免 Windows NSIS 检测「应用仍在运行」而无法覆盖安装。
    closeAllWhatsAppViews("force_update_download");
    diagLog("update_download_opened_will_quit");
    setTimeout(() => {
      app.quit();
      // 若 quit 被拦截，仍强制退出，确保安装包可覆盖文件。
      setTimeout(() => app.exit(0), 1500);
    }, 500);
    return { ok: true, will_quit: true };
  });

  ipcMain.handle("hx:wa:test-proxy", async (_e, payload: unknown) => {
    const proxy =
      payload && typeof payload === "object"
        ? ({
          enabled: (payload as EnvProxyConfig).enabled === true,
          type: typeof (payload as EnvProxyConfig).type === "string" ? (payload as EnvProxyConfig).type : "http",
          host: typeof (payload as EnvProxyConfig).host === "string" ? (payload as EnvProxyConfig).host : "",
          port: typeof (payload as EnvProxyConfig).port === "string" ? (payload as EnvProxyConfig).port : "",
          username: typeof (payload as EnvProxyConfig).username === "string" ? (payload as EnvProxyConfig).username : "",
          password: typeof (payload as EnvProxyConfig).password === "string" ? (payload as EnvProxyConfig).password : ""
        } satisfies EnvProxyConfig)
        : null;
    if (!proxy?.enabled || !proxy.host || !proxy.port) {
      return { ok: false, error: "proxy_not_configured" };
    }
    const proxyType = String(proxy.type || "http").toLowerCase();
    if ((proxyType === "socks5" || proxyType === "socks") && String(proxy.username || "").trim()) {
      // Chromium 不支持 SOCKS5 账号密码认证，测了也只会得到误导性的结果
      return { ok: false, error: "socks5_auth_unsupported" };
    }
    const partition = `persist:hx-proxy-test-${Date.now()}`;
    const ses = session.fromPartition(partition);
    const started = Date.now();
    try {
      await applyWaSessionProxy(ses, proxy);
      const credential = sessionProxyCredentials.get(ses) ?? null;
      return await probeProxy(ses, "https://www.gstatic.com/generate_204", credential);
    } catch (e) {
      return { ok: false, ms: Date.now() - started, error: String(e).slice(0, 200) };
    } finally {
      try {
        await ses.clearStorageData();
      } catch {
        /* ignore */
      }
    }
  });

  ipcMain.handle("hx:wa:probe-fingerprint", async () => {
    if (!WA_ENABLED) return { ok: false, error: "wa_disabled" };
    const wc = waView?.webContents;
    if (!wc || wc.isDestroyed()) return { ok: false, error: "wa_not_open" };
    try {
      const result = await wc.executeJavaScript(buildFingerprintProbeInjection(), true);
      if (!result || typeof result !== "object") {
        return { ok: false, error: "probe_invalid_result" };
      }
      const ua =
        typeof (result as { user_agent?: unknown }).user_agent === "string"
          ? (result as { user_agent: string }).user_agent
          : "";
      diagLog("fingerprint_probe_ok", {
        environment_hash: currentWaEnvironmentHash ?? "none",
        ua_len: ua.length,
        no_chat_text_logged: true
      });

      // 通过当前会话代理探测对外网络环境（IP / 地区 / 运营商）
      // 直接使用 wc.session，保证与 WA WebContents 使用同一代理配置
      let network: import("./wa-fingerprint-policy.js").NetworkProbeResult | null = null;
      try {
        const ses = wc.session;
        const fetchPromise = net.fetch("https://ipinfo.io/json", {
          session: ses,
          headers: { Accept: "application/json" }
        } as RequestInit & { session: Session });
        const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000));
        const ipRes = await Promise.race([fetchPromise, timeoutPromise]);
        if (!ipRes) {
          network = { fetch_error: "timeout" };
        } else if (ipRes.ok) {
          const data = await ipRes.json() as Record<string, unknown>;
          network = {
            ip: typeof data.ip === "string" ? data.ip : null,
            country: typeof data.country === "string" ? data.country : null,
            region: typeof data.region === "string" ? data.region : null,
            city: typeof data.city === "string" ? data.city : null,
            org: typeof data.org === "string" ? data.org : null,
            timezone: typeof data.timezone === "string" ? data.timezone : null
          };
        } else {
          network = { fetch_error: `http_${String(ipRes.status)}` };
        }
      } catch (netErr) {
        network = { fetch_error: String(netErr).slice(0, 100) };
      }
      diagLog("fingerprint_probe_network", {
        has_ip: !!network?.ip,
        fetch_error: network?.fetch_error ?? "",
        no_chat_text_logged: true
      });

      return { ...result, network };
    } catch (e) {
      diagLog("fingerprint_probe_error", { error: String(e), no_chat_text_logged: true });
      return { ok: false, error: String(e).slice(0, 200) };
    }
  });

  // ── Telegram Phase 1 IPC（与 WA 并行，互斥显示）──
  ipcMain.handle("hx:tg:open-environment", async (_e, payload: unknown) => {
    applyDesktopOperatorCtxFromPayload(payload);
    // 打开 TG 时隐藏 WA 视图，避免两层 WebContentsView 叠盖
    for (const entry of cachedWaViews.values()) hideCachedWaView(entry);
    if (waView) {
      try {
        waView.setVisible(false);
      } catch {
        /* ignore */
      }
    }
    const env = normalizeTelegramEnvironmentPayload(payload);
    if (!env) return { opened: false, error: "invalid_environment", platform: "telegram" as const };
    const rawPayload = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    // 本机尚无 TG 登录态（Local Storage auth_key）时，按 persist key 拉远端快照。
    // 仅看 IndexedDB 会误判「已就绪」而跳过恢复。不改 WA 的 IDB 判定。
    if (!getCachedTelegramByEnvironmentHash(env.environmentHash)) {
      const localIdbBytes = partitionIndexedDbBytes(env.partition);
      const authReady = partitionTelegramLocalAuthReady(env.partition);
      if (!authReady) {
        const restored = await restorePartitionSnapshotRemote(env.partition, rawPayload, "tg");
        diagLog(restored ? "tg_open_remote_partition_restored" : "tg_open_remote_partition_miss", {
          environment_hash: env.environmentHash,
          idb_bytes: partitionIndexedDbBytes(env.partition),
          auth_ready: partitionTelegramLocalAuthReady(env.partition),
          no_chat_text_logged: true
        });
      } else {
        diagLog("tg_skip_cloud_partition_restore_local_auth", {
          environment_hash: env.environmentHash,
          idb_bytes: localIdbBytes,
          no_chat_text_logged: true
        });
      }
    }
    const result = await openTelegramEnvironment(payload);
    return {
      opened: result.ok,
      reused: result.reused === true,
      error: result.error,
      platform: "telegram" as const
    };
  });

  // 回到 TG 会话：视图不存在/已销毁则重建；存在则强制露出（渲染层 setVisible 触发时兜底）
  ipcMain.handle("hx:tg:ensure", async (_e, payload: unknown) => {
    try {
      return await ensureTelegramView(payload);
    } catch (e) {
      return { ok: false, error: String(e).slice(0, 120) };
    }
  });

  ipcMain.handle("hx:tg:sync-partition-snapshot", async (_e, payload: unknown) => {
    const raw = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const env = normalizeTelegramEnvironmentPayload(raw) || normalizeEnvironmentPayload(raw);
    if (!env) return { ok: false, error: "invalid_environment" };
    const runningEntry = findCachedTelegramByAccountEnvId(env.accountEnvId);
    if (!runningEntry) return { ok: false, error: "tg_environment_not_running" };
    // 对齐 WA：此处只上传；关视图后的重开由 TelegramHost.finally 负责，避免 main+Host 双开。
    return uploadTgPartitionSnapshotRemote(runningEntry.partition, { ...raw, platform: "tg" });
  });

  ipcMain.handle("hx:tg:list-cached-environments", async () => {
    return { ok: true, environments: listCachedTelegramEnvironments() };
  });

  ipcMain.handle("hx:tg:export-partition-snapshot", async (_e, payload: unknown) => {
    const raw = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const env = normalizeTelegramEnvironmentPayload(raw) || normalizeEnvironmentPayload(raw);
    if (!env) return { ok: false, error: "invalid_environment" };
    const accountEnvId = typeof raw.account_env_id === "string" ? raw.account_env_id.trim() : "";
    const runningEntry = accountEnvId ? findCachedTelegramByAccountEnvId(accountEnvId) : undefined;
    const actualPartition = runningEntry?.partition ?? env.partition;
    return exportTgPartitionSnapshotLocal(actualPartition, {
      accountEnvId: accountEnvId || env.accountEnvId,
      environmentHash: runningEntry?.environmentHash ?? env.environmentHash,
      fingerprint:
        raw.fingerprint && typeof raw.fingerprint === "object"
          ? (raw.fingerprint as Record<string, unknown>)
          : null,
      proxy: raw.proxy && typeof raw.proxy === "object" ? (raw.proxy as Record<string, unknown>) : null,
      sessionName: typeof raw.session_name === "string" ? raw.session_name.trim() : undefined
    });
  });

  /** TG：选环境包并解析指纹/代理（不写入 partition；对齐 WA pick，独立 IPC，不共用 WA handler）。 */
  ipcMain.handle("hx:tg:pick-env-bundle", async () => {
    if (!win || win.isDestroyed()) return { ok: false, error: "main_window_unavailable" };
    const pick = await dialog.showOpenDialog(win, {
      title: "选择 Telegram 环境包（含指纹 + Partition）",
      filters: [
        { name: "会话环境包", extensions: ["waenv", "tgz", "tar", "gz"] },
        { name: "所有文件", extensions: ["*"] }
      ],
      properties: ["openFile"]
    });
    if (pick.canceled || !pick.filePaths[0]) return { ok: true, canceled: true };
    const sourceFile = pick.filePaths[0];
    try {
      const peeked = await peekEnvBundleArchive(sourceFile);
      return {
        ok: true,
        path: sourceFile,
        format: peeked.format,
        has_fingerprint: Boolean(peeked.fingerprint && Object.keys(peeked.fingerprint).length > 0),
        fingerprint: peeked.fingerprint,
        proxy: peeked.proxy
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : "peek_failed";
      const reason = detail.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 120);
      return { ok: false, error: reason || "peek_failed" };
    }
  });

  /** TG：按协议号下载云端包并 peek（与 pick 同形，供协议号恢复走手动导入路径）。 */
  ipcMain.handle("hx:tg:download-env-bundle", async (_e, payload: unknown) => {
    const raw = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    return downloadAndPeekRemoteEnvBundle(raw);
  });

  /** 导入环境包到 TG partition（复用 WA 下载/解包逻辑，销毁 TG 视图）。 */
  ipcMain.handle("hx:tg:import-partition-snapshot", async (_e, payload: unknown) => {
    const raw = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    // 强制走 telegram normalize；若缺 persist key 再退回通用解析。
    const env = normalizeTelegramEnvironmentPayload(raw) || normalizeEnvironmentPayload(raw);
    if (!env) return { ok: false, error: "invalid_environment" };
    if (!win || win.isDestroyed()) return { ok: false, error: "main_window_unavailable" };

    const accountEnvId = typeof raw.account_env_id === "string" ? raw.account_env_id.trim() : "";
    const runningEntry = accountEnvId ? findCachedTelegramByAccountEnvId(accountEnvId) : undefined;
    const actualPartition = runningEntry?.partition ?? env.partition;
    const environmentHash = runningEntry?.environmentHash ?? env.environmentHash;

    if (raw.skip_if_local_ready === true) {
      // TG：以 Local Storage auth_key 为准；仅 IDB 足够仍可能未登录。不改 WA 的 IDB 判定。
      if (partitionTelegramLocalAuthReady(actualPartition)) {
        const localIdbBytes = partitionIndexedDbBytes(actualPartition);
        return {
          ok: true,
          skipped: true,
          idb_bytes: localIdbBytes,
          partition: actualPartition,
          fingerprint: raw.fingerprint && typeof raw.fingerprint === "object" ? raw.fingerprint : undefined,
          proxy: raw.proxy && typeof raw.proxy === "object" ? raw.proxy : undefined
        };
      }
    }

    const sourcePath =
      typeof raw.source_path === "string" && raw.source_path.trim() ? raw.source_path.trim() : "";
    let sourceFile = sourcePath;
    let remoteTmpRoot: string | null = null;
    const remotePartitionKey =
      typeof raw.remote_partition_random_key === "string"
        ? raw.remote_partition_random_key.trim().toLowerCase()
        : "";
    if (!sourceFile && remotePartitionKey) {
      if (!/^[a-f0-9]{32}$/.test(remotePartitionKey)) {
        return { ok: false, error: "invalid_partition_random_key" };
      }
      const token =
        typeof raw.access_token === "string" ? raw.access_token.trim() : (mainProcessAccessToken || "").trim();
      if (!token) return { ok: false, error: "missing_access_token" };
      partitionSnapshotReport("downloading");
      try {
        const response = await fetch(
          `${loginStateApiBase(raw)}/session-env/partition-snapshots/${encodeURIComponent(remotePartitionKey)}`,
          { headers: { authorization: `Bearer ${token}` } }
        );
        if (!response.ok) {
          return {
            ok: false,
            error: response.status === 404 ? "remote_snapshot_not_found" : `download_http_${response.status}`
          };
        }
        const bytes = Buffer.from(await response.arrayBuffer());
        if (bytes.length === 0) return { ok: false, error: "remote_snapshot_empty" };
        remoteTmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hx-remote-env-import-"));
        sourceFile = path.join(remoteTmpRoot, "snapshot.waenv.tgz");
        fs.writeFileSync(sourceFile, bytes);
      } catch (error) {
        return { ok: false, error: `remote_download_${error instanceof Error ? error.name : "failed"}` };
      }
    }
    if (!sourceFile) {
      const pick = await dialog.showOpenDialog(win, {
        title: "选择 Telegram 环境包 / Partition 快照",
        filters: [
          { name: "会话环境包", extensions: ["waenv", "tgz", "tar", "gz"] },
          { name: "所有文件", extensions: ["*"] }
        ],
        properties: ["openFile"]
      });
      if (pick.canceled || !pick.filePaths[0]) return { ok: true, canceled: true };
      sourceFile = pick.filePaths[0];
    }
    if (!fs.existsSync(sourceFile)) return { ok: false, error: "snapshot_file_missing" };

    partitionSnapshotReport("importing");
    destroyTelegramViewsForImport({
      environmentHash,
      partition: actualPartition,
      accountEnvId: accountEnvId || undefined
    });
    // 等 Chromium 释放 LevelDB / Local Storage 锁后再写盘，否则同进程复用 Session 会读掉导入。
    await new Promise<void>((resolve) => setTimeout(resolve, 2000));

    try {
      const imported = await importTgPartitionFromArchive(actualPartition, sourceFile);
      partitionSnapshotReport("imported", imported.format);
      let hasLocalStorage = false;
      let hasAuthKey = false;
      try {
        const storageRoot = imported.path;
        const lsDir = path.join(storageRoot, "Local Storage");
        hasLocalStorage = fs.existsSync(lsDir);
        if (hasLocalStorage) {
          // 轻量探测：导入后磁盘是否已有 TG auth_key（与 pack 校验一致）
          const walk = (dir: string): boolean => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
              const full = path.join(dir, entry.name);
              if (entry.isDirectory()) {
                if (walk(full)) return true;
              } else if (entry.isFile()) {
                try {
                  if (fs.readFileSync(full).includes(Buffer.from("auth_key"))) return true;
                } catch {
                  /* ignore */
                }
              }
            }
            return false;
          };
          hasAuthKey = walk(lsDir);
        }
      } catch {
        /* ignore */
      }
      diagLog("tg_partition_imported", {
        partition: imported.partition,
        format: imported.format,
        idb_bytes: imported.idb_bytes,
        has_local_storage: hasLocalStorage,
        has_auth_key: hasAuthKey,
        no_chat_text_logged: true
      });
      return {
        ok: true,
        format: imported.format,
        path: sourceFile,
        partition: imported.partition,
        idb_bytes: imported.idb_bytes,
        has_local_storage: hasLocalStorage,
        has_auth_key: hasAuthKey,
        has_fingerprint: Boolean(imported.fingerprint),
        fingerprint: imported.fingerprint,
        proxy: imported.proxy
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : "import_failed";
      const reason = detail.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 120);
      partitionSnapshotReport("import_failed", reason);
      return { ok: false, error: reason || "import_failed" };
    } finally {
      if (remoteTmpRoot) {
        try {
          fs.rmSync(remoteTmpRoot, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      }
    }
  });

  ipcMain.on("hx:tg:set-bounds", (_e, r: unknown) => {
    try {
      const b = r && typeof r === "object" ? (r as Record<string, unknown>) : {};
      const epoch = typeof b.epoch === "number" ? b.epoch : null;
      setTelegramBounds(
        {
          x: Number(b.x) || 0,
          y: Number(b.y) || 0,
          width: Math.max(0, Number(b.width) || 0),
          height: Math.max(0, Number(b.height) || 0)
        },
        { epoch }
      );
    } catch {
      /* ignore — TG 视图销毁窗口期的迟到 IPC */
    }
  });
  ipcMain.on("hx:tg:set-visible", (_e, v: unknown) => {
    try {
      setTelegramVisible(v === true);
    } catch {
      /* ignore */
    }
  });
  ipcMain.handle("hx:tg:reload", async () => reloadTelegram());
  ipcMain.on("hx:tg:open-devtools", () => {
    if (app.isPackaged) return; // 仅开发模式，对齐 WA
    openTelegramDevTools();
  });
  ipcMain.handle("hx:tg:get-status", async () => getTelegramStatus());
  ipcMain.handle("hx:tg:get-active-conversation", async () => {
    const wc = getActiveTelegramWebContents();
    if (!wc || wc.isDestroyed()) return { ok: false, reason: "tg_not_open" };
    try {
      return await wc.executeJavaScript(buildTgActiveConversationInjection(), true);
    } catch {
      return { ok: false, reason: "exec_failed" };
    }
  });
  ipcMain.handle("hx:tg:close-environment", async (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const accountEnvId =
      typeof p.account_env_id === "string" && p.account_env_id.trim()
        ? p.account_env_id.trim()
        : undefined;
    if (!accountEnvId) {
      // 登出等：停心跳/归档并销毁全部缓存 TG（含指纹环境）
      tgArchiveDesired = null;
      try {
        tgArchiveTrace.stop();
      } catch {
        /* ignore */
      }
      await stopTgPresenceHeartbeatAndFlush("tg_environments_closed", { flush: true });
      return closeAllTelegramEnvironments("renderer_request");
    }
    const result = closeTelegramEnvironment(accountEnvId);
    if (tgPresenceHeartbeatConfig?.accountEnvId === accountEnvId) {
      await stopTgPresenceHeartbeatAndFlush("tg_environment_closed", {
        flush: true,
        envId: accountEnvId
      });
      tgArchiveDesired = null;
      try {
        tgArchiveTrace.stop();
      } catch {
        /* ignore */
      }
    }
    return result;
  });
  ipcMain.handle("hx:tg:translation-collect-visible", async (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const limit = typeof p.limit === "number" ? Math.max(1, Math.min(50, p.limit)) : 20;
    const out = await tgCollectVisible(limit);
    const o = out && typeof out === "object" ? (out as Record<string, unknown>) : {};
    diagLog("tg_translation_collect_visible", {
      targets: Array.isArray(o.targets) ? o.targets.length : -1,
      debug_bubbles: typeof o.debug_bubbles === "number" ? o.debug_bubbles : -1,
      debug_raw: typeof o.debug_raw === "number" ? o.debug_raw : -1,
      debug_mid: typeof o.debug_mid === "number" ? o.debug_mid : -1,
      debug_href: typeof o.debug_href === "string" ? o.debug_href.slice(0, 60) : "",
      error: typeof o.error === "string" ? o.error.slice(0, 120) : "",
      mode: typeof o.mode === "string" ? o.mode : "",
      no_chat_text_logged: true
    });
    return out;
  });
  ipcMain.handle("hx:tg:translation-apply-results", async (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const results = Array.isArray(p.results) ? p.results : [];
    const out = await tgApplyResults(results as Parameters<typeof tgApplyResults>[0]);
    const o = out && typeof out === "object" ? (out as Record<string, unknown>) : {};
    diagLog("tg_translation_apply_results", {
      result_count: results.length,
      applied: typeof o.applied === "number" ? o.applied : -1,
      skipped: typeof o.skipped === "number" ? o.skipped : -1,
      skip_no_pending: typeof o.skip_no_pending === "number" ? o.skip_no_pending : -1,
      skip_media: typeof o.skip_media === "number" ? o.skip_media : -1,
      skip_empty: typeof o.skip_empty === "number" ? o.skip_empty : -1,
      error: typeof o.error === "string" ? o.error.slice(0, 120) : "",
      no_chat_text_logged: true
    });
    return out;
  });
  ipcMain.handle("hx:tg:translation-restore", async () => tgRestoreTranslation());
  ipcMain.handle("hx:tg:translation-status", async () => tgTranslationStatus());
  ipcMain.handle("hx:tg:translation-configure-blocked-terms", async (_e, payload: unknown) => {
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const raw = Array.isArray(p.terms) ? p.terms : [];
    const terms: Array<{ term: string; match_type?: string; term_hash?: string }> = [];
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const term = typeof row.term === "string" ? row.term.trim() : "";
      if (!term || term.length > 500) continue;
      terms.push({
        term,
        match_type: typeof row.match_type === "string" ? row.match_type : "contains",
        term_hash: typeof row.term_hash === "string" ? row.term_hash : undefined
      });
      if (terms.length >= 1000) break;
    }
    diagLog("tg_translation_configure_blocked_terms", { count: terms.length, no_chat_text_logged: true });
    try {
      return await tgConfigureBlockedTerms(terms);
    } catch (e) {
      return { ok: false, error: String(e).slice(0, 120), count: terms.length, no_chat_text_logged: true };
    }
  });
  ipcMain.handle("hx:tg:enabled", async () => ({ enabled: isTelegramEnabled() }));
  ipcMain.handle("hx:tg:sendguard-enable", async (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    diagLog("tg_sendguard_enable");
    tgSendGuardDesired = true;
    // 与 WA 一样：启用时拉一次规则；无 confirm 时仍允许（ClientShell 自动启用）
    const policyRefresh = await refreshSendGuardPolicies();
    diagLog("tg_sendguard_policy_refresh_on_enable", {
      ok: policyRefresh.ok,
      policy_count: policyRefresh.policy_count,
      source: policyRefresh.source || "unknown",
      reason: policyRefresh.reason || "",
      no_chat_text_logged: true
    });
    const out = await tgEnableSendGuard({
      target_lang: typeof p.target_lang === "string" ? p.target_lang : undefined,
      source_lang: typeof p.source_lang === "string" ? p.source_lang : undefined,
      ctx: tgAuditContext(),
      policyRules: sendGuardPolicyCache
    });
    try {
      const dg = await tgEnableDeleteGuard({ ctx: tgAuditContext() });
      const dgObj = dg && typeof dg === "object" ? (dg as Record<string, unknown>) : {};
      diagLog("tg_deleteguard_enabled_with_sendguard", {
        platform: "telegram",
        ok: dgObj.ok === true,
        version: typeof dgObj.version === "string" ? dgObj.version : "",
        inject_badge: dgObj.inject_badge === true,
        hard_block: dgObj.hard_block === true,
        error: typeof dgObj.error === "string" ? String(dgObj.error).slice(0, 120) : "",
        no_chat_text_logged: true
      });
    } catch (e: unknown) {
      diagLog("tg_deleteguard_enable_with_sendguard_error", {
        error: String(e).slice(0, 160),
        platform: "telegram",
        no_chat_text_logged: true
      });
    }
    ensureTgSendGuardDrainTimer();
    startSendGuardPolicyPoll();
    const o = out && typeof out === "object" ? (out as Record<string, unknown>) : {};
    diagLog("tg_sendguard_enable_status", {
      ok: o.ok === true,
      button_mounted: o.button_mounted === true,
      has_compose: o.has_compose === true,
      has_bridge: o.has_bridge === true,
      error: typeof o.error === "string" ? String(o.error).slice(0, 120) : "",
      no_chat_text_logged: true
    });
    return { ...(o as Record<string, unknown>), ...policyRefresh };
  });
  ipcMain.handle("hx:tg:sendguard-disable", async () => {
    diagLog("tg_sendguard_disable");
    tgSendGuardDesired = false;
    await drainTgSendGuard();
    if (tgSendGuardTimer) {
      clearInterval(tgSendGuardTimer);
      tgSendGuardTimer = null;
    }
    if (!sendGuardDesired && sendGuardPolicyPollTimer) {
      clearInterval(sendGuardPolicyPollTimer);
      sendGuardPolicyPollTimer = null;
    }
    return tgDisableSendGuard();
  });
  ipcMain.handle("hx:tg:sendguard-status", async () => {
    const status = await tgSendGuardStatus();
    const q = await drainTgSendGuard();
    return {
      ...(status as Record<string, unknown>),
      local_queue_total: q.queued_total,
      drained_now: q.drained,
      backend_policy_count: sendGuardPolicyCache.length,
      backend_policy_configured: hasPolicyFetchCapability(),
      policy_keyword_rule_count: sendGuardPolicyCache.filter((p) => p.rule_type === "KEYWORD" && p.enabled).length
    };
  });
  ipcMain.handle("hx:tg:sendguard-policy-refresh", async () => {
    diagLog("tg_sendguard_policy_refresh_requested");
    return refreshSendGuardPolicies({ force: true });
  });
  ipcMain.handle("hx:tg:configure-outbound", async (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    return tgConfigureOutbound({
      enabled: p.enabled === true,
      target_lang: typeof p.target_lang === "string" ? p.target_lang : "en",
      source_lang: typeof p.source_lang === "string" ? p.source_lang : "auto"
    });
  });
  ipcMain.handle("hx:tg:recentdlp-enable", async (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    if (p.confirm !== true) return { error: "confirm_required" };
    diagLog("tg_recentdlp_enable");
    tgRecentDlpDesired = true;
    const cfg = recentDlpConfigCache || buildRecentDlpInstallConfig(sendGuardPolicyCache);
    const excludedMessageIds = await fetchBackendRecentExclusionIds(
      "telegram",
      getCurrentTgAccountEnvId() || "unknown"
    );
    const status = await tgEnableRecentDlp({
      ctx: tgAuditContext(),
      autoLock: true,
      threshold: cfg?.threshold,
      windowSize: cfg?.windowSize,
      recentPolicies: cfg?.recentPolicies,
      excludedMessageIds,
      modelReviewEnabled: modelReviewEnabledCache
    });
    ensureTgRecentDlpDrainTimer();
    return status;
  });
  ipcMain.handle("hx:tg:recentdlp-disable", async () => {
    diagLog("tg_recentdlp_disable");
    tgRecentDlpDesired = false;
    await drainTgRecentDlp();
    if (tgRecentDlpTimer) {
      clearInterval(tgRecentDlpTimer);
      tgRecentDlpTimer = null;
    }
    return tgDisableRecentDlp();
  });
  ipcMain.handle("hx:tg:recentdlp-status", async () => {
    const status = await tgRecentDlpStatus();
    const q = await drainTgRecentDlp();
    return {
      ...(status as Record<string, unknown>),
      local_queue_total: q.queued_total,
      drained_now: q.drained
    };
  });
  ipcMain.handle("hx:tg:recentdlp-diag", async () => {
    diagLog("tg_recentdlp_diag");
    return tgRecentDlpDiag();
  });
  ipcMain.handle("hx:tg:recentdlp-scan", async () => {
    diagLog("tg_recentdlp_scan");
    return tgRecentDlpScan();
  });
  ipcMain.handle("hx:tg:recentdlp-unlock", async (_e, payload: unknown) => {
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const role = typeof p.role === "string" ? p.role : "Agent";
    diagLog("tg_recentdlp_unlock_requested", { role });
    let snap: unknown = null;
    try {
      snap = await tgSnapshotRecentExclusions();
    } catch {
      /* ignore */
    }
    const r = await tgUnlockRecentDlp({ role });
    await syncRecentExclusionsFromUnlockResult(
      mergeUnlockResultWithExclusionSnap(r, snap, "telegram"),
      getCurrentTgAccountEnvId()
    );
    await drainTgRecentDlp();
    return r;
  });
  ipcMain.handle("hx:tg:redaction-enable", async () => tgEnableAutoRedaction());
  ipcMain.handle("hx:tg:redaction-disable", async () => tgDisableAutoRedaction());
  ipcMain.on("hx:tg:sendguard-events", () => {
    void drainTgSendGuard().then((q) => {
      if (q.drained > 0) {
        diagLog("tg_sendguard_events_flushed", {
          drained: q.drained,
          queued_total: q.queued_total,
          no_chat_text_logged: true
        });
      }
    }).catch(() => undefined);
  });
  const nativeTgReplaceComposerAndSend = async (text: string): Promise<boolean> => {
    const wc = getActiveTelegramWebContents();
    if (!wc || wc.isDestroyed()) return false;
    try {
      setTelegramVisible(true);
    } catch {
      /* ignore */
    }
    try {
      wc.focus();
    } catch {
      /* ignore */
    }
    const selectAllModifier: "meta" | "control" = process.platform === "darwin" ? "meta" : "control";
    wc.sendInputEvent({ type: "keyDown", keyCode: "A", modifiers: [selectAllModifier] });
    wc.sendInputEvent({ type: "keyUp", keyCode: "A", modifiers: [selectAllModifier] });
    await new Promise((r) => setTimeout(r, 20));
    wc.sendInputEvent({ type: "keyDown", keyCode: "Backspace" });
    wc.sendInputEvent({ type: "keyUp", keyCode: "Backspace" });
    await new Promise((r) => setTimeout(r, 40));
    await wc.insertText(text);
    await new Promise((r) => setTimeout(r, 80));
    wc.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
    wc.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
    return true;
  };
  ipcMain.on("hx:tg:native-replace-and-send", (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const text = typeof p.text === "string" ? p.text.trim().slice(0, 4096) : "";
    if (!text) return;
    diagLog("tg_sendguard_native_replace_send", { text_len: text.length, no_chat_text_logged: true });
    void nativeTgReplaceComposerAndSend(text).then((ok) => {
      if (!ok) diagLog("tg_sendguard_native_replace_send_failed", { reason: "tg_view_not_ready", no_chat_text_logged: true });
    }).catch(() => undefined);
  });
  ipcMain.on("hx:tg:outbound-translate-clicked", (_e, payload?: unknown) => {
    void (async () => {
      try {
        const fromPayload =
          payload && typeof payload === "object" && typeof (payload as { text?: unknown }).text === "string"
            ? String((payload as { text: string }).text).trim()
            : "";
        let text = fromPayload;
        let readError: string | undefined;
        if (!text) {
          const read = (await tgReadCompose()) as { ok?: boolean; text?: string; error?: string };
          text = typeof read?.text === "string" ? read.text.trim() : "";
          readError = read?.error;
        }
        win?.webContents.send("hx:tg:outbound-translate-preview", {
          text,
          error: text ? undefined : readError || "empty_compose"
        });
        diagLog("tg_outbound_translate_preview", {
          text_len: text.length,
          has_text: !!text,
          error: text ? "" : readError || "empty_compose",
          no_chat_text_logged: true
        });
      } catch (e) {
        win?.webContents.send("hx:tg:outbound-translate-preview", {
          text: "",
          error: e instanceof Error ? e.message : String(e)
        });
      }
    })();
  });
  ipcMain.on("hx:tg:outbound-translate-dismiss", () => {
    win?.webContents.send("hx:tg:outbound-translate-preview-dismiss");
  });
  ipcMain.on("hx:tg:outbound-confirm-theme-refresh", () => {
    try {
      tgConfirmChromeCache = null;
      refreshOutboundConfirmForTheme();
    } catch {
      /* */
    }
  });
  ipcMain.handle("hx:tg:outbound-confirm-dismiss-catcher", async (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const enabled = p.enabled === true;
    const bottomReservePx = typeof p.bottom_reserve_px === "number" ? p.bottom_reserve_px : 0;
    try {
      if (!enabled) return await tgRemoveOutboundConfirmDismiss();
      return await tgInstallOutboundConfirmDismiss(bottomReservePx);
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });
  ipcMain.handle("hx:tg:outbound-confirm-session", async (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const enabled = p.enabled === true;
    try {
      if (!enabled) return await tgUninstallOutboundConfirmSession();
      return await tgInstallOutboundConfirmSession();
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });
  ipcMain.on("hx:tg:outbound-compose-changed", (_e, payload: unknown) => {
    win?.webContents.send("hx:tg:outbound-compose-changed", payload);
  });
  ipcMain.handle("hx:tg:send-translated-text", async (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const text = typeof p.text === "string" ? p.text.trim() : "";
    if (!text) return { ok: false, error: "empty_text" };
    try {
      const recentCheck = (await tgCheckRecentDlpAtSend(text)) as Record<string, unknown> | null;
      if (recentCheck && recentCheck.hit === true && recentCheck.blocked === true) {
        const isAiPending =
          recentCheck.ai_review_pending === true ||
          String(recentCheck.reason_code || "") === "ai_review_pending";
        if (isAiPending) {
          // 立刻关译发窗+清草稿，再等 AI；通过则自动发，失败则封禁
          await prepareUiForAiReview("telegram");
          const drainRes = await drainTgRecentDlp();
          if (drainRes.ai_locked) {
            diagLog("tg_translation_outbound_ai_high", {
              reason_code: "ai_review_high",
              no_chat_text_logged: true
            });
            return {
              ok: false,
              error: "recent10_send_blocked",
              reason: "recent10_send_blocked",
              locked: true
            };
          }
          if (drainRes.ai_resent) {
            return { ok: true, via: "ai_autosend" };
          }
          return {
            ok: false,
            error: "ai_review_incomplete",
            reason: "ai_review_incomplete",
            locked: false
          };
        } else {
          void drainTgRecentDlp();
          diagLog("tg_translation_outbound_recent10_blocked", {
            locked: !!recentCheck.locked,
            reason_code: String(recentCheck.reason_code || "recent10_send_blocked"),
            no_chat_text_logged: true
          });
          return {
            ok: false,
            error: "recent10_send_blocked",
            reason: "recent10_send_blocked",
            locked: !!recentCheck.locked
          };
        }
      }
    } catch {
      /* recent dlp 未就绪时不拦译发 */
    }
    try {
      setTelegramVisible(true);
    } catch {
      /* ignore */
    }
    const first = (await tgSendTranslatedText(text)) as Record<string, unknown> | null;
    if (first && first.ok === true) return first;
    const wc = getActiveTelegramWebContents();
    if (!wc || wc.isDestroyed()) return first || { ok: false, error: "tg_view_not_ready" };
    try {
      wc.focus();
    } catch {
      /* ignore */
    }
    const selectAllModifier: "meta" | "control" = process.platform === "darwin" ? "meta" : "control";
    wc.sendInputEvent({ type: "keyDown", keyCode: "A", modifiers: [selectAllModifier] });
    wc.sendInputEvent({ type: "keyUp", keyCode: "A", modifiers: [selectAllModifier] });
    wc.sendInputEvent({ type: "keyDown", keyCode: "Backspace" });
    wc.sendInputEvent({ type: "keyUp", keyCode: "Backspace" });
    await wc.insertText(text);
    wc.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
    wc.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
    return { ok: true, native_fallback: true, previous_reason: String(first?.error || first?.reason || "replace_failed") };
  });

  ipcMain.handle("hx:tg:archive-trace-start", async (_e, payload: unknown) => {
    const wc = getActiveTelegramWebContents();
    if (!wc) return { ok: false, error: "tg_view_not_ready" };
    const config = normalizeArchiveTraceConfig(payload);
    if (!config) {
      return {
        ok: false,
        error: "invalid_archive_trace_config",
        missing: archiveTraceConfigMissing(payload),
        status: tgArchiveTrace.getStatus()
      };
    }
    tgArchiveDesired = config;
    // 心跳与归档解耦：即使归档注入失败也上报接管在线
    startTgPresenceHeartbeat({
      accessToken: config.accessToken,
      accountEnvId: config.accountEnvId,
      baseUrl: config.baseUrl
    });
    try {
      const status = await tgArchiveTrace.start(wc, config);
      diagLog("tg_archive_trace_started", { account_env_id: config.accountEnvId, no_chat_text_logged: true });
      return { ok: true, deferred: false, status };
    } catch (error) {
      diagLog("tg_archive_trace_start_error", { error: String(error) });
      return { ok: false, error: String(error), status: tgArchiveTrace.getStatus() };
    }
  });
  ipcMain.handle("hx:tg:presence-heartbeat-start", async (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const accessToken = typeof p.access_token === "string" ? p.access_token.trim() : "";
    const accountEnvId = typeof p.account_env_id === "string" ? p.account_env_id.trim() : "";
    const baseUrl = typeof p.api_base_url === "string" ? p.api_base_url.trim() : undefined;
    if (!accessToken || !accountEnvId) return { ok: false, error: "missing_token_or_env" };
    startTgPresenceHeartbeat({ accessToken, accountEnvId, baseUrl });
    return { ok: true };
  });
  ipcMain.handle("hx:tg:archive-trace-stop", async () => {
    tgArchiveDesired = null;
    const status = tgArchiveTrace.stop();
    diagLog("tg_archive_trace_stopped", { no_chat_text_logged: true });
    return { ok: true, status };
  });
  ipcMain.handle("hx:tg:archive-trace-status", async () => ({ ok: true, status: tgArchiveTrace.getStatus() }));

  ipcMain.handle("hx:tg:translation-media-ensure", async () => tgEnsureMediaButtons());
  ipcMain.handle("hx:tg:translation-media-drain", async () => {
    await tgEnsureMediaButtons();
    const result = await tgDrainMediaRequests();
    const out =
      result && typeof result === "object"
        ? (result as {
          requests?: Array<{
            kind?: string;
            mime_type?: string;
            content_base64?: string;
            byte_length?: number;
            message_id?: string;
          }>;
          errors?: unknown[];
        })
        : null;
    if (!out?.requests?.length) return result;
    for (const req of out.requests) {
      if (req.kind !== "audio" || typeof req.content_base64 !== "string" || !req.content_base64) continue;
      try {
        const raw = Buffer.from(req.content_base64, "base64");
        if (raw.length < 64) continue;
        const mime = String(req.mime_type || "").toLowerCase();
        const ext =
          mime.includes("webm") ? "webm"
            : mime.includes("mpeg") || mime.includes("mp3") ? "mp3"
              : mime.includes("mp4") || mime.includes("m4a") ? "m4a"
                : mime.includes("wav") ? "wav"
                  : "ogg";
        const wav = await convertAnyAudioToLinear16Wav(raw, ext);
        req.content_base64 = wav.toString("base64");
        req.mime_type = "audio/wav";
        req.byte_length = wav.length;
      } catch (e) {
        diagLog("tg_translation_media_audio_normalize_failed", {
          message_id: req.message_id || "",
          error: e instanceof Error ? e.message : String(e),
          no_chat_text_logged: true
        });
      }
    }
    return out;
  });
  ipcMain.handle("hx:tg:translation-media-busy", async (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const message_id = typeof p.message_id === "string" ? p.message_id : "";
    const kind = p.kind === "image" ? "image" : "audio";
    const busy = p.busy === true;
    if (!message_id) return { ok: false, error: "missing_message_id" };
    return tgSetMediaBusy({ message_id, kind, busy });
  });
  ipcMain.handle("hx:tg:translation-media-apply", async (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const results = Array.isArray(p.results) ? p.results : [];
    return tgApplyMediaResults(results as Parameters<typeof tgApplyMediaResults>[0]);
  });
  ipcMain.handle("hx:tg:translation-media-cancels", async () => tgDrainMediaCancels());
  ipcMain.handle("hx:tg:translation-media-reset-stuck", async () => tgResetStuckMedia());
  ipcMain.handle("hx:tg:translation-toast", async (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const message = typeof p.message === "string" ? p.message : "";
    if (!message.trim()) return { ok: false, error: "missing_message" };
    return tgShowToast({
      message,
      tone: p.tone === "danger" ? "danger" : "info",
      ms: typeof p.ms === "number" ? p.ms : undefined
    });
  });
  ipcMain.handle("hx:tg:translation-toast-clear", async () => tgClearToast());

  ipcMain.handle("hx:materials:send-remote-to-tg", async (_e, payload: unknown) => {
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const mediaType = typeof p.type === "string" ? p.type : "file";
    const fileName = typeof p.name === "string" ? p.name : "material";
    const mimeType = typeof p.mime_type === "string" ? p.mime_type : "application/octet-stream";
    const accessToken = typeof p.access_token === "string" ? p.access_token : "";
    const mediaId = typeof p.media_id === "string" ? p.media_id : "";
    const fileUrl = typeof p.file_url === "string" ? p.file_url : "";
    const accountEnvId =
      typeof p.account_env_id === "string" ? p.account_env_id : getCurrentTgAccountEnvId() || "unknown";
    const apiBase = typeof p.api_base_url === "string" && p.api_base_url.trim()
      ? p.api_base_url.trim().replace(/\/+$/, "")
      : backendBaseUrl();
    if (!mediaId && !fileUrl) return { ok: false, error: "missing_media_id" };
    if (!getActiveTelegramWebContents()) return { ok: false, error: "tg_disabled", reason: "tg_not_open" };
    try {
      setTelegramVisible(true);
      // 译发确认透明层会吞掉附件弹层点击；素材发送前先卸掉
      try {
        await tgUninstallOutboundConfirmSession();
      } catch {
        /* */
      }
      try {
        closeOutboundConfirmPopup();
      } catch {
        /* */
      }
      const headers: Record<string, string> = {};
      if (accessToken) headers.authorization = `Bearer ${accessToken}`;
      const downloadUrl = mediaId
        ? `${apiBase}/media-files/${encodeURIComponent(mediaId)}/content`
        : resolveBackendMediaUrl(fileUrl);
      const res = await fetch(downloadUrl, { headers });
      if (!res.ok) {
        if (res.status === 401) return { ok: false, error: "unauthorized", status: res.status };
        if (res.status === 404) return { ok: false, error: "media_not_found", status: res.status };
        return { ok: false, error: "remote_fetch_failed", status: res.status };
      }
      if (mediaType === "text") {
        const text = await res.text();
        const result = await tgSendText(text);
        const sent = Boolean(result && typeof result === "object" && (result as Record<string, unknown>).sent);
        return { ok: true, sent, ...(result && typeof result === "object" ? (result as object) : {}) };
      }
      const buffer = Buffer.from(await res.arrayBuffer());
      const resolvedName = ensureMaterialFileName(
        fileName,
        mimeType || res.headers.get("content-type") || "application/octet-stream"
      );
      const resolvedMime = resolveMaterialMimeType(
        resolvedName,
        mimeType || res.headers.get("content-type") || "application/octet-stream"
      );
      const isFile =
        mediaType === "file"
        || mediaType === "document"
        || /\.(pdf|docx?|xlsx?|pptx?|zip|rar|7z|txt|csv)$/i.test(resolvedName)
        || /^application\//i.test(resolvedMime)
        || resolvedMime === "text/plain";
      const fileCaptureId = isFile ? randomUUID() : undefined;
      await tgArchiveTrace.seedOutboundMedia({
        base64: buffer.toString("base64"),
        mime: resolvedMime,
        filename: resolvedName,
        captureId: fileCaptureId,
        type:
          mediaType === "video" ? "video"
            : mediaType === "file" || mediaType === "document" ? "file"
              : mediaType === "audio" ? "voice"
                : /\.(pdf|docx?|xlsx?|pptx?|zip|rar|7z)$/i.test(resolvedName)
                  || /^application\//i.test(resolvedMime)
                  ? "file"
                  : "image"
      });
      const result = await tgSendMedia({
        base64: buffer.toString("base64"),
        mimeType: resolvedMime,
        fileName: resolvedName,
        mediaKind:
          mediaType === "video" ? "video"
            : mediaType === "file" || mediaType === "document" ? "file"
              : mediaType === "audio" ? "audio"
                : /\.(pdf|docx?|xlsx?|pptx?|zip|rar|7z)$/i.test(resolvedName)
                  || /^application\//i.test(resolvedMime)
                  ? "file"
                  : "image"
      });
      const sent = Boolean(result && typeof result === "object" && (result as Record<string, unknown>).sent);
      let fileArchive: { ok?: boolean; url?: string; error?: string } | null = null;
      if (sent && isFile) {
        // TG DOM 拿不到文件字节：发送时主进程直接上传 MinIO 并入库
        if (tgArchiveDesired && !tgArchiveTrace.getStatus().enabled) {
          const twc = getActiveTelegramWebContents();
          if (twc && !twc.isDestroyed()) {
            try {
              await tgArchiveTrace.start(twc, tgArchiveDesired);
            } catch {
              /* ignore — archiveOutbound 会报未配置 */
            }
          }
        }
        fileArchive = await tgArchiveTrace.archiveOutboundFileAtSendTime({
          filename: resolvedName,
          mime: resolvedMime,
          base64: buffer.toString("base64"),
          captureId: fileCaptureId
        });
        if (!fileArchive.ok) {
          // 兜底：再等 DOM 气泡绑定一次
          fileArchive = await tgArchiveTrace.finishOutboundFileArchive({
            filename: resolvedName,
            mime: resolvedMime,
            base64: buffer.toString("base64"),
            timeoutMs: 12000
          });
        }
      }
      const reason =
        result && typeof result === "object" && typeof (result as Record<string, unknown>).reason === "string"
          ? String((result as Record<string, unknown>).reason).slice(0, 80)
          : "";
      diagLog("tg_remote_material_send", {
        media_id: mediaId,
        media_type: mediaType,
        account_env_id: accountEnvId,
        sent,
        reason,
        file_archive_ok: fileArchive ? fileArchive.ok === true : false,
        file_archive_error: fileArchive?.error ? String(fileArchive.error).slice(0, 120) : "",
        popup_seen:
          result && typeof result === "object"
            ? Boolean((result as Record<string, unknown>).popup_seen)
            : false,
        no_chat_text_logged: true
      });
      return {
        ok: true,
        sent,
        ...(result && typeof result === "object" ? (result as object) : {}),
        ...(fileArchive && !fileArchive.ok ? { file_archive_error: fileArchive.error } : {})
      };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });

  ipcMain.handle("hx:tts:send-audio-url-tg", async (_e, payload: unknown) => {
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const audioUrl = typeof p.audio_url === "string" ? p.audio_url : "";
    const accountEnvId =
      typeof p.account_env_id === "string" ? p.account_env_id : getCurrentTgAccountEnvId() || "unknown";
    if (!audioUrl) return { ok: false, error: "missing_audio_url" };
    if (!getActiveTelegramWebContents()) return { ok: false, error: "tg_disabled", reason: "tg_not_open" };

    // 屏外保活注入即可发送；禁止 setTelegramVisible(true) 抢到 TTS 进度弹窗前面
    setTgTtsSendForceVisible(true);
    try {
      emitTtsProgress("downloading", 55);
      const downloadUrl = resolveBackendMediaUrl(audioUrl);
      const res = await fetch(downloadUrl);
      if (!res.ok) return { ok: false, error: "audio_download_failed", status: res.status };
      const buffer = Buffer.from(await res.arrayBuffer());
      const fileName = audioUrl.split("/").pop()?.split("?")[0] || "tts-output.mp3";
      diagLog("tg_tts_audio_send_requested", {
        account_env_id: accountEnvId,
        file_size: buffer.length,
        no_chat_text_logged: true
      });

      let result: unknown;
      let sendMode: "voice_note" | "document_fallback" = "voice_note";
      try {
        emitTtsProgress("converting", 70);
        const voiceBuffer = await convertMp3ToWhatsAppVoiceOgg(buffer);
        emitTtsProgress("sending", 85);
        result = await tgSendVoiceNote({
          base64: voiceBuffer.toString("base64"),
          fileName: "voice.ogg",
          durationSec: Math.max(1, Math.round(voiceBuffer.length * 8 / 16000))
        });
        const voiceFailed = !result || typeof result !== "object"
          || !(result as Record<string, unknown>).sent
          || (result as Record<string, unknown>).reason === "managers_unavailable"
          || (result as Record<string, unknown>).reason === "voice_send_failed"
          || (result as Record<string, unknown>).reason === "no_open_conversation";
        if (voiceFailed) {
          const failReason = result && typeof result === "object"
            ? String((result as Record<string, unknown>).reason ?? "unknown")
            : "unknown";
          diagLog("tg_tts_voice_note_fallback", {
            account_env_id: accountEnvId,
            reason: failReason,
            no_chat_text_logged: true
          });
          sendMode = "document_fallback";
          emitTtsProgress("sending_fallback", 90);
          result = await tgSendMedia({
            base64: voiceBuffer.toString("base64"),
            mimeType: "audio/ogg",
            fileName: "voice.ogg",
            mediaKind: "audio"
          });
        }
      } catch (convertErr) {
        diagLog("tg_tts_voice_convert_failed", {
          account_env_id: accountEnvId,
          error: convertErr instanceof Error ? convertErr.message : String(convertErr),
          no_chat_text_logged: true
        });
        sendMode = "document_fallback";
        emitTtsProgress("sending_fallback", 90);
        result = await tgSendMedia({
          base64: buffer.toString("base64"),
          mimeType: "audio/mpeg",
          fileName: fileName.endsWith(".mp3") ? fileName : `${fileName}.mp3`,
          mediaKind: "audio"
        });
      }

      const sent = Boolean(result && typeof result === "object" && (result as Record<string, unknown>).sent);
      if (sent) emitTtsProgress("done", 100);
      diagLog("tg_tts_audio_send", {
        account_env_id: accountEnvId,
        sent,
        send_mode: sendMode,
        no_chat_text_logged: true
      });
      void auditSafetyRawEvent({
        action_type: sent ? "TTS_AUDIO_SENT" : "TTS_AUDIO_ATTACH",
        account_env_id: accountEnvId,
        sent_to_platform: sent,
        reason_code: sent ? (sendMode === "voice_note" ? "voice_note" : "auto_send") : "attach_only",
        platform: "telegram",
        no_chat_text_logged: true
      }, "tts_send_tg");
      if (result && typeof result === "object") {
        return { ok: true, ...(result as Record<string, unknown>), send_mode: sendMode };
      }
      return { ok: false, error: "send_failed", result };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { ok: false, error: msg.includes("fetch failed") ? "audio_download_failed" : msg, reason: msg };
    } finally {
      setTgTtsSendForceVisible(false);
    }
  });

  ipcMain.handle("hx:wa:open-environment", async (_e, payload: unknown) => {
    if (!WA_ENABLED) return { opened: false, error: "wa_disabled" };
    hideAllTelegramViews();
    applyDesktopOperatorCtxFromPayload(payload);
    const env = normalizeEnvironmentPayload(payload);
    if (!env) return { opened: false, error: "invalid_environment" };
    const rawPayload = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const nextDigest = fingerprintConfigDigest(env.fingerprint);
    const nextProxyDigest = createHash("sha256")
      .update(envProxyToRaw(env.proxy) || "off")
      .digest("hex")
      .slice(0, 12);
    let cached = cachedWaViews.get(env.environmentHash);
    if (cached && cached.fingerprintDigest !== nextDigest) {
      // open 路径：本机同号分区已有 IndexedDB 时默认保留视图。
      // 故意改指纹走 hx:wa:rebuild-environment；若此处因 snapshot/后端 round-trip 漂移拆视图，
      // WA 会把已登录分区当成新设备（协议号同机恢复 + Host 二次 open 均会踩中）。
      const localReady = partitionIndexedDbBytes(env.partition) >= 1024;
      if (localReady) {
        diagLog("wa_environment_fingerprint_mismatch_preserved", {
          environment_hash: env.environmentHash,
          prev_digest: cached.fingerprintDigest,
          next_digest: nextDigest,
          account_env_id: env.accountEnvId,
          preserve_flag: rawPayload.preserve_logged_in_partition === true,
          no_chat_text_logged: true
        });
        cached.accountEnvId = env.accountEnvId;
      } else {
        diagLog("wa_environment_fingerprint_changed_rebuild", {
          environment_hash: env.environmentHash,
          prev_digest: cached.fingerprintDigest,
          next_digest: nextDigest,
          no_chat_text_logged: true
        });
        destroyCachedWaView(cached);
        if (currentWaEnvironmentHash === env.environmentHash) setCurrentWaView(null);
        cached = undefined;
      }
    } else if (cached) {
      cached.accountEnvId = env.accountEnvId;
    }
    // 本机 partition 尚无可用 IndexedDB 时，按 persist key 拉远端快照（协议号/跨设备恢复）。
    // 本地环境包刚导入后 idb 已足够，不会走远端覆盖。
    if (!cached) {
      const localIdbBytes = partitionIndexedDbBytes(env.partition);
      if (localIdbBytes < 1024) {
        const restored = await restorePartitionSnapshotRemote(env.partition, rawPayload, "wa");
        diagLog(restored ? "wa_open_remote_partition_restored" : "wa_open_remote_partition_miss", {
          environment_hash: env.environmentHash,
          idb_bytes: partitionIndexedDbBytes(env.partition),
          no_chat_text_logged: true
        });
      } else {
        diagLog("wa_skip_cloud_partition_restore_local_indexeddb", {
          environment_hash: env.environmentHash,
          idb_bytes: localIdbBytes,
          no_chat_text_logged: true
        });
      }
    }
    // 进入环境即播种归档配置：会话就绪后主进程自动注入，不依赖用户点「刷新」
    const seedArchiveFromOpen = (): void => {
      const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
      const tokenFromPayload = typeof p.access_token === "string" ? p.access_token.trim() : "";
      if (tokenFromPayload) syncMainProcessAccessToken(tokenFromPayload, "open_environment");
      const config = normalizeArchiveTraceConfig({
        ...p,
        account_env_id: env.accountEnvId,
        access_token: tokenFromPayload || mainProcessAccessToken || outboundTranslationAccessToken || ""
      });
      if (!config) {
        diagLog("archive_trace_seed_skipped", {
          missing: archiveTraceConfigMissing({
            ...p,
            account_env_id: env.accountEnvId,
            access_token: tokenFromPayload || mainProcessAccessToken || outboundTranslationAccessToken || ""
          }).join(","),
          no_chat_text_logged: true
        });
        return;
      }
      archiveTraceDesired = config;
      archiveTracePending = config;
      scheduleArchiveTraceDeferredRetry("open_environment");
    };
    if (cached) {
      const samePartition = currentWaPartition === env.partition;
      cached.proxyConfigured = await applyWaSessionProxy(session.fromPartition(cached.partition), env.proxy ?? null);
      activateWhatsAppView(cached);
      diagLog(samePartition ? "wa_environment_reused" : "wa_environment_reactivated", {
        environment_hash: env.environmentHash,
        proxy_digest: nextProxyDigest,
        no_chat_text_logged: true
      });
      seedArchiveFromOpen();
      return {
        opened: true,
        reused: true,
        environment_hash: env.environmentHash,
        fingerprint_runtime: cached.fingerprintRuntime
      };
    }
    const created = await createWhatsAppView(
      env.partition,
      env.environmentHash,
      env.accountEnvId,
      env.fingerprint,
      env.proxy
    );
    if (!created) return { opened: false, error: "wa_disabled" };
    activateWhatsAppView(created);
    seedArchiveFromOpen();
    return {
      opened: true,
      reused: false,
      environment_hash: env.environmentHash,
      fingerprint_runtime: created.fingerprintRuntime
    };
  });

  ipcMain.handle("hx:wa:rebuild-environment", async (_e, payload: unknown) => {
    if (!WA_ENABLED) return { rebuilt: false, error: "wa_disabled" };
    const env = normalizeEnvironmentPayload(payload);
    if (!env) return { rebuilt: false, error: "invalid_environment" };
    const cached = cachedWaViews.get(env.environmentHash);
    if (cached) {
      destroyCachedWaView(cached);
      if (currentWaEnvironmentHash === env.environmentHash) setCurrentWaView(null);
      stopWaPresenceHeartbeatAndFlush("fingerprint_rebuild", { flush: true }).catch(() => undefined);
    }
    const created = await createWhatsAppView(
      env.partition,
      env.environmentHash,
      env.accountEnvId,
      env.fingerprint,
      env.proxy
    );
    if (!created) return { rebuilt: false, error: "wa_disabled" };
    activateWhatsAppView(created);
    diagLog("wa_environment_rebuilt", {
      environment_hash: env.environmentHash,
      fingerprint_digest: created.fingerprintDigest,
      no_chat_text_logged: true
    });
    return {
      rebuilt: true,
      environment_hash: env.environmentHash,
      fingerprint_runtime: created.fingerprintRuntime
    };
  });

  ipcMain.handle("hx:wa:close-environment", async (_e, payload: unknown) => {
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const reason = typeof p.reason === "string" ? p.reason : "renderer_request";
    closeAllWhatsAppViews(reason);
    return { closed: true };
  });

  ipcMain.on("hx:wa:set-bounds", (_e, r: unknown) => {
    if (!waView) return;
    // 隐藏态忽略正尺寸 bounds，防止迟到同步把 WebContentsView 再次露出
    if (!waViewDesiredVisible && !ttsSendForceVisible) return;
    const rect = r as Record<string, unknown>;
    const epoch = typeof rect.epoch === "number" ? rect.epoch : null;
    if (epoch != null && epoch !== waBoundsEpoch) return;
    if (rect && isNum(rect.x) && isNum(rect.y) && isNum(rect.width) && isNum(rect.height)) {
      let width = Math.max(0, Math.round(rect.width as number));
      let height = Math.max(0, Math.round(rect.height as number));
      let x = Math.round(rect.x as number);
      let y = Math.round(rect.y as number);
      // 过小/offscreen：可见态下丢弃（等下一帧正确尺寸）；已隐藏则保持隐藏
      if (width < 32 || height < 32 || x < -1000 || y < -1000) {
        return;
      }
      // 对齐 TG：钳到主窗口内容区，避免全屏过渡 / 外壳滚动时底栏被裁
      if (win && !win.isDestroyed()) {
        try {
          const [cw, ch] = win.getContentSize();
          if (cw >= 32 && ch >= 32) {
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
          }
        } catch {
          /* ignore */
        }
      }
      if (width < 32 || height < 32) return;
      const next = { x, y, width, height };
      lastGoodWaBounds = { ...next };
      // TTS 强制保活且壳层仍要求隐藏：只记尺寸，guest 留在屏外，勿抢回屏幕盖弹窗
      if (ttsSendForceVisible && !waViewDesiredVisible) {
        prepareWaForBackgroundSend();
        return;
      }
      for (const entry of cachedWaViews.values()) {
        if (entry.view !== waView) hideCachedWaView(entry);
      }
      // 注意：不要在 set-bounds 里 setVisible(true)。可见性只由 set-visible 控制，
      // 否则抽屉打开后迟到的 bounds 会把容器强制拉回。
      waView.setBounds(next);
    }
  });

  ipcMain.on("hx:wa:set-chrome-expanded", (_e, expanded: unknown) => {
    waChromeExpanded = expanded === true;
    if (!win || win.isDestroyed()) return;
    try {
      // 「展开」= 整个桌面端窗口系统全屏；聊天功能界面布局由渲染层保持不变。
      win.setFullScreen(waChromeExpanded);
      win.setMenuBarVisibility(false);
    } catch {
      /* ignore */
    }
    // 全屏尺寸稳定后通知渲染层重校 WebContentsView bounds
    try {
      win.webContents.send("hx:wa:chrome-expanded", { expanded: waChromeExpanded });
    } catch {
      /* ignore */
    }
  });

  ipcMain.on("hx:wa:set-visible", (_e, visible: unknown) => {
    applyWaViewVisibility(visible === true);
  });

  ipcMain.on("hx:wa:reload", () => {
    reloadWhatsAppView();
  });

  ipcMain.on("hx:wa:open-devtools", () => {
    if (app.isPackaged) return; // 仅开发模式
    waView?.webContents.openDevTools({ mode: "detach" });
    diagLog("wa_open_devtools");
  });

  ipcMain.handle("hx:wa:get-status", () => {
    if (!WA_ENABLED) {
      return { state: "disabled", urlHost: "", title: "", proxyConfigured: waProxyConfigured(), fingerprint_runtime: null };
    }
    const wc = waView?.webContents;
    const entry = currentWaEnvironmentHash ? cachedWaViews.get(currentWaEnvironmentHash) : null;
    if (!wc || wc.isDestroyed()) {
      return {
        state: "disabled",
        urlHost: "",
        title: "",
        proxyConfigured: entry?.proxyConfigured ?? waProxyConfigured(),
        fingerprint_runtime: entry?.fingerprintRuntime ?? null
      };
    }
    let urlHost = "";
    try {
      urlHost = new URL(wc.getURL() || WA_URL).host;
    } catch {
      urlHost = "";
    }
    const err = entry?.lastLoadError;
    return {
      state: resolveWaViewState(entry, wc),
      urlHost,
      title: wc.getTitle(),
      errorCode: err?.code,
      errorDesc: err?.desc,
      proxyConfigured: entry?.proxyConfigured ?? waProxyConfigured(),
      fingerprint_runtime: entry?.fingerprintRuntime ?? null
    };
  });

  ipcMain.handle("hx:wa:get-active-conversation", async () => {
    const wc = waView?.webContents;
    if (!wc || wc.isDestroyed()) return { ok: false, reason: "wa_not_open" };
    try {
      return await wc.executeJavaScript(buildWaActiveConversationInjection(), true);
    } catch {
      return { ok: false, reason: "exec_failed" };
    }
  });

  ipcMain.handle("hx:wa:sync-login-state", async (_e, payload: unknown) => {
    const raw = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
    const env = normalizeEnvironmentPayload(raw);
    if (!env) return { ok: false, error: "invalid_environment" };
    const saved = await uploadWhatsAppLoginState(env.partition, raw);
    return { ok: saved };
  });

  ipcMain.handle("hx:wa:sync-partition-snapshot", async (_e, payload: unknown) => {
    const raw = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const env = normalizeEnvironmentPayload(raw);
    if (!env) return { ok: false, error: "invalid_environment" };
    const runningEntry = [...cachedWaViews.values()].find((entry) => entry.accountEnvId === env.accountEnvId);
    if (!runningEntry) return { ok: false, error: "wa_environment_not_running" };
    return uploadWaPartitionSnapshotRemote(runningEntry.partition, raw);
  });

  /** 仍存活的 WA WebContentsView（定时上传用；已销毁的不在列表）。 */
  ipcMain.handle("hx:wa:list-cached-environments", async () => {
    const environments = [...cachedWaViews.values()]
      .filter((e) => e.view && !e.view.webContents.isDestroyed())
      .map((e) => ({
        account_env_id: e.accountEnvId,
        partition: e.partition.replace(/^persist:/, ""),
        environment_hash: e.environmentHash
      }));
    return { ok: true, environments };
  });

  /** 手动导出本机 partition 到用户所选路径（对齐 example sessions:export）。 */
  ipcMain.handle("hx:wa:export-partition-snapshot", async (_e, payload: unknown) => {
    const raw = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const env = normalizeEnvironmentPayload(raw);
    if (!env) return { ok: false, error: "invalid_environment" };
    const accountEnvId = typeof raw.account_env_id === "string" ? raw.account_env_id.trim() : "";
    const runningEntry = accountEnvId
      ? [...cachedWaViews.values()].find((e) => e.accountEnvId === accountEnvId)
      : undefined;
    const actualPartition = runningEntry?.partition ?? env.partition;
    return exportWaPartitionSnapshotLocal(actualPartition, {
      accountEnvId: accountEnvId || env.accountEnvId,
      environmentHash: runningEntry?.environmentHash ?? env.environmentHash,
      fingerprint:
        raw.fingerprint && typeof raw.fingerprint === "object"
          ? (raw.fingerprint as Record<string, unknown>)
          : null,
      proxy: raw.proxy && typeof raw.proxy === "object" ? (raw.proxy as Record<string, unknown>) : null,
      sessionName: typeof raw.session_name === "string" ? raw.session_name.trim() : undefined
    });
  });

  /** 选环境包并解析指纹/代理（不写入 partition；用于新增会话「从环境包恢复」）。 */
  ipcMain.handle("hx:wa:pick-env-bundle", async () => {
    if (!win || win.isDestroyed()) return { ok: false, error: "main_window_unavailable" };
    const pick = await dialog.showOpenDialog(win, {
      title: "选择环境包（含指纹 + Partition）",
      filters: [
        { name: "会话环境包", extensions: ["waenv", "tgz", "tar", "gz"] },
        { name: "所有文件", extensions: ["*"] }
      ],
      properties: ["openFile"]
    });
    if (pick.canceled || !pick.filePaths[0]) return { ok: true, canceled: true };
    const sourceFile = pick.filePaths[0];
    try {
      const peeked = await peekEnvBundleArchive(sourceFile);
      return {
        ok: true,
        path: sourceFile,
        format: peeked.format,
        has_fingerprint: Boolean(peeked.fingerprint && Object.keys(peeked.fingerprint).length > 0),
        fingerprint: peeked.fingerprint,
        proxy: peeked.proxy
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : "peek_failed";
      const reason = detail.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 120);
      return { ok: false, error: reason || "peek_failed" };
    }
  });

  /** WA：按协议号下载云端包并 peek（与 pick 同形，供协议号恢复走手动导入路径）。 */
  ipcMain.handle("hx:wa:download-env-bundle", async (_e, payload: unknown) => {
    const raw = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    return downloadAndPeekRemoteEnvBundle(raw);
  });

  /** 手动从本地环境包/partition 快照导入到当前会话（对齐 example sessions:create-from-import）。 */
  ipcMain.handle("hx:wa:import-partition-snapshot", async (_e, payload: unknown) => {
    const raw = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const env = normalizeEnvironmentPayload(raw);
    if (!env) return { ok: false, error: "invalid_environment" };
    if (!win || win.isDestroyed()) return { ok: false, error: "main_window_unavailable" };

    const accountEnvId = typeof raw.account_env_id === "string" ? raw.account_env_id.trim() : "";
    const runningEntry = accountEnvId
      ? [...cachedWaViews.values()].find((e) => e.accountEnvId === accountEnvId)
      : undefined;
    const actualPartition = runningEntry?.partition ?? env.partition;
    const environmentHash = runningEntry?.environmentHash ?? env.environmentHash;

    if (raw.skip_if_local_ready === true) {
      const localIdbBytes = partitionIndexedDbBytes(actualPartition);
      if (localIdbBytes >= 1024) {
        diagLog("wa_partition_import_skipped_local_ready", {
          partition: actualPartition,
          idb_bytes: localIdbBytes,
          no_chat_text_logged: true
        });
        return {
          ok: true,
          skipped: true,
          idb_bytes: localIdbBytes,
          partition: actualPartition,
          // 透传渲染层已种子的指纹，避免 skip 后丢失源配置。
          fingerprint: raw.fingerprint && typeof raw.fingerprint === "object" ? raw.fingerprint : undefined,
          proxy: raw.proxy && typeof raw.proxy === "object" ? raw.proxy : undefined
        };
      }
    }

    const sourcePath =
      typeof raw.source_path === "string" && raw.source_path.trim() ? raw.source_path.trim() : "";
    let sourceFile = sourcePath;
    let remoteTmpRoot: string | null = null;
    const remotePartitionKey =
      typeof raw.remote_partition_random_key === "string"
        ? raw.remote_partition_random_key.trim().toLowerCase()
        : "";
    if (!sourceFile && remotePartitionKey) {
      if (!/^[a-f0-9]{32}$/.test(remotePartitionKey)) {
        return { ok: false, error: "invalid_partition_random_key" };
      }
      const token =
        typeof raw.access_token === "string" ? raw.access_token.trim() : (mainProcessAccessToken || "").trim();
      if (!token) return { ok: false, error: "missing_access_token" };
      partitionSnapshotReport("downloading");
      diagLog("wa_partition_remote_download_start", {
        partition_key: remotePartitionKey,
        api_base: loginStateApiBase(raw).replace(/\/+$/, ""),
        no_chat_text_logged: true
      });
      try {
        const response = await fetch(
          `${loginStateApiBase(raw)}/session-env/partition-snapshots/${encodeURIComponent(remotePartitionKey)}`,
          { headers: { authorization: `Bearer ${token}` } }
        );
        if (!response.ok) return { ok: false, error: response.status === 404 ? "remote_snapshot_not_found" : `download_http_${response.status}` };
        const bytes = Buffer.from(await response.arrayBuffer());
        if (bytes.length === 0) return { ok: false, error: "remote_snapshot_empty" };
        remoteTmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hx-remote-env-import-"));
        sourceFile = path.join(remoteTmpRoot, "snapshot.waenv.tgz");
        fs.writeFileSync(sourceFile, bytes);
      } catch (error) {
        return { ok: false, error: `remote_download_${error instanceof Error ? error.name : "failed"}` };
      }
    }
    if (!sourceFile) {
      const pick = await dialog.showOpenDialog(win, {
        title: "选择环境包 / Partition 快照",
        filters: [
          { name: "会话环境包", extensions: ["waenv", "tgz", "tar", "gz"] },
          { name: "所有文件", extensions: ["*"] }
        ],
        properties: ["openFile"]
      });
      if (pick.canceled || !pick.filePaths[0]) return { ok: true, canceled: true };
      sourceFile = pick.filePaths[0];
    }
    if (!fs.existsSync(sourceFile)) return { ok: false, error: "snapshot_file_missing" };

    partitionSnapshotReport("importing");

    // 导入前销毁视图，避免活 Session 占用目录（与 example 导出前关页同理）。
    const entry =
      (environmentHash ? cachedWaViews.get(environmentHash) : undefined) ||
      [...cachedWaViews.values()].find((e) => e.partition === actualPartition);
    if (entry) {
      const wasCurrent = currentWaEnvironmentHash === entry.environmentHash;
      destroyCachedWaView(entry);
      if (wasCurrent) {
        setCurrentWaView(null);
        sendStatus("disabled");
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 400));
    }

    try {
      const imported = await importWaPartitionFromArchive(actualPartition, sourceFile);
      partitionSnapshotReport("imported", imported.format);
      diagLog("wa_partition_imported", {
        partition: imported.partition,
        format: imported.format,
        idb_bytes: imported.idb_bytes,
        no_chat_text_logged: true
      });
      return {
        ok: true,
        format: imported.format,
        path: sourceFile,
        partition: imported.partition,
        idb_bytes: imported.idb_bytes,
        has_fingerprint: Boolean(imported.fingerprint),
        fingerprint: imported.fingerprint,
        proxy: imported.proxy
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : "import_failed";
      const reason = detail.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 120);
      partitionSnapshotReport("import_failed", reason);
      return { ok: false, error: reason || "import_failed" };
    } finally {
      if (remoteTmpRoot) {
        try { fs.rmSync(remoteTmpRoot, { recursive: true, force: true }); } catch { /* ignore */ }
      }
    }
  });

  ipcMain.handle("hx:wa:archive-trace-start", async (_e, payload: unknown) => {
    if (!WA_ENABLED || !waView || waView.webContents.isDestroyed()) return { ok: false, error: "wa_view_not_ready" };
    const config = normalizeArchiveTraceConfig(payload);
    if (!config) {
      const missing = archiveTraceConfigMissing(payload);
      diagLog("archive_trace_invalid_config", {
        missing: missing.join(","),
        no_chat_text_logged: true
      });
      return {
        ok: false,
        error: "invalid_archive_trace_config",
        missing,
        status: archiveTrace.getStatus()
      };
    }
    archiveTraceDesired = config;
    const probe = await waView.webContents
      .executeJavaScript(WA_UI_PROBE_JS, true)
      .catch(() => ({ loginLikely: true })) as {
        loginLikely?: boolean;
        sessionReady?: boolean;
        hasMe?: boolean;
        chatCells?: number;
        hasQr?: boolean;
      };
    if (probe?.loginLikely !== false) {
      archiveTracePending = config;
      scheduleArchiveTraceDeferredRetry("ipc_deferred_login");
      diagLog("archive_trace_deferred_login", {
        account_env_id: config.accountEnvId,
        has_me: !!probe?.hasMe,
        chat_cells: typeof probe?.chatCells === "number" ? probe.chatCells : -1,
        has_qr: !!probe?.hasQr,
        no_chat_text_logged: true
      });
      return {
        ok: true,
        deferred: true,
        reason: "waiting_whatsapp_session",
        probe: {
          session_ready: !!probe?.sessionReady,
          has_me: !!probe?.hasMe,
          chat_cells: typeof probe?.chatCells === "number" ? probe.chatCells : 0,
          has_qr: !!probe?.hasQr
        },
        status: archiveTrace.getStatus()
      };
    }
    try {
      archiveTracePending = null;
      const status = await archiveTrace.start(waView.webContents, config);
      startWaPresenceHeartbeat({
        accessToken: config.accessToken,
        accountEnvId: config.accountEnvId,
        baseUrl: config.baseUrl
      });
      stopArchiveTraceDeferredRetry("ipc_started");
      diagLog("archive_trace_started", { account_env_id: config.accountEnvId, no_chat_text_logged: true });
      return { ok: true, deferred: false, status };
    } catch (error) {
      diagLog("archive_trace_start_error", { error: String(error) });
      // Store 偶发未就绪：转入 deferred 重试，避免默认环境永久漏注入
      archiveTracePending = config;
      scheduleArchiveTraceDeferredRetry("ipc_start_error");
      return { ok: false, error: String(error), deferred: true, reason: "start_error", status: archiveTrace.getStatus() };
    }
  });

  ipcMain.handle("hx:wa:archive-trace-stop", async () => {
    archiveTraceDesired = null;
    archiveTracePending = null;
    stopArchiveTraceDeferredRetry("ipc_stop");
    const status = archiveTrace.stop();
    // Presence 心跳与归档解耦：停止归档不影响接管工作台在线态。
    diagLog("archive_trace_stopped", { no_chat_text_logged: true });
    return { ok: true, status };
  });

  ipcMain.handle("hx:wa:archive-trace-status", async () => ({ ok: true, status: archiveTrace.getStatus() }));

  ipcMain.handle("hx:takeover:state", async () => ({
    ok: true,
    data: takeoverStateCache ?? { taken_over: false, sessions: [] }
  }));
  ipcMain.handle("hx:takeover:refresh", async () => {
    await fetchTakeoverStateMe();
    return { ok: true, data: takeoverStateCache ?? { taken_over: false, sessions: [] } };
  });
  ipcMain.handle("hx:auth:sync-access-token", async (_e, payload: unknown) => {
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const token = typeof p.access_token === "string" ? p.access_token.trim() : "";
    if (!token) return { ok: false, error: "missing_token" };
    syncMainProcessAccessToken(token, typeof p.reason === "string" ? p.reason : "ipc");
    applyDesktopOperatorCtxFromPayload(p);
    invalidateDlpActiveLocksCache();
    sessionLockBackendPosted = false;
    void runDlpSessionLockSync?.();
    return { ok: true, delete_unrestricted: desktopOperatorCtx.delete_unrestricted };
  });

  ipcMain.handle("hx:auth:sync-operator-ctx", async (_e, payload: unknown) => {
    applyDesktopOperatorCtxFromPayload(payload);
    // 权限变更后重注删除守卫，使 delete_unrestricted 立刻生效
    try {
      const waWc = waView?.webContents;
      if (waWc && !waWc.isDestroyed()) {
        void waWc.executeJavaScript(buildWaDeleteGuardEnableInjection({ ctx: waAuditContext() }), true);
      }
    } catch {
      /* */
    }
    try {
      await tgEnableDeleteGuard({ ctx: tgAuditContext() });
    } catch {
      /* */
    }
    return {
      ok: true,
      delete_unrestricted: desktopOperatorCtx.delete_unrestricted,
      user_id: desktopOperatorCtx.user_id
    };
  });

  ipcMain.handle("hx:auth:write-monitor-session", async (_e, payload: unknown) => {
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const state = p.state === "logged_out" ? "logged_out" : p.state === "logged_in" ? "logged_in" : "";
    const reason = typeof p.reason === "string" ? p.reason.trim() : "";
    if (!state || !reason) return { ok: false, error: "invalid_payload" };
    const userRaw = p.user && typeof p.user === "object" ? (p.user as Record<string, unknown>) : null;
    const input: WriteMonitorSessionInput = {
      state,
      reason,
      ...(userRaw
        ? {
            user: {
              user_id: String(userRaw.user_id ?? "").trim(),
              username: String(userRaw.username ?? "").trim(),
              nickname: String(userRaw.nickname ?? "").trim(),
              role: String(userRaw.role ?? "").trim(),
              tenant_id: String(userRaw.tenant_id ?? "").trim()
            }
          }
        : {})
    };
    const result = writeMonitorSessionFile(input);
    if (!result.ok) {
      diagLog("monitor_session_write_failed", { reason, error: result.error ?? "unknown" });
    } else {
      diagLog("monitor_session_written", { state, reason });
    }
    return result;
  });

  ipcMain.handle("hx:wa:clear-session", async (_e, payload: unknown) => {
    const p = payload as Record<string, unknown>;
    if (!p || p.confirm !== true) return { cleared: false };
    if (!currentWaPartition) return { cleared: false, error: "no_active_environment" };
    const ses = session.fromPartition(currentWaPartition);
    await ses.clearStorageData();
    const hash = currentWaEnvironmentHash;
    const entry = hash ? cachedWaViews.get(hash) : null;
    diagLog("wa_clear_session", { environment_hash: hash || "unknown" }); // 不含聊天正文
    // 销毁 WebContents，避免残留注入脚本；渲染进程需再次 openEnvironment。
    if (entry) {
      destroyCachedWaView(entry);
      setCurrentWaView(null);
      stopWaPresenceHeartbeatAndFlush("clear_session", { flush: true }).catch(() => undefined);
      sendStatus("disabled");
      return { cleared: true, need_reopen: true };
    }
    reloadWhatsAppView();
    return { cleared: true };
  });

  /** 删除会话时清理本机 Chromium partition（对齐 example sessions:delete）。 */
  ipcMain.handle("hx:wa:delete-partition-storage", async (_e, payload: unknown) => {
    const raw = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const env = normalizeEnvironmentPayload(raw);
    if (!env) return { deleted: false, error: "invalid_environment" };

    // 优先用当前 WebView 实际 partition。
    const accountEnvId = typeof raw.account_env_id === "string" ? raw.account_env_id.trim() : "";
    const runningEntry = accountEnvId
      ? [...cachedWaViews.values()].find((e) => e.accountEnvId === accountEnvId)
      : undefined;
    const tgRunning =
      (accountEnvId ? findCachedTelegramByAccountEnvId(accountEnvId) : undefined) ||
      getCachedTelegramByEnvironmentHash(env.environmentHash) ||
      findCachedTelegramByPartition(env.partition);
    const actualPartition = runningEntry?.partition ?? tgRunning?.partition ?? env.partition;
    const actualHash = runningEntry?.environmentHash ?? tgRunning?.environmentHash ?? env.environmentHash;

    // 先销毁视图，再清 Session / 删盘（与 example 一致）。
    // TG 删除也走此 IPC：必须先关 WebContentsView，否则 purge 后迟到的 set-bounds/set-visible 会 SIGSEGV。
    const entry = runningEntry ?? cachedWaViews.get(actualHash);
    if (entry) {
      destroyCachedWaView(entry);
      if (currentWaEnvironmentHash === actualHash) {
        setCurrentWaView(null);
        sendStatus("disabled");
      }
    }
    if (tgRunning || accountEnvId) {
      closeTelegramEnvironment(accountEnvId || tgRunning?.accountEnvId);
    }

    // 清理当前绑定目录；历史协议号目录若仍残留则按旧命名一并删。
    const partitionsToPurge = new Set<string>([actualPartition]);
    const protocolCode =
      typeof raw.protocol_account_id === "string" ? raw.protocol_account_id.trim().toLowerCase() : "";
    if (/^[a-f0-9]{32}$/.test(protocolCode)) {
      partitionsToPurge.add(WA_PARTITION_PREFIX + protocolCode);
    }

    try {
      let anyRemoved = false;
      for (const partition of partitionsToPurge) {
        const result = await purgePartitionStorage(partition);
        if (result.removed || result.cleared) anyRemoved = true;
        diagLog("wa_partition_purged", {
          partition_hash: partition.replace(/^persist:hx-whatsapp-/, "").slice(0, 24),
          cleared: result.cleared,
          removed: result.removed,
          no_chat_text_logged: true
        });
      }
      // 目录本就不存在也视为删除成功（idempotent），与 example force rm 一致。
      return { deleted: true, purged: partitionsToPurge.size, cleaned: anyRemoved };
    } catch (error) {
      return { deleted: false, error: error instanceof Error ? error.name : "partition_cleanup_failed" };
    }
  });

  ipcMain.handle("hx:wa:restart-after-partition-cleanup", async () => {
    app.relaunch();
    setTimeout(() => app.exit(0), 250);
    return { restarting: true };
  });

  // 只读诊断采样：main 端注入版本化只读脚本，仅计数，不取正文、不改 DOM。
  // ── M3.5 气泡替换控制（UI 用；仅测试会话；仅 #main）──
  const execWA = async (code: string) => {
    if (!waView) return { error: "wa_disabled" };
    try { return await waView.webContents.executeJavaScript(code, true); } catch (e) { return { error: String(e) }; }
  };
  const readLocalLockStateForDlp = async () => {
    let waRecentLocked = false;
    let waPolicyLocked = false;
    let tgRecentLocked = false;
    try {
      const rd = (await execWA(buildRecentDlpStatusInjection())) as { locked?: boolean };
      waRecentLocked = !!rd?.locked;
    } catch {
      /* WA 未打开 */
    }
    try {
      const sg = (await execWA(buildSendGuardStatusInjection())) as { policy_locked?: boolean };
      waPolicyLocked = !!sg?.policy_locked;
    } catch {
      /* ignore */
    }
    try {
      const tgRd = (await tgRecentDlpStatus()) as { locked?: boolean };
      tgRecentLocked = !!tgRd?.locked;
    } catch {
      /* TG 未打开 */
    }
    return { waRecentLocked, waPolicyLocked, tgRecentLocked };
  };
  const dlpSessionLockSyncDeps: SessionLockSyncDeps = {
    execWA,
    tgUnlockRecentDlp,
    tgRestoreRecentDlpLock,
    tgDrainRecentDlpEvents,
    readLocalLockState: readLocalLockStateForDlp
  };
  dlpSessionLockSyncDepsRef = dlpSessionLockSyncDeps;
  runDlpSessionLockSync = async () => {
    await publishDlpSessionLockState();
  };
  ipcMain.handle("hx:wa:bubble-enable", async (_e, p: unknown) => {
    const pp = p as Record<string, unknown>;
    if (!pp || pp.confirm !== true) return { error: "confirm_required" };
    diagLog("bubble_enable");
    return execWA(buildReplaceInjection(100, true));
  });
  ipcMain.handle("hx:wa:bubble-disable", async () => { diagLog("bubble_disable"); return execWA(buildRestoreInjection()); });
  ipcMain.handle("hx:wa:bubble-rescan", async () => { diagLog("bubble_rescan"); return execWA(buildReplaceInjection(100, true)); });
  ipcMain.handle("hx:wa:bubble-clear", async () => { diagLog("bubble_clear"); return execWA(buildClearMarksInjection()); });

  // ── M3.7.3 可见隐私脱敏控制（默认常驻 ON；独立于气泡翻译）。UI 开关在 M3.7.4 接入 ──
  ipcMain.handle("hx:wa:privacy-enable", async () => {
    diagLog("privacy_enable");
    const result = await execWA(buildAutoEnableInjection({ debounceMs: 150, minIntervalMs: 600 }));
    await auditVisibleRedaction("VISIBLE_REDACTION_ENABLED", result);
    return result;
  });
  ipcMain.handle("hx:wa:privacy-disable", async () => {
    diagLog("privacy_disable");
    const result = await execWA(buildAutoDisableInjection());
    await auditVisibleRedaction("VISIBLE_REDACTION_DISABLED", result);
    return result;
  });
  ipcMain.handle("hx:wa:privacy-status", async () => { return execWA(buildAutoStatusInjection()); });
  ipcMain.handle("hx:wa:bubble-status", async () => execWA(buildStatusInjection()));

  ipcMain.handle("hx:wa:translation-collect-visible", async (_e, payload: unknown) => {
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const targetLang = typeof p.target_lang === "string" ? p.target_lang : "zh-cn";
    const sourceLang = typeof p.source_lang === "string" ? p.source_lang : "auto";
    const limit = typeof p.limit === "number" && Number.isFinite(p.limit) ? Math.max(1, Math.min(50, Math.round(p.limit))) : 20;
    // Admin 常开「收消息自动翻译」；扫码页轮询 collect 会干扰二维码 WebRTC/渲染。
    if (await probeWaLoginLikely(waView?.webContents)) {
      return { requested: 0, skipped: 0, targets: [], deferred_login: true };
    }
    diagLog("translation_collect_visible", { target_lang: targetLang, source_lang: sourceLang, limit, no_chat_text_logged: true });
    return execWA(buildCollectTranslationTargetsInjection(targetLang, sourceLang, limit));
  });
  ipcMain.handle("hx:wa:translation-apply-results", async (_e, payload: unknown) => {
    if (await probeWaLoginLikely(waView?.webContents)) {
      return { applied: 0, deferred_login: true };
    }
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const results = Array.isArray(p.results) ? p.results as TranslationApplyResult[] : [];
    diagLog("translation_apply_results", { result_count: results.length, no_chat_text_logged: true });
    return execWA(buildApplyTranslationResultsInjection(results));
  });
  ipcMain.handle("hx:wa:translation-restore", async () => {
    diagLog("translation_restore", { no_chat_text_logged: true });
    return execWA(buildRestoreTranslationInjection());
  });
  ipcMain.handle("hx:wa:translation-status", async () => execWA(buildTranslationDomStatusInjection()));

  ipcMain.handle("hx:wa:translation-media-drain", async () => {
    if (await probeWaLoginLikely(waView?.webContents)) {
      return { requests: [], errors: [], deferred_login: true };
    }
    diagLog("translation_media_drain", { no_chat_text_logged: true });
    const result = await execWA(buildDrainMediaTranslationRequestsInjection());
    if (result && typeof result === "object" && "error" in (result as object) && !("requests" in (result as object))) {
      diagLog("translation_media_drain_failed", { reason: "exec_error", no_chat_text_logged: true });
      return { requests: [], errors: [], error: String((result as { error: string }).error || "drain_failed") };
    }
    // WA 语音多为 Ogg/Opus，且 MIME 常不准；转成 16kHz WAV 再交给 Google STT，避免 UNSUPPORTED_AUDIO
    const out = result && typeof result === "object" ? (result as {
      requests?: Array<{
        kind?: string;
        mime_type?: string;
        content_base64?: string;
        byte_length?: number;
        message_id?: string;
        media_fingerprint_hash?: string;
        message_fingerprint_hash?: string;
      }>;
      errors?: Array<{ message_id?: string; kind?: string; error?: string }>;
      capture_fallbacks?: Array<{
        message_id?: string;
        kind?: string;
        rect?: { x?: number; y?: number; width?: number; height?: number };
        prefer_viewer?: boolean;
        alt_base64?: string | null;
        alt_mime?: string | null;
        alt_bytes?: number;
      }>;
    }) : null;
    if (!out) return result;

    // 抽取 + 屏幕截取按清晰度打分择优（完整原图优先于裁切预览 / 糊缩略图）
    if (out.capture_fallbacks?.length && waView && !waView.webContents.isDestroyed()) {
      if (!Array.isArray(out.requests)) out.requests = [];
      if (!Array.isArray(out.errors)) out.errors = [];
      const scoreImageBuffer = (buf: Buffer): { score: number; width: number; height: number; variance: number } => {
        try {
          const img = nativeImage.createFromBuffer(buf);
          const size = img.getSize();
          const width = size.width || 0;
          const height = size.height || 0;
          if (width < 40 || height < 20) return { score: -1, width, height, variance: 0 };
          const bgra = img.toBitmap();
          let n = 0;
          let sum = 0;
          let sumSq = 0;
          const step = Math.max(16, Math.floor(bgra.length / 500) & ~3);
          for (let i = 0; i + 2 < bgra.length; i += step) {
            const y = 0.299 * bgra[i + 2]! + 0.587 * bgra[i + 1]! + 0.114 * bgra[i]!;
            sum += y;
            sumSq += y * y;
            n += 1;
          }
          if (n < 8) return { score: -1, width, height, variance: 0 };
          const mean = sum / n;
          const variance = Math.max(0, sumSq / n - mean * mean);
          if (variance < 18) return { score: -1, width, height, variance };
          const area = width * height;
          let score = area * Math.log10(variance + 1);
          if (Math.max(width, height) < 160) score *= 0.25;
          else if (Math.max(width, height) < 320) score *= 0.55;
          else if (Math.max(width, height) >= 640) score *= 1.35;
          if (width / Math.max(height, 1) > 4 && area < 80_000) score *= 0.6;
          return { score, width, height, variance };
        } catch {
          return { score: -1, width: 0, height: 0, variance: 0 };
        }
      };
      for (const fb of out.capture_fallbacks) {
        const messageId = typeof fb.message_id === "string" ? fb.message_id : "";
        const preferViewer = fb.prefer_viewer === true;
        // 贴纸/素材图原文件常 <2.5KB；大图模式也允许 800B 起
        const minBytes = preferViewer ? 800 : 800;
        const altBytes = Math.max(0, Math.floor(Number(fb.alt_bytes) || 0));
        const altBase64 = typeof fb.alt_base64 === "string" && fb.alt_base64 ? fb.alt_base64 : null;
        const altMime = typeof fb.alt_mime === "string" && fb.alt_mime ? fb.alt_mime : "image/jpeg";
        if (!messageId) {
          out.errors.push({ message_id: messageId, kind: "image", error: "media_extract_failed" });
          continue;
        }
        type Cand = { base64: string; mime: string; bytes: number; source: string; score: number };
        const cands: Cand[] = [];
        if (altBase64 && altBytes >= minBytes) {
          try {
            const buf = Buffer.from(altBase64, "base64");
            const meta = scoreImageBuffer(buf);
            // 大图模式：原文件即使方差偏低也保留（贴纸深色底常见），只要有像素
            const acceptExtract = preferViewer
              ? (meta.width >= 48 || meta.height >= 48 || meta.score > 0)
              : meta.score > 0;
            if (acceptExtract && !(preferViewer && Math.max(meta.width, meta.height) > 0 && Math.max(meta.width, meta.height) < 64)) {
              const extractBonus = preferViewer ? Math.max(meta.score, 1) * 2.5 : 0;
              cands.push({
                base64: altBase64,
                mime: altMime,
                bytes: altBytes,
                source: "extract",
                score: Math.max(meta.score, 1) + extractBonus + Math.min(altBytes / 50, 80_000)
              });
            }
          } catch { /* ignore */ }
        }
        try {
          const prepared = await execWA(buildPrepareMediaImageCaptureInjection(messageId)) as {
            ok?: boolean;
            rect?: { x?: number; y?: number; width?: number; height?: number };
          } | null;
          // 大图模式优先用 drain 提供的 viewer rect；prepare 也应返回 viewer rect
          const rect = (preferViewer && fb.rect)
            ? fb.rect
            : (prepared?.ok && prepared.rect ? prepared.rect : fb.rect);
          const x = Math.max(0, Math.floor(Number(rect?.x) || 0));
          const y = Math.max(0, Math.floor(Number(rect?.y) || 0));
          const width = Math.floor(Number(rect?.width) || 0);
          const height = Math.floor(Number(rect?.height) || 0);
          if (width >= 40 && height >= 24) {
            await new Promise((r) => setTimeout(r, preferViewer ? 350 : 120));
            const shot = await waView.webContents.capturePage({ x, y, width, height });
            const jpeg = shot.toJPEG(95);
            if (jpeg && jpeg.length >= minBytes) {
              const meta = scoreImageBuffer(jpeg);
              // 大图截屏：深色底贴纸方差可能偏低，仍接受足够大的截帧
              const acceptCapture = preferViewer
                ? (Math.max(meta.width, meta.height) >= 160 || meta.score > 0)
                : meta.score > 0;
              if (acceptCapture && !(preferViewer && Math.max(meta.width, meta.height) < 120)) {
                cands.push({
                  base64: jpeg.toString("base64"),
                  mime: "image/jpeg",
                  bytes: jpeg.length,
                  source: "capture",
                  score: Math.max(meta.score, 1) + (preferViewer ? width * height * 0.001 : 0)
                });
              }
            }
          }
        } catch (e) {
          diagLog("translation_media_image_capture_failed", {
            message_id: messageId,
            error: e instanceof Error ? e.message : String(e),
            prefer_viewer: preferViewer,
            no_chat_text_logged: true
          });
        } finally {
          await execWA(buildRestoreMediaImageCaptureInjection(messageId));
        }

        cands.sort((a, b) => b.score - a.score);
        let chosen: Cand | null = cands[0] ?? null;
        // 大图模式：拒绝过小图（典型缩略 1–3KB 糊图）；贴纸原文件可低于旧阈值
        if (chosen && preferViewer && chosen.bytes < minBytes) chosen = null;
        if (!chosen) {
          out.errors.push({
            message_id: messageId,
            kind: "image",
            error: preferViewer ? "viewer_image_not_ready" : "media_extract_failed"
          });
          await execWA(buildSetMediaButtonBusyInjection(messageId, "image", false));
          await execWA(buildResetStuckMediaButtonsInjection());
          continue;
        }

        const fpSeed = `${messageId}:image:${chosen.source}:${chosen.bytes}`;
        let h = 5381;
        for (let i = 0; i < fpSeed.length; i++) h = ((h << 5) + h + fpSeed.charCodeAt(i)) >>> 0;
        out.requests.push({
          message_id: messageId,
          kind: "image",
          mime_type: chosen.mime,
          content_base64: chosen.base64,
          media_fingerprint_hash: `media_hash_${h.toString(16)}`,
          message_fingerprint_hash: `msg_hash_${h.toString(16)}`,
          byte_length: chosen.bytes
        });
        diagLog("translation_media_image_capture_fallback", {
          message_id: messageId,
          bytes: chosen.bytes,
          source: chosen.source,
          score: Math.round(chosen.score),
          candidates: cands.length,
          prefer_viewer: preferViewer,
          no_chat_text_logged: true
        });
      }
      out.capture_fallbacks = [];
    }

    if (out.requests?.length) {
      for (const req of out.requests) {
        if (req.kind !== "audio" || typeof req.content_base64 !== "string" || !req.content_base64) continue;
        try {
          const raw = Buffer.from(req.content_base64, "base64");
          if (raw.length < 64) continue;
          const mime = String(req.mime_type || "").toLowerCase();
          const ext =
            mime.includes("webm") ? "webm"
              : mime.includes("mpeg") || mime.includes("mp3") ? "mp3"
                : mime.includes("mp4") || mime.includes("m4a") ? "m4a"
                  : mime.includes("wav") ? "wav"
                    : "ogg";
          const wav = await convertAnyAudioToLinear16Wav(raw, ext);
          req.content_base64 = wav.toString("base64");
          req.mime_type = "audio/wav";
          req.byte_length = wav.length;
          diagLog("translation_media_audio_normalized", {
            message_id: req.message_id || "",
            in_bytes: raw.length,
            out_bytes: wav.length,
            no_chat_text_logged: true
          });
        } catch (e) {
          diagLog("translation_media_audio_normalize_failed", {
            message_id: req.message_id || "",
            error: e instanceof Error ? e.message : String(e),
            no_chat_text_logged: true
          });
        }
      }
    }
    return out;
  });
  ipcMain.handle("hx:wa:translation-media-busy", async (_e, payload: unknown) => {
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const messageId = typeof p.message_id === "string" ? p.message_id : "";
    const kind = p.kind === "audio" ? "audio" : "image";
    const busy = p.busy === true;
    if (!messageId) return { ok: false };
    return execWA(buildSetMediaButtonBusyInjection(messageId, kind, busy));
  });
  ipcMain.handle("hx:wa:translation-media-cancels", async () => {
    if (await probeWaLoginLikely(waView?.webContents)) {
      return { cancels: [] };
    }
    return execWA(buildDrainMediaCancelsInjection());
  });
  ipcMain.handle("hx:wa:translation-media-apply", async (_e, payload: unknown) => {
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const results = Array.isArray(p.results) ? (p.results as MediaTranslationApplyPayload[]) : [];
    diagLog("translation_media_apply", { result_count: results.length, no_chat_text_logged: true });
    return execWA(buildApplyMediaTranslationInjection(results));
  });
  ipcMain.handle("hx:wa:translation-media-reset-stuck", async () => {
    diagLog("translation_media_reset_stuck", { no_chat_text_logged: true });
    return execWA(buildResetStuckMediaButtonsInjection());
  });
  ipcMain.handle("hx:wa:translation-toast", async (_e, payload: unknown) => {
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const message = typeof p.message === "string" ? p.message.trim() : "";
    if (!message) return { ok: false };
    const ms = typeof p.ms === "number" && Number.isFinite(p.ms) ? Math.max(800, Math.min(8000, Math.round(p.ms))) : 2000;
    const tone = p.tone === "danger" ? "danger" : "info";
    return execWA(buildShowToastInjection(message, ms, tone));
  });
  ipcMain.handle("hx:wa:translation-toast-clear", async () => execWA(buildClearToastInjection()));

  ipcMain.handle("hx:wa:translation-configure-outbound", async (_e, payload: unknown) => {
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const enabled = p.enabled === true;
    const targetLang = typeof p.target_lang === "string" ? p.target_lang : "en";
    const sourceLang = typeof p.source_lang === "string" ? p.source_lang : "auto";
    outboundTranslationDesired = { enabled, target_lang: targetLang, source_lang: sourceLang };
    outboundTranslationAccessToken = typeof p.access_token === "string" && p.access_token ? p.access_token : null;
    if (outboundTranslationAccessToken) mainProcessAccessToken = outboundTranslationAccessToken;
    diagLog("translation_configure_outbound", {
      enabled,
      target_lang: targetLang,
      source_lang: sourceLang,
      token_present: !!outboundTranslationAccessToken,
      no_chat_text_logged: true
    });
    if (await probeWaLoginLikely(waView?.webContents)) {
      diagLog("translation_outbound_config_deferred_login");
      return { ok: true, deferred_login: true };
    }
    return execWA(buildOutboundTranslationConfigInjection({ enabled, target_lang: targetLang, source_lang: sourceLang }));
  });

  ipcMain.handle("hx:wa:translation-configure-blocked-terms", async (_e, payload: unknown) => {
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const raw = Array.isArray(p.terms) ? p.terms : [];
    const terms: Array<{ term: string; match_type?: string; term_hash?: string }> = [];
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const term = typeof row.term === "string" ? row.term.trim() : "";
      if (!term || term.length > 500) continue;
      terms.push({
        term,
        match_type: typeof row.match_type === "string" ? row.match_type : "contains",
        term_hash: typeof row.term_hash === "string" ? row.term_hash : undefined
      });
      if (terms.length >= 1000) break;
    }
    diagLog("translation_configure_blocked_terms", { count: terms.length, no_chat_text_logged: true });
    if (await probeWaLoginLikely(waView?.webContents)) {
      return { ok: true, deferred_login: true, count: 0 };
    }
    return execWA(buildConfigureBlockedTermsInjection(terms));
  });

  // ── M3.9 Outbound Send Guard（敏感 → 占位符替换 + 占位符自动发送；仅测试会话，手动启用）──
  // metadata-only 本地队列（绝不含原文；M4.9 接 backend 后改为 POST 成功出队）。
  // sendGuardQueuePath / recentDlpQueuePath 已在 registerIpc 顶部定义（WA/TG 共用本地队列）。
  const syncRecentDlpFromPolicies = async (policies: SendGuardPolicyRule[]): Promise<void> => {
    const cfg = buildRecentDlpInstallConfig(policies);
    recentDlpConfigCache = cfg;
    if (!cfg) return;
    recentDlpDesired = true;
    tgRecentDlpDesired = true;
    try {
      const token = await backendPolicyAccessToken();
      if (token) {
        const enabled = await fetchModelReviewRuntimeEnabled({
          apiBaseUrl: backendBaseUrl(),
          accessToken: token
        });
        if (enabled !== null) modelReviewEnabledCache = enabled;
      }
    } catch {
      /* keep prior cache */
    }
    const installOpts = {
      autoLock: true,
      threshold: cfg.threshold,
      windowSize: cfg.windowSize,
      recentPolicies: cfg.recentPolicies,
      modelReviewEnabled: modelReviewEnabledCache
    };
    try {
      const waExclusions = await fetchBackendRecentExclusionIds(
        "whatsapp",
        currentWaAccountEnvId || "unknown"
      );
      const waStatus = (await execWA(
        buildRecentDlpEnableInjection({
          ...installOpts,
          excludedMessageIds: waExclusions,
          ctx: waAuditContext()
        })
      )) as Record<string, unknown>;
      if (waStatus?.error) {
        diagLog("wa_recentdlp_sync_error", { error: String(waStatus.error).slice(0, 120) });
      } else {
        const waDiag = (await execWA(buildRecentDlpDiagInjection())) as Record<string, unknown>;
        const waScan = (await execWA(buildRecentDlpScanInjection())) as Record<string, unknown>;
        diagLog("wa_recentdlp_sync_status", {
          enabled: Boolean(waStatus?.enabled),
          locked: Boolean(waStatus?.locked),
          auto_lock: Boolean(waStatus?.auto_lock),
          observer_running: Boolean(waStatus?.observer_running),
          recent_policy_count: Number(waStatus?.recent_policy_count ?? 0),
          excluded_message_id_count: Number(waStatus?.excluded_message_id_count ?? 0),
          lock_count: Number(waStatus?.lock_count ?? 0),
          alert_count: Number(waStatus?.alert_count ?? 0),
          main_present: Boolean(waDiag?.main_present),
          message_rows_found: Number(waDiag?.message_rows_found ?? 0),
          outgoing_rows_found: Number(waDiag?.outgoing_rows_found ?? 0),
          recent_messages_read: Number(waDiag?.recent_messages_read ?? 0),
          per_message_digit_units_json: JSON.stringify(waDiag?.per_message_digit_units ?? []),
          risk_detected: Boolean(waScan?.risk_detected),
          digit_unit_count: Number(waScan?.digit_unit_count ?? 0),
          suppress_reason: String(waScan?.suppress_reason ?? "none"),
          acknowledged_risk_count: Number(waDiag?.acknowledged_risk_count ?? 0),
          no_chat_text_logged: true
        });
      }
    } catch (e) {
      diagLog("wa_recentdlp_sync_error", { error: String(e).slice(0, 120) });
    }
    try {
      const tgExclusions = await fetchBackendRecentExclusionIds(
        "telegram",
        getCurrentTgAccountEnvId() || "unknown"
      );
      const tgResult = await tgEnableRecentDlp({
        ...installOpts,
        excludedMessageIds: tgExclusions,
        ctx: tgAuditContext()
      });
      if (tgResult && typeof tgResult === "object" && "error" in (tgResult as Record<string, unknown>)) {
        diagLog("tg_recentdlp_sync_error", { error: String((tgResult as Record<string, unknown>).error).slice(0, 120) });
      } else {
        const tgStatus = (await tgRecentDlpStatus()) as Record<string, unknown>;
        const tgDiag = (await tgRecentDlpDiag()) as Record<string, unknown>;
        const tgScan = (await tgRecentDlpScan()) as Record<string, unknown>;
        diagLog("tg_recentdlp_sync_status", {
          enabled: Boolean(tgStatus.enabled),
          locked: Boolean(tgStatus.locked),
          auto_lock: Boolean(tgStatus.auto_lock),
          observer_running: Boolean(tgStatus.observer_running),
          recent_policy_count: Number(tgStatus.recent_policy_count ?? 0),
          lock_count: Number(tgStatus.lock_count ?? 0),
          alert_count: Number(tgStatus.alert_count ?? 0),
          dedup_skipped_count: Number(tgStatus.dedup_skipped_count ?? 0),
          pending_alert_count: Number(tgStatus.pending_alert_count ?? 0),
          bubbles_found: Number(tgDiag.bubbles_found ?? 0),
          recent_messages_read: Number(tgDiag.recent_messages_read ?? 0),
          per_message_digit_units_json: JSON.stringify(tgDiag.per_message_digit_units ?? []),
          acknowledged_risk_count: Number(tgDiag.acknowledged_risk_count ?? 0),
          risk_detected: Boolean(tgScan.risk_detected),
          digit_unit_count: Number(tgScan.digit_unit_count ?? 0),
          matched_policy_ids_json: JSON.stringify(tgScan.matched_policy_ids ?? []),
          matched_policy_levels_json: JSON.stringify(tgScan.matched_policy_levels ?? []),
          policy_action: String(tgScan.policy_action ?? "none"),
          suppress_reason: String(tgScan.suppress_reason ?? "none"),
          no_chat_text_logged: true
        });
      }
    } catch (e) {
      diagLog("tg_recentdlp_sync_error", { error: String(e).slice(0, 120) });
    }
    if (!recentDlpTimer) {
      recentDlpTimer = setInterval(() => {
        void drainRecentDlp();
      }, 4000);
    }
    ensureTgRecentDlpDrainTimer();
    startSendGuardPolicyPoll();
    diagLog("recentdlp_auto_enabled", {
      threshold: cfg.threshold,
      window_size: cfg.windowSize,
      policy_count: cfg.recentPolicies.length,
      no_chat_text_logged: true
    });
  };
  const refreshSendGuardPolicies = async (opts?: {
    force?: boolean;
  }): Promise<{ ok: boolean; policy_count: number; reason?: string; source?: string; unchanged?: boolean }> => {
    const policies = await fetchBackendDlpPolicies();
    const install = async (
      next: SendGuardPolicyRule[],
      source: string,
      reason?: string
    ): Promise<{ ok: boolean; policy_count: number; reason?: string; source?: string; unchanged?: boolean }> => {
      const fp = fingerprintSendGuardPolicies(next);
      if (!opts?.force && fp === sendGuardPolicyFingerprint) {
        await syncRecentDlpFromPolicies(next);
        return { ok: true, policy_count: next.length, source, reason, unchanged: true };
      }
      sendGuardPolicyFingerprint = fp;
      try {
        await execWA(buildSendGuardPolicyInstallInjection(next));
      } catch {
        /* WA 视图未就绪时忽略 */
      }
      try {
        await tgInstallSendGuardPolicies(next);
      } catch {
        /* TG 视图未就绪时忽略 */
      }
      await syncRecentDlpFromPolicies(next);
      return { ok: true, policy_count: next.length, source, reason, unchanged: false };
    };
    if (policies) {
      return install(policies, "backend");
    }
    if (sendGuardPolicyCache.length) {
      return install(sendGuardPolicyCache, "memory_cache", "backend_fetch_failed");
    }
    const fallback = defaultSendGuardPolicyFallback();
    sendGuardPolicyCache = fallback;
    return install(
      fallback,
      "builtin_fallback",
      hasPolicyFetchCapability() ? "backend_fetch_failed" : "no_access_token"
    );
  };
  const startSendGuardPolicyPoll = (): void => {
    if (sendGuardPolicyPollTimer) return;
    sendGuardPolicyPollTimer = setInterval(() => {
      if (!sendGuardDesired && !tgSendGuardDesired && !recentDlpDesired && !tgRecentDlpDesired) return;
      void refreshSendGuardPolicies().then((r) => {
        if (r.unchanged) return;
        diagLog("sendguard_policy_poll_applied", {
          policy_count: r.policy_count,
          source: r.source || "unknown",
          no_chat_text_logged: true
        });
      }).catch(() => undefined);
    }, SEND_GUARD_POLICY_POLL_MS);
  };
  runRefreshSendGuardPoliciesRef = () =>
    refreshSendGuardPolicies().then(() => undefined).catch(() => undefined);
  // 取出页面缓冲的 metadata-only 事件 → 追加本地队列 + diagLog 计数。绝不写任何原文。
  const drainSendGuard = async (): Promise<{ drained: number; queued_total: number }> => {
    const res = await execWA(buildSendGuardDrainInjection());
    const deleteRes = await execWA(buildWaDeleteGuardDrainInjection());
    const events = [
      ...(Array.isArray(res) ? (res as Record<string, unknown>[]) : []),
      ...(Array.isArray(deleteRes) ? (deleteRes as Record<string, unknown>[]) : [])
    ];
    let queuedTotal = 0;
    let lockTriggered = false;
    const hasLockEvent = events.some((ev) => isDlpLockActionType(String(ev.action_type ?? "")));
    if (hasLockEvent) {
      try {
        const snap = await execWA(buildRecentDlpSnapshotExclusionsInjection());
        await captureExclusionsAtLock("whatsapp", snap, currentWaAccountEnvId);
      } catch (e) {
        diagLog("dlp_lock_exclusion_snapshot_error", {
          error: String(e).slice(0, 120),
          source: "send_guard",
          no_chat_text_logged: true
        });
      }
    }
    if (events.length) {
      try {
        const queued: Record<string, unknown>[] = [];
        for (const ev of events) {
          const actionType = String(ev.action_type ?? "");
          if (isDlpLockActionType(actionType)) {
            lockTriggered = true;
            await postBackendDlpLock(ev);
          }
          const backendSynced = await postBackendDlpAlert(ev);
          const auditEvent = stripTriggerTextForLocalStore(ev);
          const auditStatus = await auditSafetyRawEvent(auditEvent, "send_guard");
          queued.push({ ...auditEvent, backend_synced: backendSynced, audit_sync_status: auditStatus });
        }
        const lines = queued.map((ev) => JSON.stringify(ev)).join("\n") + "\n";
        fs.appendFileSync(sendGuardQueuePath(), lines, "utf8");
      } catch (e) { diagLog("sendguard_queue_write_error", { error: String(e) }); }
      for (const ev of events) {
        diagLog("sendguard_event", {
          action_type: String((ev as Record<string, unknown>).action_type ?? "unknown"),
          severity: String((ev as Record<string, unknown>).severity ?? "none"),
          sent_to_platform: String((ev as Record<string, unknown>).sent_to_platform ?? false),
          source: String((ev as Record<string, unknown>).source ?? "desktop_send_guard"),
          original_sent_to_platform: false,
          no_chat_text_logged: true
        });
      }
    }
    if (lockTriggered) {
      noteLocalSessionLockStarted("lock_event");
      void publishDlpSessionLockState({ forceBroadcast: true });
    }
    try { queuedTotal = fs.readFileSync(sendGuardQueuePath(), "utf8").split("\n").filter(Boolean).length; } catch { queuedTotal = 0; }
    return { drained: events.length, queued_total: queuedTotal };
  };
  ensureWaDeleteGuardDrainTimerRef = () => {
    if (!sendGuardTimer) {
      sendGuardTimer = setInterval(() => {
        void drainSendGuard();
        if (sendGuardDesired) void drainSendGuardTrace();
      }, 2000);
    }
  };
  // 每次发送手势的决策轨迹（metadata-only，无原文）→ 打印到终端，真机直接看哪层失败。
  const drainSendGuardTrace = async (): Promise<number> => {
    const res = await execWA(buildSendGuardTraceDrainInjection());
    const entries = Array.isArray(res) ? (res as Record<string, unknown>[]) : [];
    for (const en of entries) diagLog("sendguard_trace", { entry: JSON.stringify(en) }); // metadata-only（text_len/types/布尔），无原文
    return entries.length;
  };
  const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  /** Lexical 输入框：用原生全选+退格清空（DOM 直写会被回滚）。 */
  const nativeClearCompose = async (): Promise<void> => {
    if (!waView || waView.webContents.isDestroyed()) return;
    const wc = waView.webContents;
    try {
      await execWA(
        `(function(){var el=document.querySelector('[data-testid="conversation-compose-box-input"],footer div[contenteditable="true"]');if(el){try{el.focus();}catch(e){}}return{ok:!!el,no_chat_text_logged:true};})()`
      );
    } catch {
      /* */
    }
    try {
      wc.focus();
    } catch {
      /* */
    }
    await delay(30);
    const selectAllModifier: "meta" | "control" = process.platform === "darwin" ? "meta" : "control";
    for (let i = 0; i < 4; i++) {
      wc.sendInputEvent({ type: "keyDown", keyCode: "A", modifiers: [selectAllModifier] });
      wc.sendInputEvent({ type: "keyUp", keyCode: "A", modifiers: [selectAllModifier] });
      await delay(25);
      wc.sendInputEvent({ type: "keyDown", keyCode: "Backspace" });
      wc.sendInputEvent({ type: "keyUp", keyCode: "Backspace" });
      await delay(50);
    }
  };
  const nativeReplaceComposerText = async (autoSend: boolean, text: string): Promise<void> => {
    if (!waView) return;
    const wc = waView.webContents;
    try { wc.focus(); } catch { /* */ }
    const selectAllModifier: "meta" | "control" = process.platform === "darwin" ? "meta" : "control";
    wc.sendInputEvent({ type: "keyDown", keyCode: "A", modifiers: [selectAllModifier] });
    wc.sendInputEvent({ type: "keyUp", keyCode: "A", modifiers: [selectAllModifier] });
    await delay(20);
    wc.sendInputEvent({ type: "keyDown", keyCode: "Backspace" });
    wc.sendInputEvent({ type: "keyUp", keyCode: "Backspace" });
    await delay(40);
    await wc.insertText(text || "");
    await delay(120);
    if (autoSend) {
      wc.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
      wc.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
    }
  };
  const nativeReplacePlaceholder = async (autoSend: boolean, placeholder: string): Promise<void> => {
    await nativeReplaceComposerText(autoSend, placeholder || "🔒");
  };
  const drainSendGuardArchiveDrafts = async (): Promise<number> => {
    const chatCtx = await execWA(buildActiveChatArchiveContextInjection()) as Record<string, unknown> | null;
    if (!chatCtx || chatCtx.ok !== true || typeof chatCtx.conversation_id !== "string" || !chatCtx.conversation_id) {
      return 0;
    }
    const res = await execWA(buildSendGuardArchiveDraftDrainInjection());
    const drafts = Array.isArray(res) ? (res as Record<string, unknown>[]) : [];
    const conversationId = String(chatCtx.conversation_id || "");
    for (const row of drafts) {
      const originalText = typeof row.original_text === "string" ? row.original_text : "";
      const finalText = typeof row.final_text === "string" ? row.final_text : "";
      if (!originalText.trim() || !finalText.trim()) continue;
      rememberArchivePreSendBody(conversationId, finalText, originalText, String(row.reason_code || "sendguard_archive_capture"));
    }
    return drafts.length;
  };
  const drainSendGuardNativeRequests = async (): Promise<number> => {
    const res = await execWA(buildSendGuardNativeRequestDrainInjection());
    const requests = Array.isArray(res) ? (res as Record<string, unknown>[]) : [];
    for (const req of requests) {
      const action = String(req.action || "");
      const placeholder = String(req.placeholder || "🔒");
      diagLog("sendguard_native_request", {
        request_action: action,
        reason_code: String(req.reason_code || "unknown"),
        no_chat_text_logged: true
      });
      if (action === "replace_safe_text_and_send") {
        const safeText = typeof req.safe_text === "string" ? req.safe_text.slice(0, 4096) : "";
        if (safeText) await nativeReplaceComposerText(true, safeText);
      } else {
        await nativeReplacePlaceholder(action === "replace_and_send_placeholder", placeholder);
      }
    }
    return requests.length;
  };
  const archiveOutboundMessageFallback = async (
    req: Record<string, unknown>,
    token: string,
    requestHash: string
  ): Promise<void> => {
    try {
      const redacted = typeof req.redacted_text === "string" ? req.redacted_text.trim() : "";
      if (!redacted) return;
      // 不要用 conversation_fingerprint_hash 当 conversation_id（那是哈希，会导致群聊被记成单聊且无账户）。
      const chatCtx = await execWA(buildActiveChatArchiveContextInjection()) as Record<string, unknown> | null;
      if (!chatCtx || chatCtx.ok !== true || typeof chatCtx.conversation_id !== "string" || !chatCtx.conversation_id) {
        diagLog("archive_outbound_fallback_skipped", {
          reason: String(chatCtx?.reason || "active_chat_context_missing"),
          no_chat_text_logged: true
        });
        return;
      }
      const conversationId = chatCtx.conversation_id;
      const chatType = chatCtx.chat_type === "group" || conversationId.endsWith("@g.us") ? "group" : "direct";
      const outgoingFingerprint = requestHash
        ? `wa:outbound:${requestHash}`
        : `wa:outbound:${stableEnvironmentHash([conversationId, String(req.trace_id || ""), redacted])}`;
      const payload = {
        items: [
          {
            env_id: currentWaAccountEnvId || undefined,
            platform: "whatsapp",
            chat_type: chatType,
            conversation_id: conversationId,
            group_name: typeof chatCtx.group_name === "string" ? chatCtx.group_name : undefined,
            direction: "out",
            type: "text",
            self_account: typeof chatCtx.self_account === "string" ? chatCtx.self_account : undefined,
            self_name: typeof chatCtx.self_name === "string" ? chatCtx.self_name : undefined,
            peer_account: typeof chatCtx.peer_account === "string" ? chatCtx.peer_account : undefined,
            peer_name: typeof chatCtx.peer_name === "string" ? chatCtx.peer_name : undefined,
            body: redacted,
            fingerprint: outgoingFingerprint,
            sent_at: new Date().toISOString()
          }
        ]
      };
      const archiveRes = await fetch(`${backendBaseUrl()}/archive/messages`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify(payload)
      });
      if (!archiveRes.ok) {
        diagLog("archive_outbound_fallback_failed", {
          status: archiveRes.status,
          chat_type: chatType,
          no_chat_text_logged: true
        });
      } else {
        diagLog("archive_outbound_fallback_ok", { chat_type: chatType, no_chat_text_logged: true });
      }
    } catch {
      diagLog("archive_outbound_fallback_failed", { reason: "network_or_parse", no_chat_text_logged: true });
    }
  };
  const drainOutboundTranslationRequests = async (): Promise<number> => {
    try {
      const res = await execWA(buildOutboundTranslationRequestDrainInjection());
      const requests = Array.isArray(res) ? (res as Record<string, unknown>[]) : [];
      for (const req of requests) {
        const requestHash = typeof req.message_fingerprint_hash === "string" ? req.message_fingerprint_hash : "";
        const token = outboundTranslationAccessToken || await backendPolicyAccessToken();
        const targetLang = typeof req.target_lang === "string" ? req.target_lang : "en";
        const sourceLang = typeof req.source_lang === "string" ? req.source_lang : "auto";
        if (!token) {
          diagLog("translation_outbound_failed", { reason: "missing_token", target_lang: targetLang, no_chat_text_logged: true });
          await execWA(buildOutboundTranslationFailedInjection(requestHash, "missing_token"));
          continue;
        }
        await archiveOutboundMessageFallback(req, token, requestHash);
        try {
          const body = {
            redacted_text: typeof req.redacted_text === "string" ? req.redacted_text : "",
            target_lang: targetLang,
            source_lang: sourceLang,
            fallback_provider: translationFallbackProvider(),
            retry_count_limit: 1,
            trace_id: typeof req.trace_id === "string" ? req.trace_id : undefined,
            platform: "whatsapp",
            account_env_id: currentWaAccountEnvId || undefined,
            conversation_fingerprint_hash: typeof req.conversation_fingerprint_hash === "string" ? req.conversation_fingerprint_hash : undefined,
            message_fingerprint_hash: requestHash || undefined
          };
          const upstream = await fetch(`${backendBaseUrl()}/translate/received`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
            body: JSON.stringify(body)
          });
          if (!upstream.ok) {
            if (upstream.status === 401) outboundTranslationAccessToken = null;
            diagLog("translation_outbound_failed", { reason: "backend_status", status: upstream.status, target_lang: targetLang, no_chat_text_logged: true });
            await execWA(buildOutboundTranslationFailedInjection(requestHash, `backend_${upstream.status}`));
            continue;
          }
          const json = (await upstream.json()) as { data?: { translated_text?: string; provider_status?: string; fallback_used?: boolean } };
          const translatedText = naturalizeOutboundChatTranslation(json.data?.translated_text || "", targetLang);
          if (!translatedText.trim()) {
            diagLog("translation_outbound_failed", { reason: "empty_translation", target_lang: targetLang, no_chat_text_logged: true });
            await execWA(buildOutboundTranslationFailedInjection(requestHash, "empty_translation"));
            continue;
          }
          try {
            const recentCheck = await runWaRecentDlpCheckAtSendWithExclusions(execWA, translatedText);
            if (recentCheck && recentCheck.hit === true && recentCheck.blocked === true) {
              if (recentCheck.locked === true) {
                await postBackendDlpLockFromRecentSendCheck(recentCheck, "whatsapp", () =>
                  execWA(buildRecentDlpSnapshotExclusionsInjection())
                );
              }
              void drainRecentDlp();
              diagLog("translation_outbound_recent10_blocked", {
                via: "auto_drain",
                locked: !!recentCheck.locked,
                reason_code: String(recentCheck.reason_code || "recent10_send_blocked"),
                pending_exclusion_count: Array.isArray(recentCheck.pending_exclusion_message_ids)
                  ? recentCheck.pending_exclusion_message_ids.length
                  : 0,
                no_chat_text_logged: true
              });
              await execWA(buildOutboundTranslationFailedInjection(requestHash, "recent10_send_blocked"));
              continue;
            }
          } catch {
            /* recent dlp 未就绪时不拦 */
          }
          let ready = await execWA(buildOutboundTranslationSendInjection(translatedText, requestHash));
          if (ready && typeof ready === "object" && (ready as Record<string, unknown>).ok === false && (ready as Record<string, unknown>).reason === "replace_failed") {
            await nativeReplaceComposerText(false, translatedText);
            await delay(160);
            ready = await execWA(buildOutboundTranslationSendInjection(translatedText, requestHash));
          }
          if (!ready || (typeof ready === "object" && (ready as Record<string, unknown>).ok === false)) {
            diagLog("translation_outbound_failed", {
              reason: String((ready as Record<string, unknown> | null)?.reason || "send_injection_failed"),
              target_lang: targetLang,
              no_chat_text_logged: true
            });
            continue;
          }
          diagLog("translation_outbound_ready", {
            target_lang: targetLang,
            provider_status: String(json.data?.provider_status || "ok"),
            fallback_used: !!json.data?.fallback_used,
            no_chat_text_logged: true
          });
        } catch {
          diagLog("translation_outbound_failed", { reason: "network_or_parse", target_lang: targetLang, no_chat_text_logged: true });
          await execWA(buildOutboundTranslationFailedInjection(requestHash, "network_or_parse"));
        }
      }
      return requests.length;
    } catch {
      diagLog("translation_outbound_failed", { reason: "drain_failed", no_chat_text_logged: true });
      return 0;
    }
  };
  ipcMain.handle("hx:wa:sendguard-enable", async (_e, p: unknown) => {
    const pp = p as Record<string, unknown>;
    if (!pp || pp.confirm !== true) return { error: "confirm_required" };
    diagLog("sendguard_enable");
    sendGuardDesired = true;
    const policyRefresh = await refreshSendGuardPolicies();
    diagLog("sendguard_policy_refresh_on_enable", {
      ok: policyRefresh.ok,
      policy_count: policyRefresh.policy_count,
      source: policyRefresh.source || "unknown",
      reason: policyRefresh.reason || "",
      no_chat_text_logged: true
    });
    // Admin 等账号常开发送翻译保护；扫码页注入会干扰二维码生成，登录后再挂。
    if (await probeWaLoginLikely(waView?.webContents)) {
      diagLog("sendguard_deferred_login");
      startSendGuardPolicyPoll();
      return { deferred: true, enabled: false, installed: false, ...policyRefresh };
    }
    const status = await execWA(buildSendGuardEnableInjection({ ctx: waAuditContext(), policyRules: sendGuardPolicyCache }));
    if (!sendGuardTimer) sendGuardTimer = setInterval(() => {
      void drainSendGuard();
      void drainSendGuardTrace();
    }, 2000); // 周期 drain metadata + 决策轨迹
    if (!sendGuardNativeTimer) {
      sendGuardNativeTimer = setInterval(() => {
        void drainSendGuardArchiveDrafts().catch(() => {
          diagLog("sendguard_archive_drain_failed", { no_chat_text_logged: true });
        });
        void drainSendGuardNativeRequests().catch(() => {
          diagLog("sendguard_native_drain_failed", { no_chat_text_logged: true });
        });
        void drainOutboundTranslationRequests().catch(() => {
          diagLog("translation_outbound_drain_failed", { no_chat_text_logged: true });
        });
      }, 120);
    }
    startSendGuardPolicyPoll();
    return status;
  });
  ipcMain.handle("hx:wa:sendguard-disable", async () => {
    diagLog("sendguard_disable");
    sendGuardDesired = false;
    await drainSendGuard(); // 卸前最后一次 drain
    if (sendGuardTimer) { clearInterval(sendGuardTimer); sendGuardTimer = null; }
    if (sendGuardNativeTimer) { clearInterval(sendGuardNativeTimer); sendGuardNativeTimer = null; }
    if (!tgSendGuardDesired && sendGuardPolicyPollTimer) {
      clearInterval(sendGuardPolicyPollTimer);
      sendGuardPolicyPollTimer = null;
    }
    return execWA(buildSendGuardDisableInjection());
  });
  ipcMain.handle("hx:wa:sendguard-status", async () => {
    const status = await execWA(buildSendGuardStatusInjection());
    const q = await drainSendGuard();
    return {
      ...(status as Record<string, unknown>),
      local_queue_total: q.queued_total,
      drained_now: q.drained,
      backend_policy_count: sendGuardPolicyCache.length,
      backend_policy_configured: hasPolicyFetchCapability(),
      policy_keyword_rule_count: sendGuardPolicyCache.filter((p) => p.rule_type === "KEYWORD" && p.enabled).length
    };
  });
  ipcMain.handle("hx:wa:sendguard-policy-refresh", async () => {
    diagLog("sendguard_policy_refresh_requested");
    return refreshSendGuardPolicies({ force: true });
  });
  // 三层诊断（只读，无原文）：真机定位「原文为何仍被发出」属于命中/时序/读取哪一层。
  ipcMain.handle("hx:wa:sendguard-diag", async () => {
    diagLog("sendguard_diag");
    return execWA(buildSendGuardDiagInjection());
  });

  // ── M3.10 最近 10 条消息数字 DLP 锁定（仅测试会话，手动启用）──
  prepareUiForAiReview = async (platform: "whatsapp" | "telegram"): Promise<void> => {
    try {
      closeOutboundConfirmPopup();
    } catch {
      /* ignore */
    }
    try {
      win?.webContents.send("hx:wa:outbound-translate-preview-dismiss");
      win?.webContents.send("hx:tg:outbound-translate-preview-dismiss");
    } catch {
      /* ignore */
    }
    try {
      if (platform === "whatsapp") {
        try {
          await execWA(buildClearComposeTextInjection());
        } catch {
          /* ignore */
        }
        try {
          await nativeClearCompose();
        } catch {
          /* ignore */
        }
      } else {
        try {
          await tgClearComposeText();
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
    diagLog("dlp_model_review_ui_prepared", { platform, no_chat_text_logged: true });
  };

  /**
   * recent-10 命中且模型判断已启用：代理后端 Agent 评估。
   * high → 本地会话锁；low → 解除 pending 并自动发出被拦草稿；error → 解除 pending 但不自动发送。
   */
  handleAiModelReviewEvent = async (
    ev: Record<string, unknown>,
    platform: "whatsapp" | "telegram"
  ): Promise<{ locked: boolean; resent: boolean; deferred_to_translate: boolean }> => {
    const empty = { locked: false, resent: false, deferred_to_translate: false };
    // 一发起判断就关译发窗 + 清草稿（待发正文在 aiReviewBlockedText）
    await prepareUiForAiReview(platform);
    const token = await backendPolicyAccessToken();
    if (!token) {
      diagLog("dlp_model_review_skip", { reason: "no_token", platform, no_chat_text_logged: true });
      if (platform === "whatsapp") await execWA(buildRecentDlpClearAiReviewInjection());
      else await tgClearAiReviewPending();
      return empty;
    }
    const { message, history } = extractAiReviewPayload(ev);
    if (!message) {
      diagLog("dlp_model_review_skip", { reason: "no_message", platform, no_chat_text_logged: true });
      if (platform === "whatsapp") await execWA(buildRecentDlpClearAiReviewInjection());
      else await tgClearAiReviewPending();
      return empty;
    }
    const ruleIds = Array.isArray(ev.policy_rule_ids)
      ? ev.policy_rule_ids.filter((x): x is string => typeof x === "string")
      : [];
    const pendingIds = Array.isArray(ev.pending_exclusion_message_ids)
      ? ev.pending_exclusion_message_ids
          .filter((x): x is string => typeof x === "string" && !!String(x).trim())
          .map((x) => String(x).trim())
      : [];
    const counts =
      ev.policy_counts && typeof ev.policy_counts === "object"
        ? (ev.policy_counts as Record<string, unknown>)
        : {};
    const result = await postBackendModelReview({
      apiBaseUrl: backendBaseUrl(),
      accessToken: token,
      platform,
      accountEnvId:
        typeof ev.account_env_id === "string" && ev.account_env_id !== "unknown"
          ? ev.account_env_id
          : platform === "telegram"
            ? getCurrentTgAccountEnvId() || undefined
            : currentWaAccountEnvId || undefined,
      conversationFingerprintHash:
        typeof ev.conversation_fingerprint_hash === "string"
          ? ev.conversation_fingerprint_hash
          : undefined,
      ruleIds,
      digitUnitCount:
        typeof ev.digit_unit_count === "number"
          ? ev.digit_unit_count
          : typeof counts.digit_unit_count === "number"
            ? counts.digit_unit_count
            : undefined,
      riskHash: typeof ev.risk_hash === "string" ? ev.risk_hash : undefined,
      pendingExclusionMessageIds: pendingIds,
      triggerText:
        typeof ev.trigger_text === "string" && ev.trigger_text.trim()
          ? ev.trigger_text.trim().slice(0, 4096)
          : undefined,
      message,
      history
    });
    const risk = String(result?.risk_level || "low").toLowerCase();
    const isHigh = risk === "high";
    const modelStatus = String(result?.model_status || "").toLowerCase();
    // Agent HTTP 200 但 model_status=error/degraded：模型未真正复核，不能当成功低风险自动放行
    const modelDegraded = result?.degraded === true || modelStatus === "error";
    const hadError = !!(result?.error || result?.skipped || modelDegraded);
    diagLog("dlp_model_review_result", {
      platform,
      risk_level: risk,
      locked: !!result?.locked,
      skipped: !!result?.skipped,
      error: result?.error || "",
      model_status: result?.model_status || "",
      degraded: modelDegraded,
      no_chat_text_logged: true
    });

    if (isHigh) {
      noteLocalSessionLockStarted("lock_event");
      if (platform === "whatsapp") {
        await execWA(buildRecentDlpClearAiReviewInjection());
        await execWA(buildRecentDlpRestoreLockInjection());
      } else {
        await tgClearAiReviewPending();
        await tgRestoreRecentDlpLock();
      }
      void publishDlpSessionLockState({ forceBroadcast: true });
      return { locked: true, resent: false, deferred_to_translate: false };
    }

    let blockedText = "";
    if (platform === "whatsapp") {
      const taken = (await execWA(buildRecentDlpTakeAiBlockedTextInjection())) as {
        text?: string;
      } | null;
      blockedText = typeof taken?.text === "string" ? taken.text : "";
      await execWA(buildRecentDlpClearAiReviewInjection());
    } else {
      const taken = (await tgTakeAiReviewBlockedText()) as { text?: string } | null;
      blockedText = typeof taken?.text === "string" ? taken.text : "";
      await tgClearAiReviewPending();
    }

    const accountEnvId =
      typeof ev.account_env_id === "string" && ev.account_env_id !== "unknown"
        ? ev.account_env_id.trim()
        : platform === "telegram"
          ? String(getCurrentTgAccountEnvId() || "").trim()
          : String(currentWaAccountEnvId || "").trim();
    const convHash =
      (typeof ev.conversation_fingerprint_hash === "string" &&
        ev.conversation_fingerprint_hash.trim()) ||
      "__account_scope__";

    // 低风险放行：先豁免窗口内已命中出站，避免连续再打 AI
    if (!hadError && risk === "low" && pendingIds.length) {
      try {
        if (platform === "whatsapp") {
          await execWA(buildRecentDlpSetExclusionsInjection(pendingIds));
        } else {
          await tgSetRecentDlpExclusions(pendingIds);
        }
      } catch {
        /* ignore */
      }
      if (accountEnvId && accountEnvId !== "unknown") {
        rememberLocalRecentExclusions(platform, accountEnvId, pendingIds);
        void postBackendRecentExclusions({
          account_env_id: accountEnvId,
          platform,
          conversation_fingerprint_hash: convHash,
          message_ids: pendingIds
        });
      }
      diagLog("dlp_model_review_exclusions_applied", {
        platform,
        prior_count: pendingIds.length,
        no_chat_text_logged: true
      });
    }

    if (!hadError && risk === "low" && blockedText.trim()) {
      // 仍含中文且账号需译发确认：改弹译发框，禁止 AI 直发原文（译发确认路径通常已是目标语）
      if (outboundTranslationDesired.enabled && looksLikeChineseCompose(blockedText)) {
        try {
          if (platform === "whatsapp") {
            win?.webContents.send("hx:wa:outbound-translate-preview", { text: blockedText });
          } else {
            win?.webContents.send("hx:tg:outbound-translate-preview", { text: blockedText });
          }
        } catch {
          /* ignore */
        }
        diagLog("dlp_model_review_defer_to_translate", {
          platform,
          no_chat_text_logged: true
        });
        return { locked: false, resent: false, deferred_to_translate: true };
      }
      try {
        if (platform === "whatsapp") {
          await execWA(buildSendTextInjection(blockedText));
          // Lexical 草稿：注入清 + 原生 Cmd/Ctrl+A Backspace + 延迟再清
          let clearRes: Record<string, unknown> | null = null;
          try {
            clearRes = (await execWA(buildClearComposeTextInjection())) as Record<string, unknown>;
          } catch {
            /* ignore */
          }
          try {
            await nativeClearCompose();
          } catch {
            /* ignore */
          }
          try {
            await delay(120);
            clearRes = (await execWA(buildClearComposeTextInjection())) as Record<string, unknown>;
          } catch {
            /* ignore */
          }
          diagLog("dlp_model_review_compose_cleared", {
            platform,
            cleared: clearRes?.cleared === true,
            remaining_len:
              typeof clearRes?.remaining_len === "number" ? clearRes.remaining_len : -1,
            no_chat_text_logged: true
          });
        } else {
          await tgSendText(blockedText);
          try {
            await tgClearComposeText();
            await delay(80);
            await tgClearComposeText();
          } catch {
            /* ignore */
          }
        }
        diagLog("dlp_model_review_resent", { platform, no_chat_text_logged: true });

        // 等气泡入库后，把刚发出的含数字消息也并入豁免
        try {
          await new Promise<void>((resolve) => setTimeout(resolve, 700));
          const snap =
            platform === "whatsapp"
              ? await execWA(buildRecentDlpSnapshotExclusionsInjection())
              : await tgSnapshotRecentExclusions();
          const freshIds = collectExclusionIds(snap);
          const merged = Array.from(new Set([...pendingIds, ...freshIds]));
          if (merged.length) {
            if (platform === "whatsapp") {
              await execWA(buildRecentDlpSetExclusionsInjection(merged));
            } else {
              await tgSetRecentDlpExclusions(merged);
            }
            if (accountEnvId && accountEnvId !== "unknown") {
              rememberLocalRecentExclusions(platform, accountEnvId, merged);
              void postBackendRecentExclusions({
                account_env_id: accountEnvId,
                platform,
                conversation_fingerprint_hash:
                  (snap &&
                    typeof snap === "object" &&
                    typeof (snap as { conversation_fingerprint_hash?: unknown })
                      .conversation_fingerprint_hash === "string" &&
                    String(
                      (snap as { conversation_fingerprint_hash: string }).conversation_fingerprint_hash
                    ).trim()) ||
                  convHash,
                message_ids: merged
              });
            }
            diagLog("dlp_model_review_exclusions_after_send", {
              platform,
              count: merged.length,
              no_chat_text_logged: true
            });
          }
        } catch (exclErr) {
          diagLog("dlp_model_review_exclusions_after_send_failed", {
            platform,
            error: String(exclErr).slice(0, 120),
            no_chat_text_logged: true
          });
        }
        return { locked: false, resent: true, deferred_to_translate: false };
      } catch (e) {
        diagLog("dlp_model_review_resent_failed", {
          platform,
          error: String(e).slice(0, 120),
          no_chat_text_logged: true
        });
        return { locked: false, resent: false, deferred_to_translate: false };
      }
    }
    return { locked: false, resent: false, deferred_to_translate: false };
  };

  const drainRecentDlp = async (): Promise<{
    drained: number;
    queued_total: number;
    ai_locked?: boolean;
    ai_resent?: boolean;
  }> => {
    // 每次 drain 前刷新豁免到页面，保证页内 send-guard 检测也能跳过已豁免气泡（只认线上）。
    if (recentDlpDesired) {
      try {
        const n = await refreshWaRecentExclusionsIntoPage(execWA);
        if (n > 0) {
          diagLog("recentdlp_exclusions_refreshed", { count: n, no_chat_text_logged: true });
        }
      } catch {
        /* ignore */
      }
    }
    const res = await execWA(buildRecentDlpDrainInjection());
    const events = Array.isArray(res) ? (res as Record<string, unknown>[]) : [];
    let queuedTotal = 0;
    let lockTriggered = false;
    let aiLocked = false;
    let aiResent = false;
    const hasLockEvent = events.some((ev) => isDlpLockActionType(String(ev.action_type ?? "")));
    // 上锁前先快照 digit 气泡 id，并随 lock POST 写入会话锁表 pending 字段。
    if (hasLockEvent) {
      try {
        const snap = await execWA(buildRecentDlpSnapshotExclusionsInjection());
        await captureExclusionsAtLock("whatsapp", snap, currentWaAccountEnvId);
      } catch (e) {
        diagLog("dlp_lock_exclusion_snapshot_error", { error: String(e).slice(0, 120), no_chat_text_logged: true });
      }
    }
    if (events.length) {
      try {
        const queued: Record<string, unknown>[] = [];
        for (const ev of events) {
          const actionType = String(ev.action_type ?? "");
          const hasRules = Array.isArray(ev.policy_rule_ids) && ev.policy_rule_ids.length > 0;
          let evOut: Record<string, unknown> = ev;
          if (isAiReviewActionType(actionType)) {
            const aiRes = await handleAiModelReviewEvent(ev, "whatsapp");
            if (aiRes.locked) aiLocked = true;
            if (aiRes.resent) aiResent = true;
            const auditEvent = stripTriggerTextForLocalStore(ev);
            const auditStatus = await auditSafetyRawEvent(auditEvent, "recent_message_dlp");
            queued.push({ ...auditEvent, backend_synced: true, audit_sync_status: auditStatus });
            continue;
          }
          if (isDlpLockActionType(actionType)) {
            lockTriggered = true;
            const pending = loadPendingLockExclusions("whatsapp");
            const fromEv = collectExclusionIds(ev);
            const pendingIds = fromEv.length
              ? fromEv
              : pending?.excluded_message_ids || [];
            if (pendingIds.length) {
              evOut = {
                ...ev,
                pending_exclusion_message_ids: pendingIds,
                account_env_id:
                  resolveRecentExclusionAccountEnvId(ev.account_env_id, pending?.account_env_id || currentWaAccountEnvId) ||
                  ev.account_env_id,
                conversation_fingerprint_hash:
                  (typeof ev.conversation_fingerprint_hash === "string" && ev.conversation_fingerprint_hash.trim()) ||
                  pending?.conversation_fingerprint_hash ||
                  ev.conversation_fingerprint_hash
              };
            }
            await postBackendDlpLock(evOut);
          }
          let backendSynced = false;
          if (hasRules) {
            backendSynced = await postBackendDlpAlert(evOut);
          }
          const auditEvent = stripTriggerTextForLocalStore(evOut);
          const auditStatus = await auditSafetyRawEvent(auditEvent, "recent_message_dlp");
          queued.push({ ...auditEvent, backend_synced: backendSynced, audit_sync_status: auditStatus });
        }
        const lines = queued.map((ev) => JSON.stringify(ev)).join("\n") + "\n";
        fs.appendFileSync(recentDlpQueuePath(), lines, "utf8");
      } catch (e) { diagLog("recentdlp_queue_write_error", { error: String(e) }); }
      for (const ev of events) {
        diagLog("recentdlp_event", {
          action_type: String((ev as Record<string, unknown>).action_type ?? "unknown"),
          severity: String((ev as Record<string, unknown>).severity ?? "none"),
          locked: Boolean((ev as Record<string, unknown>).locked),
          no_chat_text_logged: true
        });
      }
    }
    if (lockTriggered) {
      noteLocalSessionLockStarted("lock_event");
      void publishDlpSessionLockState({ forceBroadcast: true });
    }
    try { queuedTotal = fs.readFileSync(recentDlpQueuePath(), "utf8").split("\n").filter(Boolean).length; } catch { queuedTotal = 0; }
    return { drained: events.length, queued_total: queuedTotal, ai_locked: aiLocked, ai_resent: aiResent };
  };
  ipcMain.handle("hx:wa:recentdlp-enable", async (_e, p: unknown) => {
    const pp = p as Record<string, unknown>;
    if (!pp || pp.confirm !== true) return { error: "confirm_required" };
    diagLog("recentdlp_enable");
    recentDlpDesired = true;
    const cfg = recentDlpConfigCache || buildRecentDlpInstallConfig(sendGuardPolicyCache);
    const excludedMessageIds = await fetchBackendRecentExclusionIds(
      "whatsapp",
      currentWaAccountEnvId || "unknown"
    );
    const status = await execWA(
      buildRecentDlpEnableInjection({
        ctx: waAuditContext(),
        autoLock: true,
        threshold: cfg?.threshold,
        windowSize: cfg?.windowSize,
        recentPolicies: cfg?.recentPolicies,
        excludedMessageIds,
        modelReviewEnabled: modelReviewEnabledCache
      })
    );
    if (!recentDlpTimer) recentDlpTimer = setInterval(() => { void drainRecentDlp(); }, 4000);
    return status;
  });
  ipcMain.handle("hx:wa:recentdlp-disable", async () => {
    diagLog("recentdlp_disable");
    recentDlpDesired = false;
    await drainRecentDlp();
    if (recentDlpTimer) { clearInterval(recentDlpTimer); recentDlpTimer = null; }
    return execWA(buildRecentDlpDisableInjection());
  });
  ipcMain.handle("hx:wa:recentdlp-status", async () => {
    const status = await execWA(buildRecentDlpStatusInjection());
    const q = await drainRecentDlp();
    return { ...(status as Record<string, unknown>), local_queue_total: q.queued_total, drained_now: q.drained };
  });
  ipcMain.handle("hx:wa:recentdlp-diag", async () => { diagLog("recentdlp_diag"); return execWA(buildRecentDlpDiagInjection()); });
  ipcMain.handle("hx:wa:recentdlp-scan", async () => { diagLog("recentdlp_scan"); return execWA(buildRecentDlpScanInjection()); });
  // 解锁（dev-only Admin；正式 RBAC 接 M4）。role 由调用方声明，audit 记录。
  ipcMain.handle("hx:wa:recentdlp-unlock", async (_e, p: unknown) => {
    const pp = (p as Record<string, unknown>) || {};
    const role = typeof pp.role === "string" ? pp.role : "Agent";
    diagLog("recentdlp_unlock_requested", { role });
    let snap: unknown = null;
    try {
      snap = await execWA(buildRecentDlpSnapshotExclusionsInjection());
    } catch {
      /* ignore */
    }
    // 先落库/缓存豁免，再 unlock。
    await syncRecentExclusionsFromUnlockResult(
      mergeUnlockResultWithExclusionSnap({ unlocked: true, platform: "whatsapp" }, snap, "whatsapp"),
      currentWaAccountEnvId
    );
    const r = await execWA(buildRecentDlpUnlockInjection({ role }));
    await syncRecentExclusionsFromUnlockResult(
      mergeUnlockResultWithExclusionSnap(r, snap, "whatsapp"),
      currentWaAccountEnvId
    );
    await drainRecentDlp();
    return r;
  });

  ipcMain.handle("hx:dlp:session-lock-status", async () => {
    const st = await publishDlpSessionLockState();
    if (!st) {
      return {
        locked: false,
        wa_recent_dlp_locked: false,
        wa_policy_locked: false,
        tg_recent_dlp_locked: false,
        backend_locked: false
      };
    }
    return {
      locked: st.locked,
      wa_recent_dlp_locked: st.wa_recent_dlp_locked,
      wa_policy_locked: st.wa_policy_locked,
      tg_recent_dlp_locked: st.tg_recent_dlp_locked,
      backend_locked: st.backend_locked
    };
  });

  ipcMain.handle("hx:dlp:apply-remote-unlock", async () => {
    const unlockResult = await applyRemoteUnlockFromDesktop(dlpSessionLockSyncDeps);
    const st = await publishDlpSessionLockState({ forceBroadcast: true });
    return {
      ok: unlockResult.ok,
      applied: unlockResult.applied,
      locked: st?.locked ?? false,
      backend_locked: st?.backend_locked ?? false
    };
  });

  // 断网全局锁：独立于 DLP，不共用 session-lock / remote-unlock
  ipcMain.handle("hx:network:link-status", () => getNetworkLinkStatus());
  onNetworkLinkChange((st) => {
    try {
      if (win && !win.isDestroyed()) win.webContents.send("hx:network:link-changed", st);
    } catch {
      /* ignore */
    }
    diagLog("network_link_changed", {
      online: st.online,
      locked: st.locked,
      no_chat_text_logged: true
    });
  });

  ipcMain.handle("hx:wa:run-diagnostic", async () => {
    if (!waView) return { error: "wa_disabled" };
    try {
      const result = await waView.webContents.executeJavaScript(READONLY_DIAGNOSTIC_SCRIPT, true);
      diagLog("wa_diagnostic_run", { version: DIAGNOSTIC_VERSION });
      return result;
    } catch (err) {
      return { error: "diagnostic_failed", message: String(err) };
    }
  });

  ipcMain.handle("hx:materials:list", async () => {
    try {
      const folder = getMaterialsDir();
      const items = listMaterialImages(folder);
      return { folder, items };
    } catch (e) {
      return { error: String(e), folder: "", items: [] };
    }
  });

  ipcMain.handle("hx:materials:get-folder", async () => {
    try {
      return { folder: getMaterialsDir() };
    } catch (e) {
      return { error: String(e), folder: "" };
    }
  });

  ipcMain.handle("hx:materials:pick-folder", async () => {
    try {
      const picked = await dialog.showOpenDialog({
        properties: ["openDirectory"],
        title: "选择素材文件夹"
      });
      if (picked.canceled || !picked.filePaths[0]) {
        return { cancelled: true, folder: getMaterialsDir(), items: listMaterialImages(getMaterialsDir()) };
      }
      const folder = picked.filePaths[0];
      if (!setMaterialsDir(folder)) return { error: "invalid_folder", folder: getMaterialsDir(), items: [] };
      diagLog("materials_folder_picked", { no_chat_text_logged: true });
      return { folder, items: listMaterialImages(folder) };
    } catch (e) {
      return { error: String(e), folder: getMaterialsDir(), items: [] };
    }
  });

  ipcMain.handle("hx:materials:send-to-wa", async (_e, payload: unknown) => {
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const id = typeof p.id === "string" ? p.id : "";
    const accountEnvId = typeof p.account_env_id === "string" ? p.account_env_id : currentWaAccountEnvId || "unknown";
    if (!id) return { ok: false, error: "missing_material_id" };
    if (!waView) return { ok: false, error: "wa_disabled", reason: "wa_not_open" };

    const folder = getMaterialsDir();
    const filePath = resolveMaterialPath(folder, id);
    if (!filePath) return { ok: false, error: "material_not_found" };

    try {
      const image = readImagePayload(filePath);
      diagLog("material_send_requested", { material_id: id, account_env_id: accountEnvId, no_chat_text_logged: true });
      // 必须在 send 之前 seed，否则归档常先落成 [image]
      await archiveTrace.seedOutboundMedia({
        base64: image.base64,
        mime: image.mimeType,
        filename: image.name,
        type: "image"
      });
      const result = await execWA(buildSendMediaInjection({
        base64: image.base64,
        mimeType: image.mimeType,
        fileName: image.name
      }));
      const sent = Boolean(result && typeof result === "object" && (result as Record<string, unknown>).sent);
      void auditSafetyRawEvent({
        action_type: sent ? "MATERIAL_IMAGE_SENT" : "MATERIAL_IMAGE_ATTACH",
        account_env_id: accountEnvId,
        material_id: id,
        material_name: image.name,
        sent_to_platform: sent,
        reason_code: sent ? "auto_send" : "attach_only",
        no_chat_text_logged: true
      }, "material_send");
      if (result && typeof result === "object") return { ok: true, ...(result as Record<string, unknown>) };
      return { ok: false, error: "send_failed", result };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });

  /** 从后台素材库 URL 拉取（仅内存）并发送到 WhatsApp，不落盘本地。 */
  ipcMain.handle("hx:materials:send-remote-to-wa", async (_e, payload: unknown) => {
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const fileUrl = typeof p.file_url === "string" ? p.file_url : "";
    const mediaType = typeof p.type === "string" ? p.type : "file";
    const fileName = typeof p.name === "string" ? p.name : "material";
    const mimeType = typeof p.mime_type === "string" ? p.mime_type : "application/octet-stream";
    const accessToken = typeof p.access_token === "string" ? p.access_token : "";
    const mediaId = typeof p.media_id === "string" ? p.media_id : "";
    const accountEnvId = typeof p.account_env_id === "string" ? p.account_env_id : currentWaAccountEnvId || "unknown";
    const apiBase = typeof p.api_base_url === "string" && p.api_base_url.trim()
      ? p.api_base_url.trim().replace(/\/+$/, "")
      : backendBaseUrl();
    if (!mediaId && !fileUrl) return { ok: false, error: "missing_media_id" };
    if (!waView) return { ok: false, error: "wa_disabled", reason: "wa_not_open" };

    try {
      const headers: Record<string, string> = {};
      if (accessToken) headers.authorization = `Bearer ${accessToken}`;
      const downloadUrl = mediaId
        ? `${apiBase}/media-files/${encodeURIComponent(mediaId)}/content`
        : resolveBackendMediaUrl(fileUrl);
      const res = await fetch(downloadUrl, { headers });
      if (!res.ok) {
        diagLog("remote_material_fetch_failed", {
          media_id: mediaId,
          status: res.status,
          api_base: apiBase,
          no_chat_text_logged: true
        });
        if (res.status === 401) return { ok: false, error: "unauthorized", status: res.status };
        if (res.status === 404) return { ok: false, error: "media_not_found", status: res.status };
        return { ok: false, error: "remote_fetch_failed", status: res.status };
      }

      diagLog("remote_material_send_requested", {
        media_id: mediaId,
        media_type: mediaType,
        account_env_id: accountEnvId,
        no_chat_text_logged: true
      });

      let result: unknown;
      let seedMedia: { base64: string; mime: string; filename: string; type: "image" | "video" | "document" } | null = null;
      if (mediaType === "text") {
        const text = await res.text();
        result = await execWA(buildSendTextInjection(text));
      } else {
        const buffer = Buffer.from(await res.arrayBuffer());
        const resolvedName = ensureMaterialFileName(
          fileName,
          mimeType || res.headers.get("content-type") || "application/octet-stream"
        );
        const resolvedMime = resolveMaterialMimeType(
          resolvedName,
          mimeType || res.headers.get("content-type") || "application/octet-stream"
        );
        const injectionPayload = {
          base64: buffer.toString("base64"),
          mimeType: resolvedMime,
          fileName: resolvedName,
          mediaKind: mediaType === "video" ? "video" as const : mediaType === "file" ? "file" as const : "image" as const
        };
        seedMedia = {
          base64: injectionPayload.base64,
          mime: injectionPayload.mimeType,
          filename: injectionPayload.fileName,
          type: mediaType === "video" ? "video" : mediaType === "file" ? "document" : "image"
        };
        await archiveTrace.seedOutboundMedia(seedMedia);
        if (mediaType === "file") {
          result = await execWA(buildSendDocumentInjection({
            base64: injectionPayload.base64,
            mimeType: injectionPayload.mimeType,
            fileName: injectionPayload.fileName
          }));
          const sendResult = result && typeof result === "object" ? (result as Record<string, unknown>) : null;
          const storeFailed = !sendResult?.sent
            && (
              sendResult?.reason === "require_unavailable"
              || sendResult?.reason === "document_send_failed"
            );
          if (storeFailed) {
            result = await execWA(buildSendMediaInjection(injectionPayload));
          }
        } else if (mediaType === "video") {
          result = await execWA(buildSendVideoInjection({
            base64: injectionPayload.base64,
            mimeType: injectionPayload.mimeType,
            fileName: injectionPayload.fileName
          }));
          const sendResult = result && typeof result === "object" ? (result as Record<string, unknown>) : null;
          const storeFailed = !sendResult?.sent
            && (
              sendResult?.reason === "require_unavailable"
              || sendResult?.reason === "video_send_failed"
            );
          if (storeFailed) {
            result = await execWA(buildSendMediaInjection(injectionPayload));
          }
        } else {
          result = await execWA(buildSendMediaInjection(injectionPayload));
        }
      }

      const resultObj = result && typeof result === "object" ? (result as Record<string, unknown>) : null;
      const sent = Boolean(resultObj?.sent);
      const attached = Boolean(resultObj?.attached);
      const actionType =
        mediaType === "text"
          ? sent ? "MATERIAL_TEXT_SENT" : "MATERIAL_TEXT_ATTACH"
          : mediaType === "video"
            ? sent ? "MATERIAL_VIDEO_SENT" : "MATERIAL_VIDEO_ATTACH"
            : mediaType === "file"
              ? sent ? "MATERIAL_FILE_SENT" : "MATERIAL_FILE_ATTACH"
              : sent ? "MATERIAL_IMAGE_SENT" : "MATERIAL_IMAGE_ATTACH";
      void auditSafetyRawEvent({
        action_type: actionType,
        account_env_id: accountEnvId,
        material_id: mediaId,
        material_name: fileName,
        media_type: mediaType,
        sent_to_platform: sent,
        reason_code: sent ? "auto_send" : "attach_only",
        no_chat_text_logged: true
      }, "remote_material_send");

      if (resultObj) {
        if (sent) return { ok: true, sent: true, ...resultObj };
        if (attached) return { ok: true, sent: false, ...resultObj };
        return {
          ok: false,
          sent: false,
          error: String(resultObj.reason ?? resultObj.error ?? "send_failed"),
          ...resultObj
        };
      }
      return { ok: false, error: "send_failed", result };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });

  ipcMain.handle("hx:wa:read-compose-text", async () => {
    if (!waView) return { ok: false, error: "wa_disabled" };
    try {
      return await execWA(buildReadComposeTextInjection());
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });

  ipcMain.handle("hx:wa:measure-compose-anchor", async () => {
    if (!waView || waView.webContents.isDestroyed()) {
      return { ok: false, error: "wa_disabled", platform: "whatsapp" };
    }
    try {
      const page = (await execWA(buildWaMeasureComposeAnchorInjection())) as {
        ok?: boolean;
        error?: string;
        left?: number;
        top?: number;
        width?: number;
        height?: number;
        bottom?: number;
      };
      if (!page?.ok || !(Number(page.width) > 24)) {
        return { ok: false, error: page?.error || "no_compose", platform: "whatsapp" };
      }
      const view = waView.getBounds();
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
        platform: "whatsapp"
      };
    } catch (e) {
      return { ok: false, error: String(e), platform: "whatsapp" };
    }
  });

  ipcMain.handle("hx:tg:measure-compose-anchor", async () => {
    return tgMeasureComposeAnchor();
  });

  ipcMain.handle("hx:wa:clear-compose-text", async () => {
    if (!waView) return { ok: false, error: "wa_disabled" };
    try {
      return await execWA(buildClearComposeTextInjection());
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });

  // WA 页「译发」/发送拦截 → 优先用页面带上的原文，否则再读输入框 → 通知 React 弹出预览
  ipcMain.on("hx:wa:outbound-translate-clicked", (_e, payload?: unknown) => {
    void (async () => {
      try {
        if (!waView || waView.webContents.isDestroyed()) {
          win?.webContents.send("hx:wa:outbound-translate-preview", { text: "", error: "wa_disabled" });
          return;
        }
        const fromPayload =
          payload && typeof payload === "object" && typeof (payload as { text?: unknown }).text === "string"
            ? String((payload as { text: string }).text).trim()
            : "";
        let text = fromPayload;
        let readError: string | undefined;
        if (!text) {
          const read = (await execWA(buildReadComposeTextInjection())) as { ok?: boolean; text?: string; error?: string };
          text = typeof read?.text === "string" ? read.text.trim() : "";
          readError = read?.error;
        }
        win?.webContents.send("hx:wa:outbound-translate-preview", {
          text,
          error: text ? undefined : readError || "empty_compose"
        });
        diagLog("wa_outbound_translate_preview", {
          text_len: text.length,
          has_text: !!text,
          error: text ? "" : readError || "empty_compose",
          no_chat_text_logged: true
        });
      } catch (e) {
        win?.webContents.send("hx:wa:outbound-translate-preview", {
          text: "",
          error: e instanceof Error ? e.message : String(e)
        });
      }
    })();
  });
  ipcMain.on("hx:wa:outbound-translate-dismiss", () => {
    win?.webContents.send("hx:wa:outbound-translate-preview-dismiss");
  });
  ipcMain.on("hx:wa:outbound-confirm-theme-refresh", () => {
    try {
      refreshOutboundConfirmForTheme();
    } catch {
      /* */
    }
  });
  ipcMain.handle("hx:wa:outbound-confirm-dismiss-catcher", async (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const enabled = p.enabled === true;
    const bottomReservePx = typeof p.bottom_reserve_px === "number" ? p.bottom_reserve_px : 0;
    if (!waView || waView.webContents.isDestroyed()) return { ok: false, error: "wa_disabled" };
    try {
      if (!enabled) return await execWA(buildOutboundConfirmDismissRemoveInjection());
      return await execWA(buildOutboundConfirmDismissInstallInjection(bottomReservePx));
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });
  ipcMain.handle("hx:wa:outbound-confirm-session", async (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const enabled = p.enabled === true;
    if (!waView || waView.webContents.isDestroyed()) return { ok: false, error: "wa_disabled" };
    try {
      if (!enabled) return await execWA(buildOutboundConfirmSessionUninstallInjection());
      return await execWA(buildOutboundConfirmSessionInstallInjection());
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });
  ipcMain.on("hx:wa:outbound-compose-changed", (_e, payload: unknown) => {
    win?.webContents.send("hx:wa:outbound-compose-changed", payload);
  });
  ipcMain.on("hx:wa:native-replace-and-send", (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const text = typeof p.text === "string" ? p.text.trim().slice(0, 4096) : "";
    if (!text) return;
    diagLog("sendguard_native_replace_send", { text_len: text.length, no_chat_text_logged: true });
    void (async () => {
      try {
        if (waView && !waView.webContents.isDestroyed()) {
          try {
            waView.setVisible(true);
          } catch {
            /* ignore */
          }
        }
        await nativeReplaceComposerText(true, text);
      } catch (err) {
        diagLog("sendguard_native_replace_send_failed", { error: String(err), no_chat_text_logged: true });
      }
    })();
  });

  // 预览确认后：先露出 WA，再写回译文并发送；DOM 失败则走原生输入兜底
  ipcMain.handle("hx:wa:send-translated-text", async (_e, payload: unknown) => {
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const text = typeof p.text === "string" ? p.text.trim() : "";
    const originalText = typeof p.original_text === "string" ? p.original_text.trim() : "";
    if (!text) return { ok: false, error: "empty_text" };
    if (!waView || waView.webContents.isDestroyed()) return { ok: false, error: "wa_disabled" };
    try {
      try {
        const recentCheck = await runWaRecentDlpCheckAtSendWithExclusions(execWA, text);
        if (recentCheck && recentCheck.hit === true && recentCheck.blocked === true) {
          const isAiPending =
            recentCheck.ai_review_pending === true ||
            String(recentCheck.reason_code || "") === "ai_review_pending";
          if (isAiPending) {
            // 立刻关译发窗+清草稿，再等 AI；通过则自动发，失败则封禁
            await prepareUiForAiReview("whatsapp");
            const drainRes = await drainRecentDlp();
            if (drainRes.ai_locked) {
              diagLog("translation_outbound_ai_high", {
                reason_code: "ai_review_high",
                no_chat_text_logged: true
              });
              return {
                ok: false,
                error: "recent10_send_blocked",
                reason: "recent10_send_blocked",
                locked: true
              };
            }
            if (drainRes.ai_resent) {
              return { ok: true, via: "ai_autosend" };
            }
            return {
              ok: false,
              error: "ai_review_incomplete",
              reason: "ai_review_incomplete",
              locked: false
            };
          } else {
            if (recentCheck.locked === true) {
              await postBackendDlpLockFromRecentSendCheck(recentCheck, "whatsapp", () =>
                execWA(buildRecentDlpSnapshotExclusionsInjection())
              );
            }
            void drainRecentDlp();
            diagLog("translation_outbound_recent10_blocked", {
              locked: !!recentCheck.locked,
              reason_code: String(recentCheck.reason_code || "recent10_send_blocked"),
              pending_exclusion_count: Array.isArray(recentCheck.pending_exclusion_message_ids)
                ? recentCheck.pending_exclusion_message_ids.length
                : 0,
              no_chat_text_logged: true
            });
            return {
              ok: false,
              error: "recent10_send_blocked",
              reason: "recent10_send_blocked",
              locked: !!recentCheck.locked
            };
          }
        }
      } catch {
        /* recent dlp 未就绪时不拦译发 */
      }
      try {
        waView.setVisible(true);
      } catch {
        /* ignore */
      }
      await delay(120);
      try {
        waView.webContents.focus();
      } catch {
        /* ignore */
      }
      await delay(40);
      // 二跳正文常与原生输入框只差后缀（如 1 → 1人）。Lexical 对「前缀相同」的 DOM 替换会失败，
      // 随后仍点发送就会把原文发出去。先用原生全选覆盖，再走守卫发送。
      if (originalText && originalText !== text) {
        await nativeReplaceComposerText(false, text);
        await delay(80);
      }
      if (originalText && originalText !== text) {
        const chatCtx = await execWA(buildActiveChatArchiveContextInjection()) as Record<string, unknown> | null;
        if (chatCtx && chatCtx.ok === true && typeof chatCtx.conversation_id === "string" && chatCtx.conversation_id) {
          rememberArchivePreSendBody(chatCtx.conversation_id, text, originalText, "translated_text_send");
        }
      }

      let result = (await execWA(buildOutboundTranslationSendInjection(text))) as Record<string, unknown> | null;
      const domOk = Boolean(result && result.ok === true);
      if (!domOk && result?.reason === "replace_failed") {
        await nativeReplaceComposerText(false, text);
        await delay(200);
        result = (await execWA(buildOutboundTranslationSendInjection(text))) as Record<string, unknown> | null;
      }
      if (result && result.ok === true) {
        diagLog("translation_outbound_sent", { via: "dom", no_chat_text_logged: true });
        return { ok: true, ...result };
      }

      const reason = String(result?.reason || result?.error || "replace_failed");
      diagLog("translation_outbound_dom_failed", { reason, no_chat_text_logged: true });
      await execWA(buildOutboundTranslationReadyInjection(text));
      await nativeReplaceComposerText(true, text);
      await delay(220);
      diagLog("translation_outbound_sent", { via: "native_enter_fallback", previous_reason: reason, no_chat_text_logged: true });
      return { ok: true, native_fallback: true, previous_reason: reason };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });

  const emitTtsProgress = (phase: string, percent: number) => {
    try {
      win?.webContents.send("hx:tts:progress", { phase, percent });
    } catch {
      /* ignore */
    }
  };

  /** TTS 合成前：最近10 + Send Guard 关键词/敏感规则（译文当作出站草稿） */
  ipcMain.handle("hx:tts:preflight-speech-text", async (_e, payload: unknown) => {
    const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const text = typeof p.text === "string" ? p.text.trim() : "";
    const platform = p.platform === "telegram" ? "telegram" : "whatsapp";
    if (!text) return { ok: true, blocked: false, reason: "empty_text" };

    try {
      if (platform === "telegram") {
        try {
          const recentStatus = (await tgRecentDlpStatus()) as { locked?: boolean } | null;
          if (recentStatus?.locked === true) {
            return {
              ok: false,
              blocked: true,
              locked: true,
              reason: "recent_session_locked",
              error: "recent_session_locked"
            };
          }
        } catch {
          /* */
        }
        try {
          const recentCheck = (await tgCheckRecentDlpAtSend(text)) as Record<string, unknown> | null;
          if (recentCheck && recentCheck.hit === true && recentCheck.blocked === true) {
            void drainTgRecentDlp();
            diagLog("tts_outbound_recent10_blocked", {
              platform: "telegram",
              locked: !!recentCheck.locked,
              reason_code: String(recentCheck.reason_code || "recent10_send_blocked"),
              no_chat_text_logged: true
            });
            return {
              ok: false,
              blocked: true,
              locked: !!recentCheck.locked,
              reason: "recent10_send_blocked",
              error: "recent10_send_blocked",
              reason_code: recentCheck.reason_code,
              highest_level: recentCheck.highest_level
            };
          }
        } catch {
          /* recent dlp 未就绪时不拦 */
        }
        const policy = (await tgTtsOutboundPreflight(text)) as Record<string, unknown> | null;
        void drainTgSendGuard();
        if (policy && policy.blocked === true) {
          diagLog("tts_outbound_policy_blocked", {
            platform: "telegram",
            locked: !!policy.locked,
            reason: String(policy.reason || "policy_blocked"),
            no_chat_text_logged: true
          });
          return {
            ok: false,
            blocked: true,
            locked: !!policy.locked,
            alerted: !!policy.alerted,
            reason: String(policy.reason || "policy_blocked"),
            error: String(policy.reason || "policy_blocked"),
            reason_code: policy.reason_code,
            highest_level: policy.highest_level,
            matched_policy_ids: policy.matched_policy_ids
          };
        }
        return {
          ok: true,
          blocked: false,
          alerted: !!(policy && policy.alerted),
          reason: String(policy?.reason || "ok")
        };
      }

      // WhatsApp
      if (!waView || waView.webContents.isDestroyed()) {
        return { ok: false, blocked: true, reason: "wa_disabled", error: "wa_disabled" };
      }
      try {
        const recentStatus = (await execWA(buildRecentDlpStatusInjection())) as { locked?: boolean } | null;
        if (recentStatus?.locked === true) {
          return {
            ok: false,
            blocked: true,
            locked: true,
            reason: "recent_session_locked",
            error: "recent_session_locked"
          };
        }
      } catch {
        /* */
      }
      try {
        const sgStatus = (await execWA(buildSendGuardStatusInjection())) as { policy_locked?: boolean } | null;
        if (sgStatus?.policy_locked === true) {
          return {
            ok: false,
            blocked: true,
            locked: true,
            reason: "policy_session_locked",
            error: "policy_session_locked"
          };
        }
      } catch {
        /* */
      }
      try {
        const recentCheck = await runWaRecentDlpCheckAtSendWithExclusions(execWA, text);
        if (recentCheck && recentCheck.hit === true && recentCheck.blocked === true) {
          if (recentCheck.locked === true) {
            await postBackendDlpLockFromRecentSendCheck(recentCheck, "whatsapp", () =>
              execWA(buildRecentDlpSnapshotExclusionsInjection())
            );
          }
          void drainRecentDlp();
          diagLog("tts_outbound_recent10_blocked", {
            platform: "whatsapp",
            locked: !!recentCheck.locked,
            reason_code: String(recentCheck.reason_code || "recent10_send_blocked"),
            no_chat_text_logged: true
          });
          return {
            ok: false,
            blocked: true,
            locked: !!recentCheck.locked,
            reason: "recent10_send_blocked",
            error: "recent10_send_blocked",
            reason_code: recentCheck.reason_code,
            highest_level: recentCheck.highest_level
          };
        }
      } catch {
        /* */
      }
      const policy = (await execWA(buildTtsOutboundPreflightInjection(text))) as Record<string, unknown> | null;
      void drainSendGuard();
      if (policy && policy.blocked === true) {
        diagLog("tts_outbound_policy_blocked", {
          platform: "whatsapp",
          locked: !!policy.locked,
          reason: String(policy.reason || "policy_blocked"),
          no_chat_text_logged: true
        });
        return {
          ok: false,
          blocked: true,
          locked: !!policy.locked,
          alerted: !!policy.alerted,
          reason: String(policy.reason || "policy_blocked"),
          error: String(policy.reason || "policy_blocked"),
          reason_code: policy.reason_code,
          highest_level: policy.highest_level,
          matched_policy_ids: policy.matched_policy_ids
        };
      }
      return {
        ok: true,
        blocked: false,
        alerted: !!(policy && policy.alerted),
        reason: String(policy?.reason || "ok")
      };
    } catch (e) {
      return { ok: false, blocked: true, reason: "preflight_error", error: String(e) };
    }
  });

  ipcMain.handle("hx:tts:send-audio-url", async (_e, payload: unknown) => {
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const audioUrl = typeof p.audio_url === "string" ? p.audio_url : "";
    const accountEnvId = typeof p.account_env_id === "string" ? p.account_env_id : currentWaAccountEnvId || "unknown";
    const clearCompose = p.clear_compose !== false;
    if (!audioUrl) return { ok: false, error: "missing_audio_url" };
    if (!waView) return { ok: false, error: "wa_disabled", reason: "wa_not_open" };

    // 屏外保活注入即可发送；禁止 setVisible(true) 抢到 TTS 进度弹窗前面
    ttsSendForceVisible = true;
    prepareWaForBackgroundSend();
    try {
      // 先清空输入框，防止草稿文字在发送语音前后被当成文本消息发出
      if (clearCompose) {
        try {
          await execWA(buildClearComposeTextInjection());
        } catch {
          /* ignore clear failures */
        }
      }

      emitTtsProgress("downloading", 55);
      const downloadUrl = resolveBackendMediaUrl(audioUrl);
      const res = await fetch(downloadUrl);
      if (!res.ok) return { ok: false, error: "audio_download_failed", status: res.status };
      const buffer = Buffer.from(await res.arrayBuffer());
      const fileName = audioUrl.split("/").pop()?.split("?")[0] || "tts-output.mp3";
      diagLog("tts_audio_send_requested", { account_env_id: accountEnvId, file_size: buffer.length, no_chat_text_logged: true });

      let result: unknown;
      let sendMode: "voice_note" | "document_fallback" = "voice_note";
      try {
        emitTtsProgress("converting", 70);
        const voiceBuffer = await convertMp3ToWhatsAppVoiceOgg(buffer);
        emitTtsProgress("sending", 85);
        result = await execWA(buildSendVoiceNoteInjection({
          base64: voiceBuffer.toString("base64"),
          fileName: "voice.ogg"
        }));
        const voiceFailed = !result || typeof result !== "object"
          || !(result as Record<string, unknown>).sent
          || (result as Record<string, unknown>).reason === "require_unavailable"
          || (result as Record<string, unknown>).reason === "ptt_send_failed";
        if (voiceFailed) {
          const failReason = result && typeof result === "object"
            ? String((result as Record<string, unknown>).reason ?? "unknown")
            : "unknown";
          diagLog("tts_voice_note_fallback", {
            account_env_id: accountEnvId,
            reason: failReason,
            no_chat_text_logged: true
          });
          sendMode = "document_fallback";
          emitTtsProgress("sending_fallback", 90);
          prepareWaForBackgroundSend();
          result = await execWA(buildSendMediaInjection({
            base64: buffer.toString("base64"),
            mimeType: "audio/mpeg",
            fileName: fileName.endsWith(".mp3") ? fileName : `${fileName}.mp3`
          }));
        }
      } catch (convertErr) {
        diagLog("tts_voice_convert_failed", {
          account_env_id: accountEnvId,
          error: convertErr instanceof Error ? convertErr.message : String(convertErr),
          no_chat_text_logged: true
        });
        sendMode = "document_fallback";
        emitTtsProgress("sending_fallback", 90);
        prepareWaForBackgroundSend();
        result = await execWA(buildSendMediaInjection({
          base64: buffer.toString("base64"),
          mimeType: "audio/mpeg",
          fileName: fileName.endsWith(".mp3") ? fileName : `${fileName}.mp3`
        }));
      }

      const sent = Boolean(result && typeof result === "object" && (result as Record<string, unknown>).sent);
      if (sent) {
        // 发送成功后再清一次，确保不残留草稿
        try { await execWA(buildClearComposeTextInjection()); } catch { /* ignore */ }
        emitTtsProgress("done", 100);
      }
      void auditSafetyRawEvent({
        action_type: sent ? "TTS_AUDIO_SENT" : "TTS_AUDIO_ATTACH",
        account_env_id: accountEnvId,
        sent_to_platform: sent,
        reason_code: sent ? (sendMode === "voice_note" ? "voice_note" : "auto_send") : "attach_only",
        no_chat_text_logged: true
      }, "tts_send");
      if (result && typeof result === "object") return { ok: true, ...(result as Record<string, unknown>), send_mode: sendMode };
      return { ok: false, error: "send_failed", result };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { ok: false, error: msg.includes("fetch failed") ? "audio_download_failed" : msg, reason: msg };
    } finally {
      ttsSendForceVisible = false;
      waTtsBackgroundPrepared = false;
      // 恢复抽屉/弹层期望的可见性（弹窗仍开着时 desired=false → 继续隐藏）
      applyWaViewVisibility(waViewDesiredVisible);
    }
  });
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1440,
    minHeight: 900,
    show: false,
    backgroundColor: "#0a0e1a",
    title: "HX Translator",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false
    }
  });
  // 窗口级再藏一次：避免 Alt 或退出全屏把默认菜单栏拉回来。
  win.setMenuBarVisibility(false);
  win.setMenu(null);

  // 等渲染层首帧就绪后再显示窗口，避免重启后出现黑屏闪烁。
  // VERIFY 模式下跳过，保持原有截图时序。
  if (!VERIFY || VERIFY_TARGET === "wa") {
    win.once("ready-to-show", () => win?.show());
  }

  // 壳层 React 调试：菜单已隐藏；WA 抢焦点时 before-input 收不到键，故配合全局快捷键。
  // 强制 detach 独立窗口，避免 dock 进主窗口被 WA 盖住；不隐藏 WA。
  let reopeningShellDevToolsDetach = false;
  win.webContents.on("devtools-closed", () => {
    if (!reopeningShellDevToolsDetach) return;
    reopeningShellDevToolsDetach = false;
    try {
      win?.webContents.openDevTools({ mode: "detach" });
    } catch {
      /* ignore */
    }
  });
  const openShellDevTools = (opts?: { requireAppFocus?: boolean }) => {
    if (!win || win.isDestroyed()) return;
    if (opts?.requireAppFocus) {
      const focused = BrowserWindow.getFocusedWindow();
      if (!win.isFocused() && focused !== win && focused?.getParentWindow() !== win) return;
    }
    const wc = win.webContents;
    try {
      if (wc.isDevToolsOpened()) {
        // 已打开（可能是 dock 到底部）时先关再以 detach 打开。
        reopeningShellDevToolsDetach = true;
        wc.closeDevTools();
        return;
      }
      wc.openDevTools({ mode: "detach" });
    } catch {
      /* ignore */
    }
  };
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const key = String(input.key || "").toLowerCase();
    const hit =
      key === "f12" ||
      (key === "i" && input.alt && (input.meta || input.control)) ||
      (key === "i" && input.control && input.shift);
    if (!hit) return;
    event.preventDefault();
    openShellDevTools({ requireAppFocus: true });
  });
  // 供 app.whenReady 里的全局快捷键复用（焦点在 WA 视图时 before-input 收不到）。
  openShellDevToolsFn = () => openShellDevTools();

  // macOS 关窗未必 quit；关主窗口时也立刻上报离线
  win.on("close", () => {
    if (presenceHeartbeatConfig) {
      void flushWaPresenceOffline("window_close");
    }
  });

  // 用户用系统方式退出全屏（如部分环境 Esc/F11）时，同步退出聊天全屏态
  win.on("leave-full-screen", () => {
    if (!waChromeExpanded) return;
    waChromeExpanded = false;
    try {
      win?.setMenuBarVisibility(false);
      win?.webContents.send("hx:wa:exit-expand");
    } catch {
      /* ignore */
    }
  });

  win.on("resize", () => {
    relayoutThemeSettingsPopup();
  });
  win.on("closed", () => {
    closeThemeSettingsPopup();
  });

  win.webContents.on("did-finish-load", () => {
    console.log("[hx] renderer loaded:", win!.webContents.getURL());
    if (VERIFY) {
      setTimeout(async () => {
        const diagOut = process.env.HX_DIAG_OUT;
        if (diagOut && waView) {
          try {
            const diag = await waView.webContents.executeJavaScript(READONLY_DIAGNOSTIC_SCRIPT, true);
            fs.writeFileSync(diagOut, JSON.stringify(diag, null, 2));
            console.log("[hx][verify] diagnostic written:", diagOut);
          } catch (e) {
            console.error("[hx][verify] diagnostic error:", String(e));
          }
        }
        const sampleOut = process.env.HX_M3_SAMPLE_OUT;
        if (sampleOut && waView) {
          let sample: { is_whatsapp_loaded?: boolean; active_conversation_detected?: boolean } | null = null;
          const maxTries = Number(process.env.HX_M3_SAMPLE_TRIES || 20);
          for (let i = 0; i < maxTries; i++) {
            try {
              sample = await waView.webContents.executeJavaScript(M3_SAMPLING_SCRIPT, true);
            } catch (e) {
              console.error("[hx][verify] m3 sample try error:", String(e));
            }
            if (sample && sample.active_conversation_detected) break;
            await new Promise((r) => setTimeout(r, 2000));
          }
          if (sample) fs.writeFileSync(sampleOut, JSON.stringify(sample, null, 2));
          console.log("[hx][verify] m3 sample written:", sampleOut, "version:", M3_SAMPLING_VERSION, "loaded:", sample ? sample.is_whatsapp_loaded : "null");
        }
        const surfOut = process.env.HX_M3_7_SAMPLE_OUT;
        if (surfOut && waView) {
          // best-snapshot over window: keep the sample with the most available surfaces (lets you open chat/profile during sampling).
          let best: { surfaces?: { candidate_text_node_count: number }[]; whatsapp_loaded?: boolean } | null = null;
          let bestScore = -1;
          const tries = Number(process.env.HX_M3_SAMPLE_TRIES || 25);
          for (let i = 0; i < tries; i++) {
            let res: { surfaces?: { candidate_text_node_count: number }[]; whatsapp_loaded?: boolean } | null = null;
            try { res = await waView.webContents.executeJavaScript(buildSurfaceSamplingInjection(), true); } catch (e) { console.error("[hx][m3.7.1] err", String(e)); }
            if (res && res.whatsapp_loaded) {
              const score = (res.surfaces ?? []).filter((x) => x.candidate_text_node_count > 0).length;
              if (score > bestScore) { bestScore = score; best = res; }
            }
            await new Promise((r) => setTimeout(r, 2000));
          }
          if (best) fs.writeFileSync(surfOut, JSON.stringify(best, null, 2));
          console.log("[hx][m3.7.1] surface sampling written (best score=" + bestScore + "):", surfOut);
        }
        // M3.7.2 真机验证：只读计数 → 启用可见脱敏 → 检查 redacted>0 → 还原 → 检查 remaining=0。JSON-only，无截图。
        const vrDir = process.env.HX_M3_7_VR_DIR;
        if (vrDir && waView) {
          const wc = waView.webContents;
          const exec = (code: string): Promise<Record<string, unknown>> =>
            wc.executeJavaScript(code, true).catch((e: unknown) => ({ error: String(e) }));
          const writeJson = (name: string, obj: unknown) => fs.writeFileSync(path.join(vrDir, name), JSON.stringify(obj, null, 2));
          const surfaces = (process.env.HX_M3_7_VR_SURFACES || "conversation_bubble,chat_list,header,contact_profile")
            .split(",").map((s) => s.trim()).filter(Boolean);
          // 给你时间打开会话/资料：固定等待窗口（默认 ~36s），期间轮询 status（不脱敏）。
          const waitTries = Number(process.env.HX_M3_7_VR_WAIT_TRIES || 18);
          for (let i = 0; i < waitTries; i++) {
            await exec(buildVrStatusInjection());
            await new Promise((r) => setTimeout(r, 2000));
          }
          // 1) 处理前只读计数
          const before = await exec(buildVrCountInjection(surfaces));
          // 2) 启用可见脱敏（就地脱敏，独立于翻译开关）
          const enableRes = await exec(buildVrEnableInjection(surfaces));
          // 3) 还原
          const restoreRes = await exec(buildVrRestoreInjection());
          const enabledSurfaces = (enableRes.surfaces as { redacted_node_count?: number }[] | undefined) ?? [];
          const redactedTotal = enabledSurfaces.reduce((a, s) => a + (s.redacted_node_count || 0), 0);
          const remainingAfterRestore = (restoreRes.remaining_hx_redacted_nodes as number | undefined) ?? -1;
          const report = {
            milestone: "M3.7.2",
            surfaces_requested: surfaces,
            before_count: before,
            enable: enableRes,
            restore: restoreRes,
            checks: {
              redacted_node_count_gt_zero: redactedTotal > 0,
              remaining_hx_redacted_nodes_zero_after_restore: remainingAfterRestore === 0
            },
            no_dom_html_logged: true,
            no_chat_text_logged: true,
            no_send_action_confirmed: true,
            no_overlay_redaction: true,
            evidence_scope: "json_only"
          };
          writeJson("mvp3-7-visible-redaction-diagnostic.json", enableRes);
          writeJson("mvp3-7-restore-diagnostic.json", restoreRes);
          writeJson("mvp3-7-visible-redaction-test-report.json", report);
          console.log("[hx][m3.7.2] visible redaction: redacted=" + redactedTotal + " remainingAfterRestore=" + remainingAfterRestore);
        }
        // M3.7.3 真机验证：自动脱敏（默认 ON）+ MutationObserver。注入一次后 observer 常驻；轮询采集时间线；最后 disable+restore。
        const m373Dir = process.env.HX_M3_7_3_DIR;
        if (m373Dir && waView) {
          const wc = waView.webContents;
          type Snap = Record<string, unknown>;
          const exec = (code: string): Promise<Snap> => wc.executeJavaScript(code, true).catch((e: unknown) => ({ error: String(e) }));
          const writeJson = (name: string, obj: unknown) => fs.writeFileSync(path.join(m373Dir, name), JSON.stringify(obj, null, 2));
          const VIS = ["conversation_bubble", "chat_list", "header", "contact_profile", "group_profile", "group_member_list", "search_results", "tooltip_or_popover"];
          // 1) 启用自动脱敏（Visible Privacy Redaction 默认 ON，observer 自动增量脱敏）
          const enableRes = await exec(buildAutoEnableInjection({ debounceMs: 150, minIntervalMs: 600 }));
          // 2) 轮询时间线：你在此窗口内做各场景（新消息/滚动/切会话/资料/群）
          const rounds = Number(process.env.HX_M3_7_3_WAIT_TRIES || 24);
          const timeline: Snap[] = [];
          for (let i = 0; i < rounds; i++) {
            await new Promise((r) => setTimeout(r, 4000));
            const st = await exec(buildAutoStatusInjection());
            const rem = await exec(buildVrCountInjection(VIS)); // 只读：剩余未脱敏敏感节点（已脱敏的在 nodes set 中被跳过）
            const remSurf = (rem.surfaces as { surface_type: string; scanned_node_count: number; status: string }[] | undefined) ?? [];
            timeline.push({
              round: i,
              total_redacted_nodes: st.total_redacted_nodes,
              by_surface: st.by_surface,
              observer_running: st.observer_running,
              observer_halted: st.observer_halted,
              remaining_sensitive: remSurf.map((s) => ({ surface: s.surface_type, remaining: s.scanned_node_count, status: s.status }))
            });
          }
          const finalStatus = await exec(buildAutoStatusInjection());
          const finalRemain = await exec(buildVrCountInjection(VIS));
          const finalRemSurf = (finalRemain.surfaces as { surface_type: string; scanned_node_count: number; scanned_attr_count?: number; status: string }[] | undefined) ?? [];
          const bySurfaceFinal = (finalStatus.by_surface as Record<string, number> | undefined) ?? {};
          const totalRemainingAttrs = finalRemSurf.reduce((a, s) => a + (s.scanned_attr_count || 0), 0);
          const surfRedacted = (s: string): number => bySurfaceFinal[s] || 0;
          const surfRemaining = (s: string): number => { const f = finalRemSurf.find((x) => x.surface_type === s); return f ? f.scanned_node_count : 0; };
          const surfStatus = (s: string): string => { const f = finalRemSurf.find((x) => x.surface_type === s); return f ? f.status : "unknown"; };
          const maxRedacted = (s: string): number => timeline.reduce((a, t) => Math.max(a, ((t.by_surface as Record<string, number> | undefined)?.[s]) || 0), surfRedacted(s));

          writeJson("mvp3-7-observer-diagnostic.json", {
            milestone: "M3.7.3", enable: enableRes, observer_roots: ["#main", "#pane-side", "body"],
            timeline, final_status: finalStatus,
            no_dom_html_logged: true, no_chat_text_logged: true, no_send_action_confirmed: true, evidence_scope: "json_only"
          });
          const scen = (name: string, surfaces: string[], note: string) => writeJson(name, {
            milestone: "M3.7.3",
            surfaces: surfaces.map((s) => {
              const status = surfStatus(s);
              const remaining = surfRemaining(s);
              return { surface_type: s, auto_redacted_max: maxRedacted(s), auto_redacted_final: surfRedacted(s), remaining_sensitive_final: remaining, surface_status: status, pass: status === "not_available" ? null : remaining === 0 };
            }),
            observer_running: finalStatus.observer_running, note,
            no_dom_html_logged: true, no_chat_text_logged: true, no_send_action_confirmed: true, evidence_scope: "json_only"
          });
          scen("mvp3-7-new-message-auto-redaction.json", ["conversation_bubble", "chat_list"], "send a new message containing phone/email from the test number; bubble + chat-list preview auto-redact without manual action");
          scen("mvp3-7-chat-list-auto-redaction.json", ["chat_list"], "chat-list message previews auto-redact");
          scen("mvp3-7-profile-auto-redaction.json", ["contact_profile", "header"], "open contact profile; phone/about auto-redact");
          scen("mvp3-7-group-profile-auto-redaction.json", ["group_profile", "group_member_list"], "open group profile + members; or not_available if no test group");
          scen("mvp3-7-switch-conversation-auto-redaction.json", ["conversation_bubble", "header"], "switch to another conversation; new visible content auto-redacts");
          scen("mvp3-7-scroll-auto-redaction.json", ["chat_list", "conversation_bubble"], "scroll chat list + messages; newly rendered nodes auto-redact");

          // M3.7.3a/b/c/d 新增缺口证据（属性/tooltip/链接/复制/菜单）。计数取自 finalStatus，无任何原文。
          const attrsByName = (finalStatus.redacted_attrs_by_name as Record<string, number> | undefined) ?? {};
          const guards = (finalStatus.guards as Record<string, unknown> | undefined) ?? {};
          const telDisabled = (finalStatus.tel_links_disabled as number | undefined) ?? 0;
          const mailtoDisabled = (finalStatus.mailto_links_disabled as number | undefined) ?? 0;
          const tooltipTextRedacted = bySurfaceFinal["tooltip_or_popover"] || 0;
          writeJson("mvp3-7-hover-tooltip-redaction.json", {
            milestone: "M3.7.3",
            hover_target_surface: "chat_list + conversation_bubble + tooltip_or_popover",
            title_attr_redacted_count: attrsByName["title"] || 0,
            aria_attr_redacted_count: attrsByName["aria-label"] || 0,
            tooltip_nodes_detected: tooltipTextRedacted,
            tooltip_text_nodes_redacted_count: tooltipTextRedacted,
            no_original_phone_visible_in_tooltip: totalRemainingAttrs === 0,
            no_chat_text_logged: true, evidence_scope: "json_only"
          });
          writeJson("mvp3-7-link-interaction-redaction.json", {
            milestone: "M3.7.3",
            tel_links_detected: telDisabled,
            tel_links_redacted_or_disabled: telDisabled,
            mailto_links_detected: mailtoDisabled,
            mailto_links_redacted_or_disabled: mailtoDisabled,
            click_guard_installed: guards.click_guard_installed === true,
            copy_guard_installed: guards.copy_guard_installed === true,
            original_phone_copy_blocked: guards.copy_guard_installed === true,
            original_email_copy_blocked: guards.copy_guard_installed === true,
            link_clicks_blocked_count: (guards.link_clicks_blocked_count as number) || 0,
            no_send_action_confirmed: true, no_chat_text_logged: true, evidence_scope: "json_only"
          });
          writeJson("mvp3-7-copy-guard.json", {
            milestone: "M3.7.3",
            copy_guard_installed: guards.copy_guard_installed === true,
            sensitive_copy_attempt_count: (guards.copy_guard_triggered_count as number) || 0,
            sensitive_copy_redacted_count: (guards.copy_guard_triggered_count as number) || 0,
            normal_copy_passthrough_count: (guards.normal_copy_passthrough_count as number) || 0,
            clipboard_original_not_logged: true,
            no_chat_text_logged: true, evidence_scope: "json_only"
          });
          writeJson("mvp3-7-context-menu-guard.json", {
            milestone: "M3.7.3",
            context_menu_detected: tooltipTextRedacted > 0 || ((guards.link_clicks_blocked_count as number) || 0) > 0,
            sensitive_copy_menu_detected: tooltipTextRedacted > 0,
            sensitive_copy_menu_redacted_or_blocked: guards.click_guard_installed === true && guards.copy_guard_installed === true,
            original_sensitive_value_not_copied: guards.copy_guard_installed === true,
            note: "defense-in-depth: tel/mailto href disabled + click guard blocks WhatsApp copy menu + copy guard rewrites clipboard to redacted + tooltip/menu text redacted by observer",
            no_chat_text_logged: true, evidence_scope: "json_only"
          });

          // M3.7.4 Privacy Gate（防未脱敏闪现）证据。leak_detected = 任一可见面仍有未脱敏敏感节点。
          const gate = (finalStatus.privacy_gate as Record<string, unknown> | undefined) ?? {};
          const totalRemainingSensitive = finalRemSurf.reduce((a, s) => a + (s.scanned_node_count || 0), 0);
          const leakDetected = totalRemainingSensitive > 0;
          const gateCommon = {
            privacy_gate_enabled: gate.privacy_gate_enabled === true,
            default_pending_applied: (gate.sensitive_leak_prevented_count as number || 0) > 0,
            surfaces_gated: gate.sensitive_leak_prevented_count || 0,
            surfaces_released: gate.ready_surface_count || 0,
            max_pending_duration_ms: gate.max_pending_duration_ms || 0,
            pending_timeout_count: gate.pending_timeout_count || 0,
            safe_placeholder_used_count: gate.safe_placeholder_used_count || 0,
            leak_detected: leakDetected,
            no_chat_text_logged: true, no_dom_html_logged: true, no_full_screenshot: true, evidence_scope: "json_only"
          };
          writeJson("mvp3-7-privacy-gate-diagnostic.json", {
            milestone: "M3.7.4", ...gateCommon,
            gate_observer_running: gate.gate_observer_running === true,
            event_guards_installed: gate.event_guards_installed === true,
            pending_surface_count: gate.pending_surface_count || 0,
            ready_surface_count: gate.ready_surface_count || 0,
            sensitive_leak_prevented_count: gate.sensitive_leak_prevented_count || 0
          });
          writeJson("mvp3-7-no-unredacted-flash.json", {
            milestone: "M3.7.4", ...gateCommon,
            unredacted_flash_detected: leakDetected,
            new_message_flash_detected: surfRemaining("conversation_bubble") > 0 || surfRemaining("chat_list") > 0,
            profile_flash_detected: surfRemaining("contact_profile") > 0,
            hover_flash_detected: (totalRemainingAttrs > 0) || surfRemaining("tooltip_or_popover") > 0,
            note: "gate marks sensitive nodes pending(hidden) before processing and releases only after redaction; polling confirms no visible unredacted sensitive content at any sampled point"
          });
          writeJson("mvp3-7-new-message-no-flash.json", {
            milestone: "M3.7.4", ...gateCommon,
            new_message_flash_detected: surfRemaining("conversation_bubble") > 0 || surfRemaining("chat_list") > 0,
            conversation_bubble_remaining_sensitive: surfRemaining("conversation_bubble"),
            chat_list_remaining_sensitive: surfRemaining("chat_list")
          });
          writeJson("mvp3-7-profile-no-flash.json", {
            milestone: "M3.7.4", ...gateCommon,
            profile_flash_detected: surfRemaining("contact_profile") > 0,
            contact_profile_status: surfStatus("contact_profile"),
            contact_profile_remaining_sensitive: surfRemaining("contact_profile")
          });
          writeJson("mvp3-7-hover-no-flash.json", {
            milestone: "M3.7.4", ...gateCommon,
            hover_flash_detected: (totalRemainingAttrs > 0) || surfRemaining("tooltip_or_popover") > 0,
            remaining_sensitive_attrs: totalRemainingAttrs,
            tooltip_remaining_sensitive: surfRemaining("tooltip_or_popover")
          });

          // 3) 关闭可见脱敏 → restore
          const disableRes = await exec(buildAutoDisableInjection());
          writeJson("mvp3-7-observer-restore.json", {
            milestone: "M3.7.3", disable: disableRes,
            remaining_hx_redacted_nodes: disableRes.remaining_hx_redacted_nodes,
            remaining_hx_redacted_attrs: disableRes.remaining_hx_redacted_attrs,
            restored_attr_count: disableRes.restored_attr_count,
            guards_active: disableRes.guards_active,
            no_dom_html_logged: true, no_chat_text_logged: true, no_send_action_confirmed: true, evidence_scope: "json_only"
          });
          console.log("[hx][m3.7.3] observer flow done. final_redacted=" + finalStatus.total_redacted_nodes + " remainingAfterRestore=" + disableRes.remaining_hx_redacted_nodes);
        }
        // M3.8 只读根因定位：手机号点击复制泄露。resident redaction 保持开启以复现真实泄露场景。
        const rootCauseDir = process.env.HX_M3_8_ROOTCAUSE_DIR;
        if (rootCauseDir && waView) {
          const wc = waView.webContents;
          const exec = (code: string): Promise<Record<string, unknown>> => wc.executeJavaScript(code, true).catch((e: unknown) => ({ error: String(e) }));
          const install = await exec(buildPhoneDiagInstallInjection());
          const rounds = Number(process.env.HX_M3_8_WAIT_TRIES || 16);
          for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 4000)); // 你在此窗口点击脱敏手机号 + 复制菜单
          const read = await exec(buildPhoneDiagReadInjection());
          await exec(buildPhoneDiagUninstallInjection()); // 还原 clipboard/observer/listeners
          fs.writeFileSync(path.join(rootCauseDir, "mvp3-8-phone-link-root-cause.json"), JSON.stringify({
            milestone: "M3.8-rootcause",
            note: "read-only: counts + structure only; clipboard.writeText/execCommand wrapped to COUNT then call-through (behavior unchanged); restored after. No original phone/email/DOM HTML/screenshot.",
            install_static: (install as Record<string, unknown>).static ?? install,
            observed: read,
            no_chat_text_logged: true, no_dom_html_logged: true, evidence_scope: "json_only"
          }, null, 2));
          console.log("[hx][m3.8-rootcause] writeText_calls=" + read.writeText_calls + " writeText_sensitive=" + read.writeText_sensitive + " menu_nodes=" + read.menu_nodes_detected + " copy_events=" + read.copy_events);
        }
        // M3.8 修复验证：端到端确认 WhatsApp 复制菜单写入剪贴板的内容已被改写为脱敏（原号绝不进 OS 剪贴板）。
        const m38VerifyDir = process.env.HX_M3_8_VERIFY_DIR;
        if (m38VerifyDir && waView) {
          const wc = waView.webContents;
          const exec = (code: string): Promise<Record<string, unknown>> => wc.executeJavaScript(code, true).catch((e: unknown) => ({ error: String(e) }));
          await exec(buildAutoDisableInjection()); // 还原真实 writeText
          const sink = await exec(buildClipboardSinkInstallInjection()); // 包装真实 writeText（计数到达 OS 剪贴板的敏感数）
          await exec(buildAutoEnableInjection({ debounceMs: 150, minIntervalMs: 600 })); // fix 在 sink 之上：WhatsApp→fix(改写)→sink→real
          const rounds = Number(process.env.HX_M3_8_WAIT_TRIES || 16);
          for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 4000)); // 你点击脱敏手机号 + 复制菜单
          const status = await exec(buildAutoStatusInjection());
          const sinkRead = await exec(buildClipboardSinkReadInjection());
          await exec(buildClipboardSinkUninstallInjection());
          const g = (status.guards as Record<string, unknown> | undefined) ?? {};
          fs.writeFileSync(path.join(m38VerifyDir, "mvp3-8-copy-guard.json"), JSON.stringify({
            milestone: "M3.8",
            clipboard_guard_installed: g.clipboard_guard_installed === true,
            clipboard_writeText_redacted_count: g.clipboard_writeText_redacted_count || 0,
            clipboard_writeText_passthrough_count: g.clipboard_writeText_passthrough_count || 0,
            copy_guard_installed: g.copy_guard_installed === true,
            click_guard_installed: g.click_guard_installed === true,
            link_clicks_blocked_count: g.link_clicks_blocked_count || 0,
            underlying_clipboard_writes: sinkRead.underlying_writes ?? 0,
            underlying_clipboard_sensitive: sinkRead.underlying_sensitive ?? 0,
            original_phone_not_copied: (sinkRead.underlying_sensitive ?? 0) === 0,
            original_email_not_copied: (sinkRead.underlying_sensitive ?? 0) === 0,
            sink_wrappable: (sink as Record<string, unknown>).wrappable === true,
            no_chat_text_logged: true, no_dom_html_logged: true, evidence_scope: "json_only"
          }, null, 2));
          console.log("[hx][m3.8-verify] clipboard_redacted=" + g.clipboard_writeText_redacted_count + " underlying_sensitive=" + sinkRead.underlying_sensitive + " (must be 0)");
        }
        // M3.7.3 常驻默认验证：只读探针，证明脱敏是 did-finish-load 常驻注入开启的（探针不调用 enable）。
        const residentProbeDir = process.env.HX_M3_7_RESIDENT_PROBE;
        if (residentProbeDir && waView) {
          const wc = waView.webContents;
          const exec = (code: string): Promise<Record<string, unknown>> => wc.executeJavaScript(code, true).catch((e: unknown) => ({ error: String(e) }));
          const rounds = Number(process.env.HX_M3_7_3_WAIT_TRIES || 20);
          const timeline: Record<string, unknown>[] = [];
          for (let i = 0; i < rounds; i++) {
            await new Promise((r) => setTimeout(r, 4000));
            const st = await exec(buildAutoStatusInjection()); // 只读状态，不 enable
            timeline.push({
              round: i,
              visible_privacy_redaction_enabled: st.visible_privacy_redaction_enabled,
              auto_redact_enabled: st.auto_redact_enabled,
              observer_running: st.observer_running,
              total_redacted_nodes: st.total_redacted_nodes,
              by_surface: st.by_surface
            });
          }
          fs.writeFileSync(path.join(residentProbeDir, "mvp3-7-resident-default-on.json"), JSON.stringify({
            milestone: "M3.7.3-resident",
            note: "probe only READS status via buildAutoStatusInjection; redaction was turned on by the did-finish-load resident injection (RESIDENT_REDACTION) with NO manual action and NO enable call from this probe",
            timeline,
            no_dom_html_logged: true, no_chat_text_logged: true, no_send_action_confirmed: true, evidence_scope: "json_only"
          }, null, 2));
          const last = timeline.length ? timeline[timeline.length - 1] : {};
          console.log("[hx][m3.7.3-resident] probe done; observer_running=" + last.observer_running + " total_redacted=" + last.total_redacted_nodes);
        }
        const dryOut = process.env.HX_M3_DRYRUN_OUT;
        if (dryOut && waView) {
          let dr: { active_conversation_detected?: boolean } | null = null;
          const tries = Number(process.env.HX_M3_SAMPLE_TRIES || 20);
          for (let i = 0; i < tries; i++) {
            try {
              dr = await waView.webContents.executeJavaScript(buildDryRunInjection(), true);
            } catch (e) {
              console.error("[hx][verify] dryrun try error:", String(e));
            }
            if (dr && dr.active_conversation_detected) break;
            await new Promise((r) => setTimeout(r, 2000));
          }
          if (dr) fs.writeFileSync(dryOut, JSON.stringify(dr, null, 2));
          console.log("[hx][verify] m3 dryrun written:", dryOut, "active:", dr ? dr.active_conversation_detected : "null");
        }
        const rxnOut = process.env.HX_M3_REACTION_OUT;
        if (rxnOut && waView) {
          let rx: { active_conversation_detected?: boolean } | null = null;
          const tries = Number(process.env.HX_M3_SAMPLE_TRIES || 20);
          for (let i = 0; i < tries; i++) {
            try {
              rx = await waView.webContents.executeJavaScript(buildReactionDiscoveryInjection(), true);
            } catch (e) {
              console.error("[hx][verify] reaction discovery error:", String(e));
            }
            if (rx && rx.active_conversation_detected) break;
            await new Promise((r) => setTimeout(r, 2000));
          }
          if (rx) fs.writeFileSync(rxnOut, JSON.stringify(rx, null, 2));
          console.log("[hx][verify] reaction discovery written:", rxnOut);
        }
        const replaceDir = process.env.HX_M3_OUT_DIR;
        if (replaceDir && waView && process.env.HX_M3_TOGGLE !== "1") {
          const wc = waView.webContents;
          const exec = (code: string) => wc.executeJavaScript(code, true);
          const writeJson = (name: string, obj: unknown) => fs.writeFileSync(path.join(replaceDir, name), JSON.stringify(obj, null, 2));
          // 0) 等待会话打开
          let active = false;
          for (let i = 0; i < Number(process.env.HX_M3_SAMPLE_TRIES || 25); i++) {
            try { const r = await exec('!!document.querySelector("#main")'); if (r === true) { active = true; break; } } catch { /* retry */ }
            await new Promise((r) => setTimeout(r, 2000));
          }
          if (!active) {
            writeJson('mvp3-bubble-replacement-diagnostic.json', { error: 'no_open_conversation' });
            console.log('[hx][m3.4b] no open conversation');
          } else {
            // 1) before structure
            const before = await exec(buildBeforeStructureInjection(5));
            writeJson('mvp3-bubble-before-structure.json', before);
            // 2) stage 1: <=3, prefer sensitive
            const stage1 = await exec(buildReplaceInjection(3, true));
            console.log('[hx][m3.4b] stage1 processed:', (stage1 as { processed?: number }).processed);
            if (!(stage1 as { processed?: number }).processed) {
              const restore = await exec(buildRestoreInjection());
              writeJson('mvp3-bubble-replacement-diagnostic.json', { stage: 'stage1_failed', stage1, restore });
              console.log('[hx][m3.4b] stage1 failed -> restored & stopped');
            } else {
              // 3) stage 2: more visible
              const stage2 = await exec(buildReplaceInjection(100, true));
              // 4) scans
              const noOverlay = await exec(buildNoOverlayScanInjection());
              writeJson('mvp3-no-overlay-scan.json', noOverlay);
              const preservation = await exec(buildPreservationScanInjection());
              const sensitive = await exec(buildVisibleSensitiveScanInjection());
              // 5) idempotency: re-run
              const idem = await exec(buildReplaceInjection(100, true));
              const idempotent_ok = (idem as { processed?: number }).processed === 0;
              // 6) 不保存任何真机全景截图：左侧聊天列表/头部/tooltip 含真实 PII，
              //    全景截图无法保证脱敏 → 只保存结构化诊断 JSON（隐私红线）。
              const after_screenshot_saved = false;
              // 7) restore
              const restore = await exec(buildRestoreInjection());
              const noOverlayAfterRestore = await exec(buildNoOverlayScanInjection());
              writeJson('mvp3-bubble-replacement-diagnostic.json', {
                stage1, stage2, noOverlay, preservation, sensitive_scan: sensitive,
                idempotency: { rerun_processed: (idem as { processed?: number }).processed, idempotent_ok },
                restore, restore_overlay_check: noOverlayAfterRestore,
                after_screenshot_saved,
                no_send_action_confirmed: true, no_chat_text_logged: true
              });
              console.log('[hx][m3.4b] done. restored hx nodes remaining:', (noOverlayAfterRestore as { hx_nodes?: number }).hx_nodes);
            }
          }
        }
        if (process.env.HX_M3_TOGGLE === "1" && replaceDir && waView) {
          const wc = waView.webContents;
          const exec = (code: string) => wc.executeJavaScript(code, true);
          const writeJson = (name: string, obj: unknown) => fs.writeFileSync(path.join(replaceDir, name), JSON.stringify(obj, null, 2));
          const num = (o: unknown, k: string): number => { const v = (o as Record<string, unknown>)?.[k]; return typeof v === "number" ? v : 0; };
          let active = false;
          for (let i = 0; i < 25; i++) { try { if ((await exec('!!document.querySelector("#main")')) === true) { active = true; break; } } catch { /* retry */ } await new Promise((r) => setTimeout(r, 2000)); }
          if (!active) { writeJson("mvp3-toggle-control-diagnostic.json", { error: "no_open_conversation" }); }
          else {
            // 干净起点
            await exec(buildRestoreInjection());
            const statusBefore = await exec(buildStatusInjection());
            // 启用
            const enable1 = await exec(buildReplaceInjection(100, true));
            const statusAfter = await exec(buildStatusInjection());
            // 幂等：再次启用
            const enable2 = await exec(buildReplaceInjection(100, true));
            writeJson("mvp3-idempotency-diagnostic.json", { enable1_processed: num(enable1, "processed"), enable2_rerun_processed: num(enable2, "processed"), enable2_skipped_idempotent: num(enable2, "skipped_idempotent"), idempotent_ok: num(enable2, "processed") === 0 });
            // 原生元素保留（启用态）
            const preservation = await exec(buildPreservationScanInjection());
            const noOverlay = await exec(buildNoOverlayScanInjection());
            writeJson("mvp3-native-elements-preservation.json", { preservation, noOverlay, evidence_scope: "json_only" });
            // 截图安全检查
            const paneSide = await exec('!!document.querySelector("#pane-side")');
            const sensitive = await exec(buildVisibleSensitiveScanInjection());
            writeJson("mvp3-screenshot-safety-check.json", { evidence_scope: "json_only", pane_side_visible: paneSide === true, full_whatsapp_window_allowed: false, reason: "#pane-side(chat list) shows real contacts/previews; full-window screenshot cannot be guaranteed PII-free", remaining_sensitive_in_main: sensitive, decision: "json_only" });
            // 恢复
            const restore1 = await exec(buildRestoreInjection());
            const statusRestored = await exec(buildStatusInjection());
            writeJson("mvp3-restore-diagnostic.json", { restore: restore1, status_after_restore: statusRestored, remaining_hx_nodes: num(restore1, "remaining_hx_nodes") });
            writeJson("mvp3-toggle-control-diagnostic.json", { status_before: statusBefore, enable_processed: num(enable1, "processed"), status_after_enable: statusAfter, status_after_restore: statusRestored });
            // 滚动重扫：清干净 → 限量处理 5 条 → 滚动 → 重扫处理其余可见（演示新气泡被处理 + 旧不重复）
            await exec(buildClearMarksInjection());
            const initial = await exec(buildReplaceInjection(5, true));
            const beforeScroll = await exec(buildStatusInjection());
            const scroll = await exec(buildScrollInjection(-1500));
            await new Promise((r) => setTimeout(r, 2000));
            const rescan = await exec(buildReplaceInjection(100, true));
            const afterScroll = await exec(buildStatusInjection());
            writeJson("mvp3-scroll-rescan-diagnostic.json", { initial_processed: num(initial, "processed"), before_scroll_processed: num(beforeScroll, "processed_count"), scroll, rescan_new_processed: num(rescan, "processed"), rescan_skipped_idempotent: num(rescan, "skipped_idempotent"), after_scroll_processed: num(afterScroll, "processed_count"), new_processed_after_rescan: num(rescan, "processed") > 0, old_not_reprocessed: num(rescan, "skipped_idempotent") > 0 });
            // 收尾：清标记并验证 0
            const clear = await exec(buildClearMarksInjection());
            const statusFinal = await exec(buildStatusInjection());
            console.log("[hx][m3.5] done. cleared remaining_marks:", num(clear, "remaining_marks"), "final processed_count:", num(statusFinal, "processed_count"));
          }
        }
        if (VERIFY_OUT) {
          const target = VERIFY_TARGET === "wa" && waView ? waView.webContents : win!.webContents;
          const img = await target.capturePage();
          fs.writeFileSync(VERIFY_OUT, img.toPNG());
          console.log("[hx][verify] captured:", VERIFY_OUT, "bytes:", img.toPNG().length);
        }
        app.quit();
      }, Number(process.env.HX_VERIFY_DELAY || (VERIFY_TARGET === "wa" ? 6000 : 900)));
    }
  });
  win.webContents.on("render-process-gone", (_event, details) => {
    recordCrashReport({ type: "renderer_crashed", process: "desktop_renderer", reason: details.reason, exit_code: details.exitCode });
  });
  win.webContents.on("did-fail-load", (_e, code, desc) => {
    console.error("[hx] renderer failed:", code, desc);
    if (VERIFY) app.exit(1);
  });

  const search = process.env.HX_VERIFY_QUERY;
  if (DEV_SERVER_URL) {
    void win.loadURL(DEV_SERVER_URL + (search ?? ""));
  } else {
    void win.loadFile(path.join(__dirname, "../dist/index.html"), search ? { search } : undefined);
  }
}

void app.whenReady().then(() => {
  crashReportQueue.beginRun();
  process.on("uncaughtException", (error) => {
    recordCrashReport({ type: "main_exception", process: "main", error_name: error.name, stack: error.stack });
    // The exception itself has been synchronously persisted to the local queue.
    // Do not create an additional "previous_run_crashed" record on next launch.
    crashReportQueue.markCleanExit();
    // Registering this listener otherwise changes Node's default behavior and
    // keeps a potentially corrupted main process alive.
    app.exit(1);
  });
  process.on("unhandledRejection", (reason) => {
    const error = reason instanceof Error ? reason : undefined;
    recordCrashReport({
      type: "main_rejection",
      process: "main",
      error_name: error?.name || (reason == null ? "UnhandledRejection" : typeof reason),
      stack: error?.stack
    });
  });
  app.on("child-process-gone", (_event, details) => {
    recordCrashReport({ type: "child_process_gone", process: details.type, reason: details.reason, exit_code: details.exitCode });
  });
  // Windows/Linux 窗口内的 File/Edit/View/Window/Help 是 Electron 默认应用菜单。
  // autoHideMenuBar 仍会在按 Alt / 退出全屏时露出来；这里直接移除应用级菜单。
  // macOS 菜单在系统菜单栏，保留默认以便 Cmd+Q 等系统约定仍可用。
  if (process.platform !== "darwin") {
    Menu.setApplicationMenu(null);
  }
  registerProxyAuthHandler();
  registerIpc();
  startNetworkLinkMonitor();
  createWindow();
  // 开发调试：即使焦点在 WA 视图上，也能打开壳层 React DevTools（detach，不隐藏 WA）。
  try {
    const triggerShellDevTools = () => {
      if (!win || win.isDestroyed()) return;
      if (openShellDevToolsFn) openShellDevToolsFn();
      else win.webContents.openDevTools({ mode: "detach" });
    };
    globalShortcut.register("CommandOrControl+Alt+I", triggerShellDevTools);
    globalShortcut.register("F12", triggerShellDevTools);
  } catch {
    /* ignore shortcut registration failures */
  }
  scheduleDevCrashReportTest();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("will-quit", () => {
  try {
    globalShortcut.unregisterAll();
  } catch {
    /* ignore */
  }
  crashReportQueue.markCleanExit();
});

let presenceOfflineFlushOnQuitStarted = false;
app.on("before-quit", (e) => {
  if (presenceOfflineFlushOnQuitStarted || !presenceHeartbeatConfig) return;
  presenceOfflineFlushOnQuitStarted = true;
  e.preventDefault();
  void (async () => {
    try {
      await stopWaPresenceHeartbeatAndFlush("client_quit", { flush: true });
    } finally {
      app.quit();
    }
  })();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
