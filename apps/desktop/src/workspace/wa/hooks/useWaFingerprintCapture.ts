import { useEffect, useRef } from "react";
import type { FingerprintConfig, FingerprintSnapshot } from "../../../api/sessionEnvApi";
import type { FingerprintProbe } from "../types";

type WaBridge = NonNullable<Window["hx"]>["wa"];

/** 新建环境后自动探测并回写只读指纹快照。 */
export function useWaFingerprintCapture(opts: {
  wa: WaBridge | undefined;
  fingerprint?: FingerprintConfig;
  onFingerprintSnapshot?: (snapshot: FingerprintSnapshot) => void;
}) {
  const { wa, fingerprint, onFingerprintSnapshot } = opts;
  const snapshotCaptureRef = useRef<string | null>(null);

  useEffect(() => {
    const snapshot = fingerprint?.snapshot;
    if (!wa?.probeFingerprint || !snapshot || snapshot.status !== "pending") return;
    if (snapshotCaptureRef.current === snapshot.instance_id) return;
    snapshotCaptureRef.current = snapshot.instance_id;
    let cancelled = false;
    let timer: number | null = null;
    const finish = (next: FingerprintSnapshot) => {
      if (cancelled) return;
      onFingerprintSnapshot?.(next);
    };
    const capture = async (attempt: number) => {
      try {
        const result = await wa.probeFingerprint!();
        if (cancelled) return;
        const probe = result as FingerprintProbe;
        if (!probe.ok) {
          if (attempt < 5) {
            timer = window.setTimeout(() => void capture(attempt + 1), 500);
            return;
          }
          finish({
            ...snapshot,
            status: "failed",
            captured_at: new Date().toISOString(),
            error: probe.error || "probe_failed"
          });
          return;
        }
        const mismatch =
          (fingerprint.cpu_cores !== "system_default" && probe.hardware_concurrency !== fingerprint.cpu_cores) ||
          (fingerprint.memory !== "system_default" && probe.device_memory !== fingerprint.memory) ||
          (fingerprint.webgpu === "disabled" && probe.webgpu !== "absent");
        finish({
          ...snapshot,
          status: mismatch ? "mismatch" : "verified",
          captured_at: probe.probed_at || new Date().toISOString(),
          user_agent: probe.user_agent,
          platform: probe.platform,
          language: probe.language,
          languages: probe.languages,
          timezone: probe.timezone,
          hardware_concurrency: probe.hardware_concurrency,
          device_memory: probe.device_memory,
          webgl_vendor: probe.webgl_vendor,
          webgl_renderer: probe.webgl_renderer,
          webgpu:
            probe.webgpu === "present" || probe.webgpu === "absent" || probe.webgpu === "unknown"
              ? probe.webgpu
              : "unknown",
          do_not_track: probe.do_not_track,
          speech_voices_count: probe.speech_voices_count,
          battery: probe.battery,
          client_rect_sample: probe.client_rect_sample,
          screen: probe.screen
        });
      } catch (error) {
        if (cancelled) return;
        if (attempt < 5) {
          timer = window.setTimeout(() => void capture(attempt + 1), 500);
          return;
        }
        finish({
          ...snapshot,
          status: "failed",
          captured_at: new Date().toISOString(),
          error: String(error).slice(0, 128)
        });
      }
    };
    timer = window.setTimeout(() => void capture(0), 600);
    return () => {
      cancelled = true;
      if (timer != null) window.clearTimeout(timer);
      if (snapshotCaptureRef.current === snapshot.instance_id) snapshotCaptureRef.current = null;
    };
  }, [wa, fingerprint, onFingerprintSnapshot]);
}
