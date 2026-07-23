/**
 * WhatsApp 会话环境指纹策略：UA / 权限 / WebRTC。
 * 可从 main 与单测引用；注入脚本只含策略，不含聊天正文。
 */
import { createHash } from "node:crypto";
import type { Session } from "electron";

export type BluetoothPolicy = "block" | "allow";
export type WebrtcPolicy = "disable" | "replace" | "passthrough";

export type FingerprintRuntime = {
  applied_at: string;
  partition_hash: string;
  config_digest: string;
  enabled: boolean;
  ua_applied: string;
  bluetooth_policy: BluetoothPolicy;
  webrtc_policy: WebrtcPolicy;
  permission_handler: true;
  rebuild_required: boolean;
  last_error?: string;
};

const CHROME_MAJOR = (typeof process !== "undefined" && process.versions?.chrome
  ? process.versions.chrome
  : "130"
).split(".")[0];

export const DEFAULT_WA_USER_AGENT = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_MAJOR}.0.0.0 Safari/537.36`;

export function environmentUserAgent(fingerprint?: Record<string, unknown> | null): string {
  if (fingerprint?.enabled === false) return DEFAULT_WA_USER_AGENT;
  const custom = typeof fingerprint?.user_agent === "string" ? fingerprint.user_agent.trim() : "";
  if (custom) return custom;
  const os = fingerprint?.os === "Windows" ? "Windows NT 10.0; Win64; x64" : "Macintosh; Intel Mac OS X 10_15_7";
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_MAJOR}.0.0.0 Safari/537.36`;
}

/** 用于判断缓存 view 是否需要因指纹变更而重建。 */
export function fingerprintConfigDigest(fingerprint?: Record<string, unknown> | null): string {
  const fp = fingerprint && typeof fingerprint === "object" ? fingerprint : {};
  const payload = [
    fp.enabled === false ? "0" : "1",
    String(fp.os ?? ""),
    String(fp.user_agent ?? "").trim(),
    String(fp.bluetooth ?? ""),
    String(fp.webrtc ?? "")
  ].join("|");
  return createHash("sha256").update(payload).digest("hex").slice(0, 16);
}

export function resolveBluetoothPolicy(fingerprint?: Record<string, unknown> | null): BluetoothPolicy {
  if (fingerprint?.enabled === false) return "allow";
  return fingerprint?.bluetooth === "隐私" ? "block" : "allow";
}

export function resolveWebrtcPolicy(fingerprint?: Record<string, unknown> | null): WebrtcPolicy {
  if (fingerprint?.enabled === false) return "passthrough";
  const mode = String(fingerprint?.webrtc ?? "真实");
  if (mode === "禁用") return "disable";
  if (mode === "替换") return "replace";
  return "passthrough";
}

function isBluetoothPermission(permission: string): boolean {
  const p = permission.toLowerCase();
  return p === "bluetooth" || p.includes("bluetooth");
}

function isMediaPermission(permission: string): boolean {
  const p = permission.toLowerCase();
  return p === "media" || p === "microphone" || p === "camera" || p === "display-capture";
}

/** 在 session 上安装权限策略（蓝牙 / WebRTC-禁用时的 media）。 */
export function applySessionPermissionPolicy(ses: Session, fingerprint?: Record<string, unknown> | null): void {
  const bluetooth = resolveBluetoothPolicy(fingerprint);
  const webrtc = resolveWebrtcPolicy(fingerprint);
  const decide = (permission: string): boolean => {
    if (bluetooth === "block" && isBluetoothPermission(permission)) return false;
    if (webrtc === "disable" && isMediaPermission(permission)) return false;
    return true;
  };
  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(decide(String(permission)));
  });
  try {
    ses.setPermissionCheckHandler((_wc, permission) => decide(String(permission)));
  } catch {
    /* older Electron may lack check handler */
  }
}

/**
 * 页面侧 WebRTC 策略注入（在文档加载前 executeJavaScript / did-start-navigation）。
 * disable：阻断 RTCPeerConnection；replace：过滤 host/srflx 私网 ICE。
 */
export function buildWebRtcPolicyInjection(policy: WebrtcPolicy): string {
  if (policy === "passthrough") {
    return "(function(){try{window.__hxFingerprintWebrtc='passthrough';}catch(e){}return{ok:true,webrtc:'passthrough'};})()";
  }
  if (policy === "disable") {
    return `(function(){
      try {
        var Blocked = function(){ throw new Error('HX_WEBRTC_DISABLED'); };
        Blocked.prototype = {};
        window.RTCPeerConnection = Blocked;
        window.webkitRTCPeerConnection = Blocked;
        if (window.RTCIceCandidate) {
          /* leave stub */
        }
        window.__hxFingerprintWebrtc = 'disable';
      } catch (e) {}
      return { ok: true, webrtc: 'disable' };
    })()`;
  }
  // replace：过滤私网/本机 ICE 候选，降低本地 IP 泄露
  return `(function(){
    try {
      var Orig = window.RTCPeerConnection || window.webkitRTCPeerConnection;
      if (!Orig) { window.__hxFingerprintWebrtc='replace'; return { ok:true, webrtc:'replace', reason:'no_rpc' }; }
      function isPrivateIp(ip) {
        if (!ip) return false;
        if (ip === '::1' || ip === '127.0.0.1') return true;
        if (/^10\\./.test(ip) || /^192\\.168\\./.test(ip) || /^172\\.(1[6-9]|2\\d|3[0-1])\\./.test(ip)) return true;
        if (/^fc/i.test(ip) || /^fd/i.test(ip) || /^fe80:/i.test(ip)) return true;
        return false;
      }
      function shouldDropCandidate(cand) {
        try {
          var s = typeof cand === 'string' ? cand : (cand && cand.candidate) || '';
          if (!s) return false;
          if (/ typ host /i.test(s) || / typ srflx /i.test(s)) {
            var m = s.match(/ ((?:\\d{1,3}\\.){3}\\d{1,3}|[a-fA-F0-9:]+)/);
            var ip = m && m[1] ? m[1] : '';
            if (isPrivateIp(ip) || / typ host /i.test(s)) return true;
          }
          return false;
        } catch (e) { return false; }
      }
      function Wrapped(config, constraints) {
        var pc = new Orig(config, constraints);
        var origAdd = pc.addIceCandidate && pc.addIceCandidate.bind(pc);
        if (origAdd) {
          pc.addIceCandidate = function(cand, success, failure) {
            if (shouldDropCandidate(cand)) {
              if (typeof success === 'function') success();
              return Promise.resolve();
            }
            return origAdd(cand, success, failure);
          };
        }
        var origOnicecandidate = null;
        try {
          Object.defineProperty(pc, 'onicecandidate', {
            configurable: true,
            get: function(){ return origOnicecandidate; },
            set: function(fn){
              origOnicecandidate = fn;
              pc.addEventListener('icecandidate', function(ev){
                if (ev && ev.candidate && shouldDropCandidate(ev.candidate)) {
                  try { Object.defineProperty(ev, 'candidate', { value: null }); } catch (e2) {}
                }
                if (typeof origOnicecandidate === 'function') origOnicecandidate.call(pc, ev);
              });
            }
          });
        } catch (e3) {}
        return pc;
      }
      Wrapped.prototype = Orig.prototype;
      window.RTCPeerConnection = Wrapped;
      window.webkitRTCPeerConnection = Wrapped;
      window.__hxFingerprintWebrtc = 'replace';
    } catch (e) {}
    return { ok: true, webrtc: 'replace' };
  })()`;
}

export function buildFingerprintRuntime(input: {
  partitionHash: string;
  fingerprint?: Record<string, unknown> | null;
  uaApplied: string;
  rebuildRequired?: boolean;
  lastError?: string;
}): FingerprintRuntime {
  const fp = input.fingerprint;
  const ua = input.uaApplied || "";
  return {
    applied_at: new Date().toISOString(),
    partition_hash: input.partitionHash,
    config_digest: fingerprintConfigDigest(fp),
    enabled: fp?.enabled !== false,
    ua_applied: ua.length > 96 ? ua.slice(0, 96) + "…" : ua,
    bluetooth_policy: resolveBluetoothPolicy(fp),
    webrtc_policy: resolveWebrtcPolicy(fp),
    permission_handler: true,
    rebuild_required: input.rebuildRequired === true,
    ...(input.lastError ? { last_error: input.lastError } : {})
  };
}

/** 审计用摘要：不含完整 UA。 */
export function fingerprintAuditSummary(fingerprint?: Record<string, unknown> | null): Record<string, unknown> {
  const fp = fingerprint && typeof fingerprint === "object" ? fingerprint : {};
  const ua = typeof fp.user_agent === "string" ? fp.user_agent : "";
  return {
    enabled: fp.enabled !== false,
    os: String(fp.os ?? ""),
    bluetooth: String(fp.bluetooth ?? ""),
    webrtc: String(fp.webrtc ?? ""),
    config_digest: fingerprintConfigDigest(fp),
    ua_len: ua.length,
    ua_hash: ua ? createHash("sha256").update(ua).digest("hex").slice(0, 12) : null,
    no_chat_text_logged: true
  };
}
