import { describe, expect, it } from "vitest";
import {
  buildFingerprintProbeInjection,
  buildFingerprintRuntime,
  buildPrivacyApiInjection,
  buildWebRtcPolicyInjection,
  environmentUserAgent,
  fingerprintAuditSummary,
  fingerprintConfigDigest,
  parseAllowedPortRange,
  resolveBluetoothPolicy,
  resolveWebrtcPolicy
} from "../wa-fingerprint-policy.js";

const baseFp = {
  enabled: true,
  os: "Windows",
  user_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36",
  bluetooth: "隐私",
  webrtc: "禁用",
  cpu_cores: "自定义",
  memory: "自定义",
  webgl_metadata: "关闭硬件加速",
  webgpu: "禁用",
  webgl_image: "噪音",
  speech_voices: "隐私",
  battery: "隐私",
  do_not_track: "开启",
  client_rects: "替换",
  port_scan_protection: "开启",
  allowed_port_range: "1024-65535"
};

describe("wa-fingerprint-policy", () => {
  it("environmentUserAgent prefers custom UA and respects enabled=false", () => {
    expect(environmentUserAgent(baseFp)).toContain("Windows NT 10.0");
    expect(environmentUserAgent({ ...baseFp, user_agent: "  CustomUA/1.0  " })).toBe("CustomUA/1.0");
    expect(environmentUserAgent({ ...baseFp, enabled: false })).toContain("Macintosh");
  });

  it("fingerprintConfigDigest changes when policy fields change", () => {
    const a = fingerprintConfigDigest(baseFp);
    const b = fingerprintConfigDigest({ ...baseFp, webrtc: "真实" });
    const c = fingerprintConfigDigest({ ...baseFp, bluetooth: "真实" });
    const d = fingerprintConfigDigest({ ...baseFp, webgl_image: "真实" });
    const e = fingerprintConfigDigest({ ...baseFp, port_scan_protection: "关闭" });
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toBe(d);
    expect(a).not.toBe(e);
    expect(fingerprintConfigDigest(baseFp)).toBe(a);
  });

  it("resolves bluetooth/webrtc policies", () => {
    expect(resolveBluetoothPolicy(baseFp)).toBe("block");
    expect(resolveBluetoothPolicy({ ...baseFp, bluetooth: "真实" })).toBe("allow");
    expect(resolveWebrtcPolicy(baseFp)).toBe("disable");
    expect(resolveWebrtcPolicy({ ...baseFp, webrtc: "替换" })).toBe("replace");
    expect(resolveWebrtcPolicy({ ...baseFp, webrtc: "真实" })).toBe("passthrough");
    expect(resolveWebrtcPolicy({ ...baseFp, enabled: false })).toBe("passthrough");
  });

  it("buildWebRtcPolicyInjection emits disable / replace / passthrough scripts", () => {
    expect(buildWebRtcPolicyInjection("disable")).toContain("HX_WEBRTC_DISABLED");
    expect(buildWebRtcPolicyInjection("replace")).toContain("RTCPeerConnection");
    expect(buildWebRtcPolicyInjection("passthrough")).toContain("passthrough");
  });

  it("buildPrivacyApiInjection covers hardware and privacy APIs", () => {
    const script = buildPrivacyApiInjection(baseFp);
    expect(script).toContain("hardwareConcurrency");
    expect(script).toContain("deviceMemory");
    expect(script).toContain("SwiftShader");
    expect(script).toContain("getBattery");
    expect(script).toContain("getVoices");
    expect(script).toContain("getBoundingClientRect");
    expect(script).toContain("HX_PORT_SCAN_BLOCKED");
    expect(buildPrivacyApiInjection({ ...baseFp, enabled: false })).toContain("privacy:'off'");
  });

  it("parseAllowedPortRange reads min-max", () => {
    expect(parseAllowedPortRange("1024-65535")).toEqual({ min: 1024, max: 65535 });
    expect(parseAllowedPortRange("80-90")).toEqual({ min: 80, max: 90 });
  });

  it("buildFingerprintProbeInjection is readonly collector", () => {
    const script = buildFingerprintProbeInjection();
    expect(script).toContain("userAgent");
    expect(script).toContain("hardwareConcurrency");
    expect(script).toContain("WEBGL_debug_renderer_info");
    expect(script).toContain("__hxFingerprintWebrtc");
    expect(script).toContain("no_chat_text_logged");
    expect(script).not.toContain("innerText");
  });

  it("buildFingerprintRuntime returns verifiable snapshot without full secrets", () => {
    const runtime = buildFingerprintRuntime({
      partitionHash: "abc123",
      fingerprint: baseFp,
      uaApplied: baseFp.user_agent
    });
    expect(runtime.permission_handler).toBe(true);
    expect(runtime.privacy_injection).toBe(true);
    expect(runtime.bluetooth_policy).toBe("block");
    expect(runtime.webrtc_policy).toBe("disable");
    expect(runtime.partition_hash).toBe("abc123");
    expect(runtime.ua_applied.length).toBeLessThanOrEqual(97);
  });

  it("fingerprintAuditSummary omits full UA plaintext", () => {
    const summary = fingerprintAuditSummary(baseFp);
    expect(summary.config_digest).toBeTruthy();
    expect(summary.ua_len).toBe(baseFp.user_agent.length);
    expect(summary.ua_hash).toBeTruthy();
    expect(JSON.stringify(summary)).not.toContain(baseFp.user_agent);
  });
});
