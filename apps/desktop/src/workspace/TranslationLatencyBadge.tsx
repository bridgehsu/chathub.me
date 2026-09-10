import { t } from "../i18n/t";
import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../api/errors";
import { probeTranslationLatency } from "../api/translationApi";

type LatencyState =
  | { status: "checking"; latencyMs: null }
  | { status: "ok"; latencyMs: number }
  | { status: "offline" | "unavailable" | "error"; latencyMs: null };

const REFRESH_MS = 120_000;

export function TranslationLatencyBadge({ accountEnvId, backendOnline }: { accountEnvId: string; backendOnline: boolean }) {
  const [state, setState] = useState<LatencyState>(() => backendOnline ? { status: "checking", latencyMs: null } : { status: "offline", latencyMs: null });

  const runProbe = useCallback(async () => {
    if (!backendOnline) {
      setState({ status: "offline", latencyMs: null });
      return;
    }
    setState({ status: "checking", latencyMs: null });
    try {
      const latencyMs = await probeTranslationLatency({ accountEnvId });
      setState({ status: "ok", latencyMs });
    } catch (error) {
      if (error instanceof ApiError && error.status === 503) {
        setState({ status: "unavailable", latencyMs: null });
      } else if (error instanceof ApiError && error.code === "network") {
        setState({ status: "offline", latencyMs: null });
      } else {
        setState({ status: "error", latencyMs: null });
      }
    }
  }, [accountEnvId, backendOnline]);

  useEffect(() => {
    let alive = true;
    const probe = async () => {
      if (!alive) return;
      await runProbe();
    };
    void probe();
    const id = window.setInterval(() => void probe(), REFRESH_MS);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [runProbe]);

  const tone = state.status === "ok" ? "ok" : state.status === "checking" ? "checking" : "warn";
  const label =
    state.status === "ok"
      ? `${state.latencyMs}ms`
      : state.status === "checking"
        ? "..."
        : state.status === "offline"
          ? t("离线")
          : state.status === "unavailable"
            ? t("未配置")
            : t("错误");

  return (
    <button
      type="button"
      className={`hx-translation-latency hx-translation-latency--${tone}`}
      onClick={() => void runProbe()}
      disabled={state.status === "checking"}
      title={t("Google 翻译接口延迟")}
    >
      <span className="hx-translation-latency__dot" />
      <span>{t("翻译")}</span>
      <b>{label}</b>
    </button>
  );
}
