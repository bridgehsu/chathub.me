/**
 * 环境包 / 协议号恢复：拆成短步骤，便于断点与平台对齐。
 * 流程：拿包 → 建会话 → 导入 partition → 写回配置 → 打开 WebUI（导入后硬刷）。
 */
import { t } from "../i18n/t";
import { flushSync } from "react-dom";
import type { AuthUser } from "../api/types";
import type { Group, SessionEnv } from "@hx/shared-types";
import type { FingerprintConfig, ProxyConfig, ProtocolConfig } from "../api/sessionEnvApi";
import { apiClient } from "../api/apiClient";
import {
  createFingerprintConfig,
  createFingerprintSnapshot
} from "./modals/tabs/FingerprintTab";
import { createProxyConfig } from "./modals/tabs/ProxyTab";
import { createProtocolConfig } from "./modals/tabs/ProtocolLoginTab";
import { launchSession, saveProxyConfig, type LaunchResult } from "./launchSession";
import { saveFingerprintConfig } from "./sessionEnvironments";
import { archiveApiBaseUrl } from "./wa/helpers";

export type RestorePlatform = "whatsapp" | "telegram";

type BundlePick = {
  ok?: boolean;
  canceled?: boolean;
  path?: string;
  error?: string;
  fingerprint?: unknown;
  proxy?: unknown;
};

type BundleImport = {
  ok?: boolean;
  canceled?: boolean;
  skipped?: boolean;
  error?: string;
  idb_bytes?: number;
  has_auth_key?: boolean;
  fingerprint?: unknown;
  proxy?: unknown;
};

type PlatformBridge = {
  pickEnvBundle?: () => Promise<BundlePick>;
  downloadEnvBundle?: (input: {
    remote_partition_random_key: string;
    access_token?: string;
    api_base_url?: string;
  }) => Promise<BundlePick>;
  importPartitionSnapshot?: (env: Record<string, unknown>) => Promise<BundleImport>;
  openEnvironment?: (env: Record<string, unknown>) => Promise<{ opened?: boolean; error?: string } | boolean>;
  closeEnvironment?: (input?: { account_env_id?: string }) => Promise<{ ok?: boolean }>;
  setVisible?: (v: boolean) => void;
  reload?: () => unknown;
  getStatus?: () => Promise<{ state?: string; session_ready?: boolean; title?: string }>;
};

export type RestoreSessionInput = {
  user: AuthUser;
  platform: RestorePlatform;
  groupId?: string;
  remotePartitionKey?: string;
  sessionEnvs: SessionEnv[];
  envGroups: Group[];
  applyLaunchState: (args: {
    launch: LaunchResult;
    fingerprint: FingerprintConfig;
    proxy: ProxyConfig;
  }) => void;
  waitForShellPaint: () => Promise<void>;
};

export type RestoreSessionResult =
  | { ok: true; message: string }
  | { ok: false; message: string; canceled?: boolean };

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

const isUsableFingerprint = (fp: unknown): fp is FingerprintConfig =>
  !!fp && typeof fp === "object" && typeof (fp as FingerprintConfig).os === "string";

function platformBridge(platform: RestorePlatform): PlatformBridge | null {
  if (platform === "telegram") return (window.hx?.tg as PlatformBridge | undefined) ?? null;
  return (window.hx?.wa as PlatformBridge | undefined) ?? null;
}

/** 1) 选本地包，或按协议号下载云端包（peek 后与手动选文件同形）。 */
async function pickOrDownloadBundle(
  bridge: PlatformBridge,
  remotePartitionKey?: string
): Promise<BundlePick | { ok: false; error: string }> {
  if (remotePartitionKey) {
    if (!bridge.downloadEnvBundle) return { ok: false, error: "download_unavailable" };
    return bridge.downloadEnvBundle({
      remote_partition_random_key: remotePartitionKey,
      access_token: apiClient.tokens.getAccess() || undefined,
      api_base_url: archiveApiBaseUrl()
    });
  }
  if (!bridge.pickEnvBundle) return { ok: false, error: "pick_unavailable" };
  return bridge.pickEnvBundle();
}

/** 2) 从包内解析指纹 / 代理（缺省补全）。 */
function fingerprintAndProxyFromPick(picked: BundlePick): {
  fingerprint: FingerprintConfig;
  proxy: ProxyConfig;
  protocol: ProtocolConfig;
} {
  const rawFp =
    picked.fingerprint && typeof picked.fingerprint === "object"
      ? (picked.fingerprint as FingerprintConfig)
      : null;
  const fingerprint: FingerprintConfig = isUsableFingerprint(rawFp)
    ? {
        ...createFingerprintConfig(),
        ...rawFp,
        snapshot: rawFp.snapshot ?? createFingerprintSnapshot()
      }
    : createFingerprintConfig();

  const rawProxy =
    picked.proxy && typeof picked.proxy === "object" ? (picked.proxy as ProxyConfig) : null;
  const proxy: ProxyConfig =
    rawProxy && typeof rawProxy.enabled === "boolean"
      ? { ...createProxyConfig(), ...rawProxy }
      : createProxyConfig();

  // 始终新随机 partition；协议号只用于找云端包，不复用源 partition 名（防 LevelDB 锁）。
  return { fingerprint, proxy, protocol: createProtocolConfig() };
}

/** 3) 导入 partition 到新会话。 */
async function importBundleToSession(args: {
  bridge: PlatformBridge;
  platform: RestorePlatform;
  user: AuthUser;
  launch: LaunchResult;
  fingerprint: FingerprintConfig;
  proxy: ProxyConfig;
  sourcePath: string;
}): Promise<BundleImport | { ok: false; error: string }> {
  if (!args.bridge.importPartitionSnapshot) return { ok: false, error: "import_unavailable" };
  return args.bridge.importPartitionSnapshot({
    tenant_id: args.user.tenant_id,
    user_id: args.user.user_id,
    account_env_id: args.launch.nextEnv.id,
    partition_persist_key: args.launch.partitionPersistKey,
    access_token: apiClient.tokens.getAccess() || undefined,
    api_base_url: archiveApiBaseUrl(),
    fingerprint: args.fingerprint,
    proxy: args.proxy,
    source_path: args.sourcePath,
    platform: args.platform === "telegram" ? "tg" : "wa"
  });
}

/** 4) 导入结果指纹 / 代理写回（包内优先）。 */
function mergeImportedConfigs(
  seedFp: FingerprintConfig,
  seedProxy: ProxyConfig,
  imported: BundleImport
): { fingerprint: FingerprintConfig; proxy: ProxyConfig } | { error: string } {
  const bundleFp = isUsableFingerprint(imported.fingerprint)
    ? ({ ...(imported.fingerprint as FingerprintConfig) } as FingerprintConfig)
    : null;
  const fingerprint = bundleFp
    ? ({
        ...createFingerprintConfig(),
        ...bundleFp,
        snapshot: bundleFp.snapshot ?? createFingerprintSnapshot()
      } as FingerprintConfig)
    : seedFp;
  const proxy =
    imported.proxy && typeof imported.proxy === "object"
      ? ({ ...createProxyConfig(), ...(imported.proxy as ProxyConfig) } as ProxyConfig)
      : seedProxy;
  if (!isUsableFingerprint(fingerprint)) {
    return {
      error: t("环境包缺少可用指纹配置。请回到源会话确认指纹已保存后重新导出/上传，再试恢复。")
    };
  }
  return { fingerprint, proxy };
}

function openEnvPayload(
  user: AuthUser,
  envId: string,
  persistKey: string,
  fingerprint: FingerprintConfig,
  proxy: ProxyConfig
): Record<string, unknown> {
  return {
    tenant_id: user.tenant_id,
    user_id: user.user_id,
    role: user.role,
    account_env_id: envId,
    partition_persist_key: persistKey,
    access_token: apiClient.tokens.getAccess() || undefined,
    api_base_url: archiveApiBaseUrl(),
    fingerprint,
    proxy
  };
}

async function invokeOpenEnvironment(
  bridge: PlatformBridge,
  payload: Record<string, unknown>
): Promise<{ opened: boolean; error?: string }> {
  const openedRaw = await bridge.openEnvironment?.(payload);
  const opened =
    openedRaw === true ||
    (typeof openedRaw === "object" && openedRaw != null && openedRaw.opened === true);
  const openError =
    typeof openedRaw === "object" && openedRaw && "error" in openedRaw
      ? String(openedRaw.error || "")
      : undefined;
  return { opened, error: openError };
}

/** 等 Host / 页面把登录态读出来（TG 靠 Local Storage，勿在首屏硬刷打断）。 */
async function waitForSessionReady(
  bridge: PlatformBridge,
  timeoutMs: number
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const st = await bridge.getStatus?.();
      if (st?.session_ready === true) return true;
    } catch {
      /* ignore */
    }
    await sleep(500);
  }
  return false;
}

/**
 * 5) 打开 WebUI。
 * WA：导入后硬刷，让 IndexedDB 与 WebUI 重新绑定。
 * TG：auth 已在盘上；Host 会自动 open。此处只补一次 open，**禁止 hard reload**
 *（日志已证：首屏 finish_load 后立刻 reload 时 sessionReady 仍为 false，且之后一直空白）。
 * 若仍未就绪：关视图 → 等锁释放 → 再冷开一次。
 */
async function openWebUiAfterImport(args: {
  bridge: PlatformBridge;
  platform: RestorePlatform;
  user: AuthUser;
  envId: string;
  persistKey: string;
  fingerprint: FingerprintConfig;
  proxy: ProxyConfig;
  skippedLocal: boolean;
  waitForShellPaint: () => Promise<void>;
}): Promise<{ opened: boolean; error?: string }> {
  const { bridge, platform, user } = args;
  const payload = openEnvPayload(user, args.envId, args.persistKey, args.fingerprint, args.proxy);

  bridge.setVisible?.(true);
  await args.waitForShellPaint();
  // 等 Host mount 的首次 open 先跑完，再由本处补一次 open（避免双开竞态造空 Session）。
  await sleep(platform === "telegram" ? 800 : 500);

  let { opened, error: openError } = await invokeOpenEnvironment(bridge, payload);

  bridge.setVisible?.(true);
  await args.waitForShellPaint();

  if (!args.skippedLocal && opened && platform === "whatsapp") {
    await sleep(300);
    bridge.setVisible?.(true);
    await args.waitForShellPaint();
    void bridge.reload?.();
    bridge.setVisible?.(true);
    await args.waitForShellPaint();
  }

  if (!args.skippedLocal && opened && platform === "telegram") {
    // 给 Telegram SPA 时间从 Local Storage 灌登录态（勿 reload）。
    const ready = await waitForSessionReady(bridge, 12_000);
    if (!ready && bridge.closeEnvironment) {
      await bridge.closeEnvironment({ account_env_id: args.envId }).catch(() => undefined);
      await sleep(2000);
      bridge.setVisible?.(true);
      await args.waitForShellPaint();
      const again = await invokeOpenEnvironment(bridge, payload);
      opened = again.opened;
      openError = again.error || openError;
      bridge.setVisible?.(true);
      await args.waitForShellPaint();
      await waitForSessionReady(bridge, 10_000);
    }
  }

  return { opened, error: openError };
}

/**
 * 执行一次环境包 / 协议号恢复。
 * 断点建议：本函数入口，或上面 numbered 子步骤各自入口。
 */
export async function restoreSessionFromEnvBundle(
  input: RestoreSessionInput
): Promise<RestoreSessionResult> {
  const bridge = platformBridge(input.platform);
  if (!bridge) {
    return { ok: false, message: t("从环境包恢复失败：桌面桥不可用，请重启桌面端") };
  }

  // —— step: pick / download ——
  const picked = await pickOrDownloadBundle(bridge, input.remotePartitionKey);
  if (!picked?.ok) {
    const error = "error" in picked ? picked.error : "pick_failed";
    const hint =
      error === "remote_snapshot_not_found"
        ? "\n请先在源设备对该会话点「查看协议号」完成云端同步后再试。"
        : error === "missing_access_token"
          ? "\n登录态失效，请重新登录后再试。"
          : "";
    return { ok: false, message: `从环境包恢复失败：${error}${hint}` };
  }
  if ("canceled" in picked && picked.canceled) return { ok: false, message: "", canceled: true };
  if (!("path" in picked) || !picked.path) {
    return { ok: false, message: t("从环境包恢复失败：环境包路径无效") };
  }

  const fallbackGroupId = input.envGroups.find((g) => g.isDefault)?.id || input.envGroups[0]?.id;
  const targetGroupId =
    (input.groupId && input.envGroups.some((g) => g.id === input.groupId) ? input.groupId : null) ||
    fallbackGroupId;

  // —— step: seed fingerprint / proxy / new partition ——
  const seeded = fingerprintAndProxyFromPick(picked);

  // —— step: create session ——
  const launch = await launchSession({
    user: input.user,
    sessionEnvs: input.sessionEnvs,
    defaultGroupId: targetGroupId,
    fingerprint: seeded.fingerprint,
    proxy: seeded.proxy,
    protocol: seeded.protocol,
    platform: input.platform
  });
  console.log(
    "[hx][diag]",
    JSON.stringify({
      ts: new Date().toISOString(),
      action: "restore_launch_created",
      platform: input.platform,
      env_id: launch.nextEnv.id,
      partition: launch.partitionPersistKey,
      no_chat_text_logged: true
    })
  );

  // —— step: import partition ——
  const imported = await importBundleToSession({
    bridge,
    platform: input.platform,
    user: input.user,
    launch,
    fingerprint: seeded.fingerprint,
    proxy: seeded.proxy,
    sourcePath: picked.path
  });
  console.log(
    "[hx][diag]",
    JSON.stringify({
      ts: new Date().toISOString(),
      action: "restore_import_result",
      platform: input.platform,
      ok: Boolean(imported?.ok),
      skipped: Boolean((imported as BundleImport)?.skipped),
      has_auth_key: (imported as BundleImport)?.has_auth_key === true,
      idb_bytes: typeof (imported as BundleImport)?.idb_bytes === "number" ? (imported as BundleImport).idb_bytes : -1,
      error: imported && "error" in imported ? String(imported.error || "") : "",
      partition: launch.partitionPersistKey,
      no_chat_text_logged: true
    })
  );
  if (!imported?.ok) {
    const error = "error" in imported ? imported.error : "import_failed";
    return { ok: false, message: `会话已创建，但登录分区导入失败：${error}` };
  }
  if ("canceled" in imported && imported.canceled) return { ok: false, message: "", canceled: true };

  const skippedLocal = imported.skipped === true;
  const idbBytes = typeof imported.idb_bytes === "number" ? imported.idb_bytes : null;

  if (input.platform === "telegram" && !skippedLocal && imported.has_auth_key === false) {
    return {
      ok: false,
      message:
        t("登录分区导入异常：未检测到 Telegram auth_key。请确认导出前已登录成功，并重新导出后再试。")
    };
  }
  if (input.platform === "whatsapp" && !skippedLocal && idbBytes !== null && idbBytes < 1024) {
    return {
      ok: false,
      message: `登录分区导入异常（IndexedDB ${idbBytes} bytes）。请确认导出前已登录成功，并重新导出后再试。`
    };
  }

  // —— step: merge configs + apply UI state ——
  const merged = mergeImportedConfigs(seeded.fingerprint, seeded.proxy, imported);
  if ("error" in merged) return { ok: false, message: merged.error };

  saveFingerprintConfig(input.user, launch.nextEnv.id, merged.fingerprint);
  saveProxyConfig(input.user, launch.nextEnv.id, merged.proxy);

  // TG：先等 Local Storage 落稳再选中会话。否则 Host mount 会立刻 open，建空 Session 冲掉 auth_key。
  if (input.platform === "telegram") await sleep(2000);

  flushSync(() => {
    input.applyLaunchState({
      launch,
      fingerprint: merged.fingerprint,
      proxy: merged.proxy
    });
  });
  console.log(
    "[hx][diag]",
    JSON.stringify({
      ts: new Date().toISOString(),
      action: "restore_ui_selected",
      platform: input.platform,
      env_id: launch.nextEnv.id,
      partition: launch.partitionPersistKey,
      no_chat_text_logged: true
    })
  );

  // —— step: open web ui ——
  const opened = await openWebUiAfterImport({
    bridge,
    platform: input.platform,
    user: input.user,
    envId: launch.nextEnv.id,
    persistKey: launch.partitionPersistKey,
    fingerprint: merged.fingerprint,
    proxy: merged.proxy,
    skippedLocal,
    waitForShellPaint: input.waitForShellPaint
  });
  console.log(
    "[hx][diag]",
    JSON.stringify({
      ts: new Date().toISOString(),
      action: "restore_open_done",
      platform: input.platform,
      opened: opened.opened,
      error: opened.error || "",
      env_id: launch.nextEnv.id,
      no_chat_text_logged: true
    })
  );

  const platformLabel = input.platform === "telegram" ? "Telegram" : "WhatsApp";
  const fromRemote = Boolean(input.remotePartitionKey);
  const okMsg =
    idbBytes !== null
      ? `已${fromRemote ? t("从远端环境包") : t("从环境包")}恢复（IndexedDB ${Math.round(idbBytes / 1024)}KB）。`
      : `已${fromRemote ? t("从远端环境包") : t("从环境包")}恢复。`;

  if (!opened.opened) {
    return {
      ok: false,
      message: `${okMsg}\n但 ${platformLabel} 视图打开失败${opened.error ? `：${opened.error}` : ""}。请点侧栏该会话或「重新加载」。`
    };
  }
  return { ok: true, message: okMsg };
}
