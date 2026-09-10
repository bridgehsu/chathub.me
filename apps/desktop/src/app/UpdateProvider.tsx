import { t } from "../i18n/t";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { checkForUpdates } from "../api/updatesApi.js";
import type { UpdateCheckResult } from "../api/types.js";
import { openUpdateWatch } from "../api/updateSocket.js";
import { getAppMeta } from "./appMeta.js";
import type { ReleasePlatform } from "../api/releasePlatforms.js";
import { ForceUpdateScreen } from "./ForceUpdateScreen.js";

export type UpdateGateStatus = "checking" | "ok" | "must_update";

export interface UpdateContextValue {
  status: UpdateGateStatus;
  currentVersion: string;
  updateInfo: UpdateCheckResult | null;
  transport: "websocket" | "polling" | "idle";
  recheck: () => Promise<void>;
}

const UpdateContext = createContext<UpdateContextValue | null>(null);

async function closeWhatsAppForForceUpdate(): Promise<void> {
  try {
    await window.hx?.wa?.closeEnvironment("force_update");
  } catch {
    /* ignore */
  }
  try {
    await window.hx?.tg?.closeEnvironment?.({});
  } catch {
    /* ignore */
  }
}

export function UpdateProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<UpdateGateStatus>("checking");
  const [currentVersion, setCurrentVersion] = useState("0.0.0");
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [transport, setTransport] = useState<"websocket" | "polling" | "idle">("idle");
  const watchRef = useRef<ReturnType<typeof openUpdateWatch> | null>(null);
  const metaRef = useRef<{ platform: ReleasePlatform; version: string } | null>(null);

  const applyResult = useCallback(async (result: UpdateCheckResult) => {
    if (result.must_update) {
      setUpdateInfo(result);
      setStatus("must_update");
      await closeWhatsAppForForceUpdate();
      return;
    }
    setUpdateInfo(result.update_available ? result : null);
    setStatus("ok");
  }, []);

  const runCheck = useCallback(async () => {
    setChecking(true);
    try {
      let meta = metaRef.current;
      if (!meta) {
        const m = await getAppMeta();
        setCurrentVersion(m.version);
        if (!m.releasePlatform) {
          setStatus("ok");
          return;
        }
        meta = { platform: m.releasePlatform, version: m.version };
        metaRef.current = meta;
      }
      const result = await checkForUpdates({ platform: meta.platform, currentVersion: meta.version });
      await applyResult(result);
    } catch {
      /* 网络失败时保持当前状态 */
    } finally {
      setChecking(false);
    }
  }, [applyResult]);

  useEffect(() => {
    let alive = true;

    void (async () => {
      const meta = await getAppMeta();
      if (!alive) return;
      setCurrentVersion(meta.version);
      if (!meta.releasePlatform) {
        setStatus("ok");
        return;
      }
      metaRef.current = { platform: meta.releasePlatform, version: meta.version };

      setChecking(true);
      try {
        const initial = await checkForUpdates({
          platform: meta.releasePlatform,
          currentVersion: meta.version
        });
        if (!alive) return;
        await applyResult(initial);
      } catch {
        if (alive) setStatus("ok");
      } finally {
        if (alive) setChecking(false);
      }

      watchRef.current?.close();
      watchRef.current = openUpdateWatch(
        { platform: meta.releasePlatform, currentVersion: meta.version },
        (result) => {
          void applyResult(result);
        },
        (mode) => {
          if (alive) setTransport(mode);
        }
      );
    })();

    return () => {
      alive = false;
      watchRef.current?.close();
      watchRef.current = null;
    };
  }, [applyResult]);

  const handleDownload = useCallback(() => {
    const url = updateInfo?.download_url;
    if (!url) return;
    // 主进程打开下载链接后会退出应用，避免 Windows 安装包被旧进程占用。
    void window.hx?.updates?.openDownload(url);
  }, [updateInfo?.download_url]);

  const value = useMemo<UpdateContextValue>(
    () => ({ status, currentVersion, updateInfo, transport, recheck: runCheck }),
    [status, currentVersion, updateInfo, transport, runCheck]
  );

  if (status === "checking") {
    return (
      <div className="hx-root hx-starfield hx-login">
        <div className="hx-login__card">
          <div className="hx-login__title">HX Translator</div>
          <div className="hx-login__hint">{checking ? t("正在检查客户端版本…") : t("准备检查客户端版本…")}</div>
        </div>
      </div>
    );
  }

  if (status === "must_update" && updateInfo) {
    return (
      <ForceUpdateScreen
        currentVersion={currentVersion}
        update={updateInfo}
        checking={checking}
        onDownload={handleDownload}
        onRecheck={() => void runCheck()}
      />
    );
  }

  return <UpdateContext.Provider value={value}>{children}</UpdateContext.Provider>;
}

export function useUpdateGate(): UpdateContextValue {
  const ctx = useContext(UpdateContext);
  if (!ctx) {
    return {
      status: "ok",
      currentVersion: "0.0.0",
      updateInfo: null,
      transport: "idle",
      recheck: async () => undefined
    };
  }
  return ctx;
}
