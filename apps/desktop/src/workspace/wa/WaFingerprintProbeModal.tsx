import { Button, Alert, Modal } from "@hx/ui";
import type { FingerprintConfig } from "../../api/sessionEnvApi";
import type { FingerprintProbe } from "./types";
import { hardwareConsistency, hardwareExpectation } from "./helpers";

export interface WaFingerprintProbeModalProps {
  open: boolean;
  loading: boolean;
  probe: FingerprintProbe | null;
  fingerprint?: FingerprintConfig;
  onClose: () => void;
  onRetry: () => void;
}

export const WaFingerprintProbeModal = ({
  open,
  loading,
  probe,
  fingerprint,
  onClose,
  onRetry
}: WaFingerprintProbeModalProps) => (
  <Modal
    open={open}
    title="指纹检测"
    onClose={onClose}
    footer={
      <>
        <Button variant="secondary" onClick={onRetry} disabled={loading}>
          {loading ? "检测中…" : "重新检测"}
        </Button>
        <Button variant="primary" onClick={onClose}>
          关闭
        </Button>
      </>
    }
  >
    <Alert tone="info">读取当前 WA 页面实际看到的浏览器身份字段，用于验证指纹策略是否生效。不采集聊天正文。</Alert>
    {loading ? (
      <div style={{ marginTop: "var(--hx-space-3)" }}>检测中…</div>
    ) : probe?.ok === false ? (
      <div style={{ marginTop: "var(--hx-space-3)" }}>
        <Alert tone="danger">检测失败：{probe.error || "unknown"}</Alert>
      </div>
    ) : probe ? (
      <div className="hx-fp-probe" style={{ marginTop: "var(--hx-space-3)" }}>
        <table className="hx-fp-probe__table">
          <tbody>
            {(
              [
                ["检测时间", probe.probed_at],
                ["User Agent", probe.user_agent],
                ["Platform", probe.platform],
                ["Language", probe.language],
                ["Languages", (probe.languages || []).join(", ")],
                ["CPU 内核", probe.hardware_concurrency],
                ["CPU 配置", hardwareExpectation(fingerprint?.cpu_cores, "核")],
                ["CPU 一致性", hardwareConsistency(fingerprint?.cpu_cores, probe.hardware_concurrency)],
                ["内存 GB", probe.device_memory],
                ["内存配置", hardwareExpectation(fingerprint?.memory, "GB")],
                ["内存一致性", hardwareConsistency(fingerprint?.memory, probe.device_memory)],
                ["Do Not Track", probe.do_not_track],
                ["WebGL Vendor", probe.webgl_vendor],
                ["WebGL Renderer", probe.webgl_renderer],
                ["WebGPU", probe.webgpu],
                ["SpeechVoices 数量", probe.speech_voices_count],
                [
                  "电池",
                  probe.battery
                    ? `charging=${String(probe.battery.charging)} level=${String(probe.battery.level)}`
                    : "—"
                ],
                [
                  "屏幕",
                  probe.screen
                    ? `${probe.screen.width}x${probe.screen.height} @${probe.screen.device_pixel_ratio} dpr`
                    : "—"
                ],
                ["时区", probe.timezone],
                ["HX WebRTC 标记", probe.hx_webrtc_marker],
                ["HX Privacy 标记", probe.hx_privacy_marker],
                [
                  "ClientRect 样例",
                  probe.client_rect_sample
                    ? `${probe.client_rect_sample.width}x${probe.client_rect_sample.height}`
                    : "—"
                ],
                [
                  "出口 IP",
                  probe.network?.fetch_error
                    ? `获取失败: ${probe.network.fetch_error}`
                    : (probe.network?.ip ?? "—")
                ],
                [
                  "IP 归属",
                  probe.network && !probe.network.fetch_error
                    ? [probe.network.city, probe.network.region, probe.network.country]
                        .filter(Boolean)
                        .join(", ") || "—"
                    : "—"
                ],
                ["IP 运营商", probe.network?.org ?? "—"]
              ] as Array<[string, unknown]>
            ).map(([label, value]) => (
              <tr key={label}>
                <th>{label}</th>
                <td>{value == null || value === "" ? "—" : String(value)}</td>
              </tr>
            ))}
            {(() => {
              const ipTz = probe.network?.timezone ?? null;
              const browserTz = probe.timezone ?? null;
              const match = Boolean(ipTz && browserTz && ipTz === browserTz);
              const mismatch = Boolean(ipTz && browserTz && ipTz !== browserTz);
              return (
                <>
                  <tr>
                    <th>IP 时区</th>
                    <td>{ipTz ?? "—"}</td>
                  </tr>
                  <tr>
                    <th>时区一致性</th>
                    <td
                      style={{
                        color: match
                          ? "var(--hx-color-success, #16a34a)"
                          : mismatch
                            ? "var(--hx-color-danger, #dc2626)"
                            : undefined
                      }}
                    >
                      {match
                        ? `一致 (${browserTz})`
                        : mismatch
                          ? `不一致：浏览器 ${browserTz}，IP ${ipTz}`
                          : "—"}
                    </td>
                  </tr>
                </>
              );
            })()}
          </tbody>
        </table>
      </div>
    ) : null}
  </Modal>
);
