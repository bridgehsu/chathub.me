/**
 * WhatsApp 会话环境指纹策略：UA / 权限 / WebRTC / 隐私 API 注入。
 * 可从 main 与单测引用；注入脚本只含策略，不含聊天正文。
 * 定位：企业多账号隔离与隐私保护，非对抗平台风控。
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
  privacy_injection: boolean;
  permission_handler: true;
  rebuild_required: boolean;
  last_error?: string;
};

const DIGEST_KEYS = [
  "enabled",
  "os",
  "user_agent",
  "bluetooth",
  "webrtc",
  "cpu_cores",
  "memory",
  "webgl_metadata",
  "webgpu",
  "webgl_image",
  "speech_voices",
  "battery",
  "do_not_track",
  "client_rects",
  "port_scan_protection",
  "allowed_port_range",
  // 快照回写后需重建 WebContents，令“系统默认值”固化为该环境的具体实例值。
  "snapshot"
] as const;

const CHROME_MAJOR = (typeof process !== "undefined" && process.versions?.chrome
  ? process.versions.chrome
  : "130"
).split(".")[0];

export const DEFAULT_WA_USER_AGENT = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_MAJOR}.0.0.0 Safari/537.36`;

export function environmentUserAgent(fingerprint?: Record<string, unknown> | null): string {
  if (fingerprint?.enabled === false) return DEFAULT_WA_USER_AGENT;
  const custom = typeof fingerprint?.user_agent === "string" ? fingerprint.user_agent.trim() : "";
  if (custom) return custom;
  const resolved = fingerprint?.snapshot && typeof fingerprint.snapshot === "object"
    ? (fingerprint.snapshot as { user_agent?: unknown }).user_agent
    : undefined;
  if (typeof resolved === "string" && resolved.trim()) return resolved.trim();
  const os = fingerprint?.os === "Windows" ? "Windows NT 10.0; Win64; x64" : "Macintosh; Intel Mac OS X 10_15_7";
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_MAJOR}.0.0.0 Safari/537.36`;
}

/** 用于判断缓存 view 是否需要因指纹变更而重建。 */
export function fingerprintConfigDigest(fingerprint?: Record<string, unknown> | null): string {
  const fp = fingerprint && typeof fingerprint === "object" ? fingerprint : {};
  const payload = DIGEST_KEYS.map((key) => {
    if (key === "enabled") return fp.enabled === false ? "0" : "1";
    if (key === "user_agent") return String(fp.user_agent ?? "").trim();
    const value = fp[key];
    return value && typeof value === "object" ? JSON.stringify(value) : String(value ?? "");
  }).join("|");
  return createHash("sha256").update(payload).digest("hex").slice(0, 16);
}

function fpMode(fingerprint: Record<string, unknown> | null | undefined, key: string, fallback = "真实"): string {
  if (!fingerprint || fingerprint.enabled === false) return "真实";
  const v = fingerprint[key];
  return typeof v === "string" && v ? v : fallback;
}

function standardizedHardwareValue(fingerprint: Record<string, unknown> | null | undefined, key: string): number | null {
  const value = fingerprint?.[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (value !== "system_default") return null;
  const snapshot = fingerprint?.snapshot;
  if (!snapshot || typeof snapshot !== "object") return null;
  const captured = key === "cpu_cores"
    ? (snapshot as { hardware_concurrency?: unknown }).hardware_concurrency
    : (snapshot as { device_memory?: unknown }).device_memory;
  return typeof captured === "number" && Number.isFinite(captured) ? captured : null;
}

export function resolveBluetoothPolicy(fingerprint?: Record<string, unknown> | null): BluetoothPolicy {
  if (fingerprint?.enabled === false) return "allow";
  return fingerprint?.bluetooth === "deny" ? "block" : "allow";
}

export function resolveWebrtcPolicy(fingerprint?: Record<string, unknown> | null): WebrtcPolicy {
  if (fingerprint?.enabled === false) return "passthrough";
  const mode = String(fingerprint?.webrtc ?? "system_default");
  if (mode === "disabled") return "disable";
  if (mode === "restrict_local_addresses") return "replace";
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

export type PortRange = { min: number; max: number };

/** 解析允许端口范围，默认 1024-65535。 */
export function parseAllowedPortRange(raw?: unknown): PortRange {
  const text = typeof raw === "string" ? raw.trim() : "";
  const m = text.match(/^(\d{1,5})\s*-\s*(\d{1,5})$/);
  if (!m) return { min: 1024, max: 65535 };
  const min = Math.min(65535, Math.max(1, Number(m[1])));
  const max = Math.min(65535, Math.max(1, Number(m[2])));
  return min <= max ? { min, max } : { min: max, max: min };
}

function extractLocalhostPort(url: string): number | null {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (host !== "127.0.0.1" && host !== "localhost" && host !== "[::1]" && host !== "::1") return null;
    if (u.port) return Number(u.port);
    if (u.protocol === "https:") return 443;
    if (u.protocol === "http:") return 80;
    if (u.protocol === "ws:") return 80;
    if (u.protocol === "wss:") return 443;
    return null;
  } catch {
    return null;
  }
}

/**
 * 端口扫描保护：拦截访问本机且端口不在允许范围内的请求。
 * 仅用于降低页面探测本地服务的能力（隐私隔离）。
 */
export function applySessionPortScanProtection(
  ses: Session,
  fingerprint?: Record<string, unknown> | null
): void {
  if (!fingerprint || fingerprint.enabled === false) return;
  if (String(fingerprint.port_scan_protection ?? "system_default") !== "restrict_local_probing") return;
  try {
    ses.webRequest.onBeforeRequest(
      { urls: ["*://127.0.0.1/*", "*://localhost/*", "*://[::1]/*"] },
      (details, callback) => {
        const port = extractLocalhostPort(details.url);
        if (port != null) {
          callback({ cancel: true });
          return;
        }
        callback({});
      }
    );
  } catch {
    /* ignore */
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

/**
 * 页面侧隐私 API 注入：CPU/内存/WebGL/WebGPU/语音/电池/DNT/ClientRects。
 * 「真实」跳过对应补丁；enabled=false 时整段为 no-op 标记。
 */
export function buildPrivacyApiInjection(fingerprint?: Record<string, unknown> | null): string {
  if (!fingerprint || fingerprint.enabled === false) {
    return "(function(){try{window.__hxFingerprintPrivacy='off';}catch(e){}return{ok:true,privacy:'off'};})()";
  }
  const seed = fingerprintConfigDigest(fingerprint);
  const cpuVal = standardizedHardwareValue(fingerprint, "cpu_cores");
  const memVal = standardizedHardwareValue(fingerprint, "memory");
  const webglMeta = fpMode(fingerprint, "webgl_metadata");
  const webgpu = fpMode(fingerprint, "webgpu", "system_default");
  const webglImage = fpMode(fingerprint, "webgl_image", "system_default");
  const voices = fpMode(fingerprint, "speech_voices", "system_default");
  const battery = fpMode(fingerprint, "battery", "system_default");
  const dnt = fpMode(fingerprint, "do_not_track", "enabled");
  const rects = fpMode(fingerprint, "client_rects", "system_default");
  const portScan = fpMode(fingerprint, "port_scan_protection", "system_default");

  const patchCpu = cpuVal !== null;
  const patchMem = memVal !== null;
  const patchWebglMeta = webglMeta === "software_renderer";
  const softWebgl = webglMeta === "software_renderer";
  const patchWebgpu = webgpu === "disabled";
  const disableWebgpu = webgpu === "disabled";
  const patchWebglImage = webglImage === "stable_noise";
  const patchVoices = voices === "restrict";
  const patchBattery = battery === "restrict";
  const patchDnt = dnt === "enabled" || dnt === "disabled";
  const dntValue = dnt === "enabled" ? "1" : "0";
  const patchRects = rects === "replace";
  const patchPortScan = portScan === "restrict_local_probing";
  const os = typeof fingerprint.os === "string" ? fingerprint.os : "";
  const platformValue = os === "Windows" ? "Win32" : "MacIntel";
  const patchPlatform = os === "Windows" || os === "macOS";
  // 用户配置的 WebGL vendor/renderer，非空时注入覆盖系统值
  const configWebglVendor = typeof fingerprint.webgl_vendor === "string" ? fingerprint.webgl_vendor.trim() : "";
  const configWebglRenderer = typeof fingerprint.webgl_renderer === "string" ? fingerprint.webgl_renderer.trim() : "";
  const patchWebglCustom = (configWebglVendor !== "" || configWebglRenderer !== "") && !softWebgl;

  return `(function(){
    try {
      var seed = ${JSON.stringify(seed)};
      function def(obj, key, getter) {
        try {
          Object.defineProperty(obj, key, { configurable: true, enumerable: true, get: getter });
        } catch (e) {}
      }
      function hash(s) {
        var h = 2166136261;
        for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
        return h >>> 0;
      }
      var seedNum = hash(seed);

      ${patchCpu ? `def(Navigator.prototype, 'hardwareConcurrency', function(){ return ${cpuVal}; });` : ""}
      ${patchMem ? `def(Navigator.prototype, 'deviceMemory', function(){ return ${memVal}; });` : ""}

      ${
        patchPlatform
          ? `var __hxPlatform = ${JSON.stringify(platformValue)};
      def(Navigator.prototype, 'platform', function(){ return __hxPlatform; });
      try {
        var __hxUad = navigator.userAgentData;
        if (__hxUad) { def(Object.getPrototypeOf(__hxUad), 'platform', function(){ return __hxPlatform; }); }
      } catch (ePf) {}`
          : ""
      }

      ${
        patchDnt
          ? `def(Navigator.prototype, 'doNotTrack', function(){ return ${JSON.stringify(dntValue)}; });
      try { def(window, 'doNotTrack', function(){ return ${JSON.stringify(dntValue)}; }); } catch (e0) {}`
          : ""
      }

      ${
        patchVoices
          ? `try {
        if (window.speechSynthesis) {
          window.speechSynthesis.getVoices = function(){ return []; };
          window.speechSynthesis.addEventListener('voiceschanged', function(){});
        }
      } catch (e1) {}`
          : ""
      }

      ${
        patchBattery
          ? `try {
        def(Navigator.prototype, 'getBattery', function(){ return undefined; });
      } catch (e2) {}`
          : ""
      }

      ${
        patchWebgpu
          ? disableWebgpu
            ? `try { def(Navigator.prototype, 'gpu', function(){ return undefined; }); } catch (e3) {}`
            : `try {
        var gpu = navigator.gpu;
        if (gpu && gpu.requestAdapter) {
          var origReq = gpu.requestAdapter.bind(gpu);
          gpu.requestAdapter = function(){ return Promise.resolve(null); };
        }
      } catch (e4) {}`
          : ""
      }

      ${
        patchWebglMeta || patchWebglImage || patchWebglCustom
          ? `(function(){
        var VENDOR = 0x1F00;
        var RENDERER = 0x1F01;
        var UNMASKED_VENDOR = 0x9245;
        var UNMASKED_RENDERER = 0x9246;
        var soft = ${softWebgl ? "true" : "false"};
        var vendorStr = soft ? 'Google Inc.' : ${JSON.stringify(configWebglVendor)};
        var rendererStr = soft ? 'Google SwiftShader' : ${JSON.stringify(configWebglRenderer)};
        var noiseOn = ${patchWebglImage ? "true" : "false"};

        function wrapCtx(proto) {
          if (!proto || proto.__hxFpWebgl) return;
          proto.__hxFpWebgl = true;
          var origGet = proto.getParameter;
          if (origGet && (soft || ${patchWebglCustom ? "true" : "false"})) {
            proto.getParameter = function(pname) {
              if (pname === UNMASKED_VENDOR || pname === VENDOR) return vendorStr || origGet.call(this, pname);
              if (pname === UNMASKED_RENDERER || pname === RENDERER) return rendererStr || origGet.call(this, pname);
              return origGet.call(this, pname);
            };
          }
          if (noiseOn && proto.readPixels) {
            var origRead = proto.readPixels;
            proto.readPixels = function() {
              var ret = origRead.apply(this, arguments);
              try {
                var buf = arguments[6];
                if (buf && buf.length) {
                  var i = seedNum % buf.length;
                  buf[i] = (buf[i] + 1) & 0xff;
                }
              } catch (e5) {}
              return ret;
            };
          }
        }
        try {
          if (window.WebGLRenderingContext) wrapCtx(WebGLRenderingContext.prototype);
          if (window.WebGL2RenderingContext) wrapCtx(WebGL2RenderingContext.prototype);
        } catch (e6) {}
      })();`
          : ""
      }

      ${
        patchRects
          ? `(function(){
        function jitter(v, i) {
          var n = ((seedNum >>> (i % 16)) & 7) * 0.001;
          return v + n;
        }
        function wrapRect(fn) {
          return function() {
            var r = fn.apply(this, arguments);
            if (!r) return r;
            if (typeof DOMRect === 'function' && r instanceof DOMRect) {
              return new DOMRect(jitter(r.x,1), jitter(r.y,2), jitter(r.width,3), jitter(r.height,4));
            }
            return {
              x: jitter(r.x||r.left||0,1), y: jitter(r.y||r.top||0,2),
              width: jitter(r.width||0,3), height: jitter(r.height||0,4),
              top: jitter(r.top||0,2), left: jitter(r.left||0,1),
              bottom: jitter(r.bottom||0,5), right: jitter(r.right||0,6),
              toJSON: function(){ return this; }
            };
          };
        }
        try {
          if (Element.prototype.getBoundingClientRect) {
            Element.prototype.getBoundingClientRect = wrapRect(Element.prototype.getBoundingClientRect);
          }
          if (Element.prototype.getClientRects) {
            var origList = Element.prototype.getClientRects;
            Element.prototype.getClientRects = function() {
              var list = origList.apply(this, arguments);
              var out = [];
              for (var i = 0; i < list.length; i++) {
                var r = list[i];
                out.push({
                  x: jitter(r.x||r.left||0,1), y: jitter(r.y||r.top||0,2),
                  width: jitter(r.width||0,3), height: jitter(r.height||0,4),
                  top: jitter(r.top||0,2), left: jitter(r.left||0,1),
                  bottom: jitter(r.bottom||0,5), right: jitter(r.right||0,6)
                });
              }
              out.item = function(i){ return out[i] || null; };
              return out;
            };
          }
        } catch (e7) {}
      })();`
          : ""
      }

      ${
        patchPortScan
          ? `(function(){
        function blocked(url) {
          try {
            var u = new URL(String(url), location.href);
            var h = (u.hostname || '').toLowerCase();
            if (h !== '127.0.0.1' && h !== 'localhost' && h !== '[::1]' && h !== '::1') return false;
            return true;
          } catch (e) { return false; }
        }
        try {
          var OF = window.fetch;
          if (OF) {
            window.fetch = function(input, init) {
              var url = typeof input === 'string' ? input : (input && input.url);
              if (blocked(url)) return Promise.reject(new TypeError('HX_PORT_SCAN_BLOCKED'));
              return OF.apply(this, arguments);
            };
          }
        } catch (e8) {}
        try {
          var XO = XMLHttpRequest.prototype.open;
          XMLHttpRequest.prototype.open = function() {
            if (blocked(arguments[1])) throw new Error('HX_PORT_SCAN_BLOCKED');
            return XO.apply(this, arguments);
          };
        } catch (e9) {}
        try {
          var WS = window.WebSocket;
          if (WS) {
            window.WebSocket = function(url, protocols) {
              if (blocked(url)) throw new Error('HX_PORT_SCAN_BLOCKED');
              return protocols !== undefined ? new WS(url, protocols) : new WS(url);
            };
            window.WebSocket.prototype = WS.prototype;
          }
        } catch (e10) {}
      })();`
          : ""
      }

      window.__hxFingerprintPrivacy = 'on';
    } catch (e) {
      try { window.__hxFingerprintPrivacy = 'error'; } catch (e8) {}
    }
    return { ok: true, privacy: 'on', seed: ${JSON.stringify(seed)} };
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
    privacy_injection: fp?.enabled !== false,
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
    cpu_cores: String(fp.cpu_cores ?? ""),
    memory: String(fp.memory ?? ""),
    webgl_metadata: String(fp.webgl_metadata ?? ""),
    webgpu: String(fp.webgpu ?? ""),
    webgl_image: String(fp.webgl_image ?? ""),
    speech_voices: String(fp.speech_voices ?? ""),
    battery: String(fp.battery ?? ""),
    client_rects: String(fp.client_rects ?? ""),
    config_digest: fingerprintConfigDigest(fp),
    ua_len: ua.length,
    ua_hash: ua ? createHash("sha256").update(ua).digest("hex").slice(0, 12) : null,
    no_chat_text_logged: true
  };
}

export type NetworkProbeResult = {
  ip?: string | null;
  country?: string | null;
  region?: string | null;
  city?: string | null;
  org?: string | null;
  timezone?: string | null;
  fetch_error?: string;
};

export type FingerprintProbeResult = {
  ok: boolean;
  probed_at: string;
  user_agent: string;
  platform: string;
  language: string;
  languages: string[];
  hardware_concurrency: number | null;
  device_memory: number | null;
  do_not_track: string | null;
  webgl_vendor: string | null;
  webgl_renderer: string | null;
  webgpu: "present" | "absent" | "unknown";
  speech_voices_count: number | null;
  battery: { charging: boolean | null; level: number | null } | null;
  screen: { width: number; height: number; color_depth: number; device_pixel_ratio: number };
  timezone: string;
  hx_webrtc_marker: string | null;
  hx_privacy_marker: string | null;
  client_rect_sample: { width: number; height: number } | null;
  network?: NetworkProbeResult | null;
  error?: string;
};

/**
 * 只读采集当前页面实际看到的指纹相关字段（验证策略是否生效）。
 * 不读取聊天正文，不改 DOM。
 */
export function buildFingerprintProbeInjection(): string {
  return `(async function(){
    function safe(fn, fallback) {
      try { return fn(); } catch (e) { return fallback; }
    }
    var ua = safe(function(){ return String(navigator.userAgent || ''); }, '');
    var platform = safe(function(){ return String(navigator.platform || ''); }, '');
    var language = safe(function(){ return String(navigator.language || ''); }, '');
    var languages = safe(function(){
      return Array.isArray(navigator.languages) ? navigator.languages.map(String).slice(0, 8) : [];
    }, []);
    var cores = safe(function(){
      return typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : null;
    }, null);
    var mem = safe(function(){
      return typeof navigator.deviceMemory === 'number' ? navigator.deviceMemory : null;
    }, null);
    var dnt = safe(function(){
      var v = navigator.doNotTrack;
      return v == null ? null : String(v);
    }, null);

    var webglVendor = null, webglRenderer = null;
    safe(function(){
      var canvas = document.createElement('canvas');
      var gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
      if (!gl) return;
      var dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) {
        webglVendor = String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || '');
        webglRenderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
      } else {
        webglVendor = String(gl.getParameter(gl.VENDOR) || '');
        webglRenderer = String(gl.getParameter(gl.RENDERER) || '');
      }
    }, null);

    var webgpu = safe(function(){
      if (!('gpu' in navigator)) return 'absent';
      return navigator.gpu ? 'present' : 'absent';
    }, 'unknown');

    var voicesCount = safe(function(){
      if (!window.speechSynthesis || !speechSynthesis.getVoices) return null;
      return speechSynthesis.getVoices().length;
    }, null);

    var battery = null;
    try {
      if (navigator.getBattery) {
        var b = await Promise.race([
          navigator.getBattery(),
          new Promise(function(resolve){ setTimeout(function(){ resolve(null); }, 300); })
        ]);
        if (b) {
          battery = {
            charging: typeof b.charging === 'boolean' ? b.charging : null,
            level: typeof b.level === 'number' ? b.level : null
          };
        }
      }
    } catch (e1) { battery = null; }

    var rect = safe(function(){
      var el = document.createElement('div');
      el.style.cssText = 'position:fixed;left:0;top:0;width:100px;height:50px;opacity:0;pointer-events:none;';
      document.documentElement.appendChild(el);
      var r = el.getBoundingClientRect();
      el.remove();
      return { width: r.width, height: r.height };
    }, null);

    return {
      ok: true,
      probed_at: new Date().toISOString(),
      user_agent: ua,
      platform: platform,
      language: language,
      languages: languages,
      hardware_concurrency: cores,
      device_memory: mem,
      do_not_track: dnt,
      webgl_vendor: webglVendor,
      webgl_renderer: webglRenderer,
      webgpu: webgpu,
      speech_voices_count: voicesCount,
      battery: battery,
      screen: {
        width: safe(function(){ return screen.width; }, 0),
        height: safe(function(){ return screen.height; }, 0),
        color_depth: safe(function(){ return screen.colorDepth; }, 0),
        device_pixel_ratio: safe(function(){ return window.devicePixelRatio || 1; }, 1)
      },
      timezone: safe(function(){ return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; }, ''),
      hx_webrtc_marker: safe(function(){ return window.__hxFingerprintWebrtc ? String(window.__hxFingerprintWebrtc) : null; }, null),
      hx_privacy_marker: safe(function(){ return window.__hxFingerprintPrivacy ? String(window.__hxFingerprintPrivacy) : null; }, null),
      client_rect_sample: rect,
      no_chat_text_logged: true
    };
  })()`;
}
