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
  bluetooth: "deny",
  webrtc: "disabled",
  cpu_cores: 4,
  memory: 8,
  webgl_metadata: "software_renderer",
  webgpu: "disabled",
  webgl_image: "system_default",
  speech_voices: "restrict",
  battery: "restrict",
  do_not_track: "enabled",
  client_rects: "system_default",
  port_scan_protection: "restrict_local_probing",
  allowed_port_range: "blocked_all"
};

describe("wa-fingerprint-policy", () => {
  it("environmentUserAgent prefers custom UA and respects enabled=false", () => {
    expect(environmentUserAgent(baseFp)).toContain("Windows NT 10.0");
    expect(environmentUserAgent({ ...baseFp, user_agent: "  CustomUA/1.0  " })).toBe("CustomUA/1.0");
    expect(environmentUserAgent({ ...baseFp, enabled: false })).toContain("Macintosh");
  });

  it("fingerprintConfigDigest changes when policy fields change", () => {
    const a = fingerprintConfigDigest(baseFp);
    const b = fingerprintConfigDigest({ ...baseFp, webrtc: "system_default" });
    const c = fingerprintConfigDigest({ ...baseFp, bluetooth: "真实" });
    const d = fingerprintConfigDigest({ ...baseFp, webgpu: "system_default" });
    const e = fingerprintConfigDigest({ ...baseFp, port_scan_protection: "system_default" });
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toBe(d);
    expect(a).not.toBe(e);
    expect(fingerprintConfigDigest(baseFp)).toBe(a);
  });

  it("resolves bluetooth/webrtc policies", () => {
    expect(resolveBluetoothPolicy(baseFp)).toBe("block");
    expect(resolveBluetoothPolicy({ ...baseFp, bluetooth: "system_default" })).toBe("allow");
    expect(resolveWebrtcPolicy(baseFp)).toBe("disable");
    expect(resolveWebrtcPolicy({ ...baseFp, webrtc: "restrict_local_addresses" })).toBe("replace");
    expect(resolveWebrtcPolicy({ ...baseFp, webrtc: "system_default" })).toBe("passthrough");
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
    expect(script).not.toContain("getBoundingClientRect");
    expect(script).toContain("HX_PORT_SCAN_BLOCKED");
    expect(script).toContain("return 4");
    expect(script).toContain("return 8");
    expect(buildPrivacyApiInjection({ ...baseFp, enabled: false })).toContain("privacy:'off'");
  });

  it("keeps hardware values untouched for system_default", () => {
    const script = buildPrivacyApiInjection({ ...baseFp, cpu_cores: "system_default", memory: "system_default" });
    expect(script).not.toContain("hardwareConcurrency', function");
    expect(script).not.toContain("deviceMemory', function");
  });

  it("uses the saved snapshot values when system_default is resolved for an environment", () => {
    const script = buildPrivacyApiInjection({
      ...baseFp,
      cpu_cores: "system_default",
      memory: "system_default",
      snapshot: { hardware_concurrency: 6, device_memory: 8 }
    });
    expect(script).toContain("return 6");
    expect(script).toContain("return 8");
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
