/**
 * 将 HX 外壳主题同步到 WhatsApp / Telegram Web 原生主题。
 * WA 现代版主题存在 UserPrefs（非仅 localStorage）；须找到 setTheme 写入后再 reload。
 */

import { nativeTheme } from "electron";

export type HxWebTheme = "light" | "dark";

/** Telegram Web 内置主题（Figma pad 译发确认四套） */
export type TgConfirmThemeId = "night" | "classic" | "day" | "dark";

export type ConfirmChromePalette = {
  mode: HxWebTheme;
  platform: "whatsapp" | "telegram";
  tgTheme?: TgConfirmThemeId;
  bg: string;
  border: string;
  boxBorder: string;
  text: string;
  muted: string;
  secondary: string;
  pillBg: string;
  pillBorder: string;
  pairBorder: string;
  chipBg: string;
  chipBorder: string;
  chipText: string;
  sendBg: string;
  warn: string;
  cancelColor: string;
  via?: string;
  accentSampled?: boolean;
};

let preferredTheme: HxWebTheme = "dark";

export function getPreferredWebTheme(): HxWebTheme {
  return preferredTheme;
}

export function setPreferredWebTheme(theme: HxWebTheme): void {
  preferredTheme = theme === "light" ? "light" : "dark";
  // WA「跟随系统」时依赖 Chromium prefers-color-scheme
  try {
    nativeTheme.themeSource = preferredTheme;
  } catch {
    /* ignore */
  }
}

/** WebContentsView 底色，避免主题切换时露出错误色块 */
export function webThemeViewBackground(theme: HxWebTheme): string {
  return theme === "light" ? "#f0f2f5" : "#0b1220";
}

function withAccent(
  base: Omit<ConfirmChromePalette, "sendBg" | "chipBg" | "chipBorder" | "chipText"> & {
    sendBg: string;
    chipBg: string;
    chipBorder: string;
    chipText: string;
  },
  accent?: string | null
): ConfirmChromePalette {
  const a = typeof accent === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(accent.trim()) ? accent.trim() : null;
  if (!a) return { ...base, accentSampled: false };
  const light = base.mode === "light";
  return {
    ...base,
    sendBg: a,
    chipBg: light ? `${a}1a` : "#fcfeff",
    chipBorder: light ? `${a}33` : "#313334",
    chipText: light ? a : "#141414",
    accentSampled: true
  };
}

/** WA 黑白 + TG 四主题 Figma 默认色；accent 可被输入区按钮实测色覆盖 */
export function resolveConfirmChromePalette(input: {
  platform: "whatsapp" | "telegram";
  mode?: HxWebTheme;
  tgTheme?: TgConfirmThemeId | null;
  accent?: string | null;
  via?: string;
}): ConfirmChromePalette {
  const platform = input.platform === "telegram" ? "telegram" : "whatsapp";
  if (platform === "whatsapp") {
    const dark = (input.mode || "dark") === "dark";
    return withAccent(
      {
        mode: dark ? "dark" : "light",
        platform: "whatsapp",
        bg: dark ? "#1b1f21" : "#fefefe",
        border: dark ? "#2e3536" : "#ececec",
        boxBorder: dark ? "#2a2f30" : "#ececec",
        text: dark ? "#ffffff" : "#000000",
        muted: dark ? "#c7c7c7" : "#000000",
        secondary: "#89898b",
        pillBg: dark ? "#222628" : "#f9f9f9",
        pillBorder: dark ? "#313334" : "#ececec",
        pairBorder: dark ? "#313334" : "#ececec",
        chipBg: dark ? "#fcfeff" : "#eefff0",
        chipBorder: dark ? "#313334" : "#c6dfcb",
        chipText: dark ? "#141414" : "#1fa655",
        sendBg: "#1fa655",
        warn: "#97464d",
        cancelColor: "#c7c7c7",
        via: input.via
      },
      input.accent
    );
  }
  const id: TgConfirmThemeId =
    input.tgTheme === "classic" || input.tgTheme === "day" || input.tgTheme === "dark" || input.tgTheme === "night"
      ? input.tgTheme
      : (input.mode || "dark") === "light"
        ? "day"
        : "night";
  const table: Record<TgConfirmThemeId, Omit<ConfirmChromePalette, "platform" | "tgTheme" | "via" | "accentSampled">> = {
    night: {
      mode: "dark",
      bg: "#1b1f21",
      border: "#2e3536",
      boxBorder: "#2a2f30",
      text: "#ffffff",
      muted: "#c7c7c7",
      secondary: "#89898b",
      pillBg: "#222628",
      pillBorder: "#313334",
      pairBorder: "#313334",
      chipBg: "#fcfeff",
      chipBorder: "#313334",
      chipText: "#141414",
      sendBg: "#715ed8",
      warn: "#97464d",
      cancelColor: "#c7c7c7"
    },
    classic: {
      mode: "light",
      bg: "#fefefe",
      border: "#ececec",
      boxBorder: "#ececec",
      text: "#000000",
      muted: "#000000",
      secondary: "#89898b",
      pillBg: "#f9f9f9",
      pillBorder: "#ececec",
      pairBorder: "#ececec",
      chipBg: "rgba(176,72,207,0.1)",
      chipBorder: "rgba(176,72,207,0.2)",
      chipText: "#b048cf",
      sendBg: "#b048cf",
      warn: "#97464d",
      cancelColor: "#c7c7c7"
    },
    day: {
      mode: "light",
      bg: "#fefefe",
      border: "#ececec",
      boxBorder: "#ececec",
      text: "#000000",
      muted: "#000000",
      secondary: "#89898b",
      pillBg: "#f9f9f9",
      pillBorder: "#ececec",
      pairBorder: "#ececec",
      chipBg: "rgba(76,106,199,0.1)",
      chipBorder: "rgba(76,106,199,0.2)",
      chipText: "#4c6ac7",
      sendBg: "#4c6ac7",
      warn: "#97464d",
      cancelColor: "#c7c7c7"
    },
    dark: {
      mode: "dark",
      bg: "#162417",
      border: "#2e3536",
      boxBorder: "#2a2f30",
      text: "#ffffff",
      muted: "#c7c7c7",
      secondary: "#89898b",
      pillBg: "rgba(34,38,40,0.5)",
      pillBorder: "#313334",
      pairBorder: "#313334",
      chipBg: "#fcfeff",
      chipBorder: "#313334",
      chipText: "#141414",
      sendBg: "#21a020",
      warn: "#97464d",
      cancelColor: "#c7c7c7"
    }
  };
  const base = table[id];
  return withAccent(
    {
      ...base,
      platform: "telegram",
      tgTheme: id,
      via: input.via
    },
    input.accent
  );
}

/**
 * 探测 Telegram 当前主题（night/classic/day/dark）+ 输入区主色按钮实测色。
 *
 * 实机：HX 常把 html 打上 night/dark、body 刷成近黑，data-theme/hx_ui_theme 也残留不可信。
 * 原生主题切换仍会改变发送钮颜色，因此以发送钮 accent 为第一信号：
 * - 紫 #8774e1 → night
 * - 纯蓝 #0088ff → dark
 * - 其它蓝（#3390ec / #2d7ed5 等）→ day（浅色面板，含「日光白」）
 * - 绿 → dark；品红 → classic
 */
export function buildTelegramThemeProbeInjection(): string {
  return `(() => {
  function rgbToHex(css) {
    if (!css) return null;
    var m = String(css).match(/rgba?\\((\\d+)[,\\s]+(\\d+)[,\\s]+(\\d+)/i);
    if (!m) return null;
    function h(n) { var s = Number(n).toString(16); return s.length < 2 ? "0" + s : s; }
    return "#" + h(m[1]) + h(m[2]) + h(m[3]);
  }
  function parseRgb(css) {
    if (!css) return null;
    var m = String(css).match(/rgba?\\((\\d+)[,\\s]+(\\d+)[,\\s]+(\\d+)/i);
    if (!m) return null;
    return { r: +m[1], g: +m[2], b: +m[3] };
  }
  function luminance(css) {
    var p = parseRgb(css);
    if (!p) return null;
    return 0.2126 * (p.r / 255) + 0.7152 * (p.g / 255) + 0.0722 * (p.b / 255);
  }
  function bgOf(el) {
    if (!el) return null;
    try {
      var c = getComputedStyle(el).backgroundColor;
      if (c && c !== "transparent" && c !== "rgba(0, 0, 0, 0)") return c;
    } catch (e) {}
    return null;
  }
  function accentKind(hex) {
    if (!hex) return "unknown";
    var m = String(hex).match(/#([0-9a-f]{6})/i);
    if (!m) return "unknown";
    var n = parseInt(m[1], 16);
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b);
    var d = max - min;
    if (d < 18) return "unknown";
    var hue = 0;
    if (max === r) hue = ((g - b) / d) % 6;
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    hue = Math.round(hue * 60);
    if (hue < 0) hue += 360;
    if (hue >= 80 && hue <= 160 && g >= r && g >= b) return "green";
    if (hue >= 280 && hue <= 330 && r > 100 && b > 100) return "magenta";
    if (hue >= 240 && hue < 280 && b >= r) return "purple";
    if (hue >= 190 && hue < 250) return "blue";
    return "unknown";
  }
  /** TG Dark 默认主色 #0088ff：R≈0、B≈255 */
  function isTelegramDarkBlue(hex) {
    var m = String(hex || "").match(/#([0-9a-f]{6})/i);
    if (!m) return false;
    var n = parseInt(m[1], 16);
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return r <= 24 && b >= 230 && g >= 100 && g <= 190;
  }
  function pickAccent() {
    var sels = [
      "button.btn-icon.rp.send",
      "button.btn-circle.btn-send",
      ".btn-send",
      ".btn-primary.btn-circle",
      ".new-message-bot-commands",
      ".btn-icon.toggle-emoticons",
      ".btn-menu-toggle",
      "button.btn-icon.rp"
    ];
    for (var i = 0; i < sels.length; i++) {
      try {
        var nodes = document.querySelectorAll(sels[i]);
        for (var j = 0; j < nodes.length; j++) {
          var el = nodes[j];
          var r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
          if (r && (r.width < 20 || r.height < 20)) continue;
          var css = bgOf(el);
          var hex = rgbToHex(css);
          if (!hex) continue;
          var m = hex.match(/#([0-9a-f]{6})/i);
          if (!m) continue;
          var n = parseInt(m[1], 16);
          var rr = (n >> 16) & 255, gg = (n >> 8) & 255, bb = n & 255;
          var max = Math.max(rr, gg, bb), min = Math.min(rr, gg, bb);
          if (max - min < 12 && max > 220) continue;
          if (max - min < 12 && max < 40) continue;
          return { accent: hex, accent_sel: sels[i], accent_bg: css };
        }
      } catch (e2) {}
    }
    try {
      var cs = getComputedStyle(document.documentElement);
      var v = cs.getPropertyValue("--primary-color") || cs.getPropertyValue("--color-primary");
      var hx = rgbToHex(v.trim()) || (v.trim().indexOf("#") === 0 ? v.trim() : null);
      if (hx) return { accent: hx, accent_sel: "css_var", accent_bg: v.trim() };
    } catch (e3) {}
    return { accent: null, accent_sel: "", accent_bg: null };
  }
  function sampleSurfaceLum() {
    // 仅诊断；勿用 body 亮度改主题（HX 常把 body 刷成近黑）
    var sels = [
      ".chat-input-main",
      ".chat-input",
      ".input-message-container",
      ".bubbles",
      "#column-center"
    ];
    for (var i = 0; i < sels.length; i++) {
      try {
        var el = document.querySelector(sels[i]);
        var lum = luminance(bgOf(el));
        if (lum != null) return { lum: lum, sel: sels[i], bg: bgOf(el) };
      } catch (e) {}
    }
    try {
      var b = document.body;
      return { lum: luminance(bgOf(b)), sel: "body", bg: bgOf(b) };
    } catch (e2) {}
    return { lum: null, sel: "", bg: null };
  }
  var html = document.documentElement;
  var body = document.body;
  var themeLs = "";
  var hxUi = "";
  try { themeLs = String(localStorage.getItem("theme") || ""); } catch (e) {}
  try { hxUi = String(localStorage.getItem("hx_ui_theme") || ""); } catch (e2) {}
  var dataTheme = "";
  try { dataTheme = String((html && (html.getAttribute("data-theme") || html.dataset.theme)) || ""); } catch (e3) {}
  var themeLsRaw = String(themeLs || "").toLowerCase();
  var hasNightClass = !!(html && html.classList && html.classList.contains("night"));
  var hasDayClass = !!(html && html.classList && html.classList.contains("day"));
  var hasClassicClass = !!(html && html.classList && html.classList.contains("classic"));
  var acc = pickAccent();
  var kind = accentKind(acc.accent);
  var surface = sampleSurfaceLum();
  var tgTheme = "day";
  var via = "default_day";
  // 1) 发送钮 accent 优先（原生主题真实信号）
  if (kind === "purple") {
    tgTheme = "night";
    via = "accent_purple_night";
  } else if (kind === "green") {
    tgTheme = "dark";
    via = "accent_green_dark";
  } else if (kind === "magenta") {
    tgTheme = "classic";
    via = "accent_magenta_classic";
  } else if (kind === "blue") {
    if (isTelegramDarkBlue(acc.accent)) {
      tgTheme = "dark";
      via = "accent_pure_blue_dark";
    } else {
      tgTheme = "day";
      via = "accent_blue_day";
    }
  } else if (/\\bclassic\\b/.test(themeLsRaw) || hasClassicClass) {
    tgTheme = "classic";
    via = "theme_ls_or_class_classic";
  } else if (/\\bday\\b/.test(themeLsRaw) || hasDayClass) {
    tgTheme = "day";
    via = "theme_ls_or_class_day";
  } else if (hasNightClass) {
    tgTheme = "night";
    via = "night_class_fallback";
  } else {
    tgTheme = "day";
    via = "default_day";
  }
  var mode = (tgTheme === "classic" || tgTheme === "day") ? "light" : "dark";
  var out = {
    ok: true,
    platform: "telegram",
    theme: mode,
    tgTheme: tgTheme,
    via: via,
    accent: acc.accent,
    accent_kind: kind,
    accent_sel: acc.accent_sel,
    accent_bg: acc.accent_bg,
    has_night_class: hasNightClass,
    has_day_class: hasDayClass,
    surface_lum: surface.lum,
    surface_sel: surface.sel,
    surface_bg: surface.bg,
    theme_ls: themeLs,
    hx_ui_theme: hxUi,
    dataTheme: dataTheme,
    html_class: html ? String(html.className).slice(0, 160) : "",
    body_class: body ? String(body.className).slice(0, 160) : "",
    note: "accent-first; ignore HX-stale data-theme/hx_ui_theme/body; #0088ff=dark, other blue=day, purple=night"
  };
  try {
    window.__hxLastTgThemeProbe = out;
  } catch (eLog) {}
  return out;
})()`;
}

/**
 * 探测 WA 当前视觉主题。
 * 实机：HX 可能残留 body.dark，而浅色时 compose/footer 已是浅底。
 * 当 compose/footer 亮度与 body.dark 冲突时，以输入区为准。
 */
export function buildWhatsAppThemeProbeInjection(): string {
  return `(() => {
  function parseRgb(css) {
    if (!css || css === "transparent" || css === "rgba(0, 0, 0, 0)") return null;
    var m = String(css).match(/rgba?\\((\\d+)[,\\s]+(\\d+)[,\\s]+(\\d+)/i);
    if (!m) return null;
    return { r: +m[1], g: +m[2], b: +m[3] };
  }
  function luminance(css) {
    var rgb = parseRgb(css);
    if (!rgb) return null;
    var srgb = [rgb.r, rgb.g, rgb.b].map(function(v) {
      var c = v / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * srgb[0] + 0.7152 * srgb[1] + 0.0722 * srgb[2];
  }
  function bgOf(el) {
    if (!el) return null;
    try {
      var c = getComputedStyle(el).backgroundColor;
      if (c && c !== "transparent" && c !== "rgba(0, 0, 0, 0)") return c;
      if (el.parentElement) {
        var p = getComputedStyle(el.parentElement).backgroundColor;
        if (p && p !== "transparent" && p !== "rgba(0, 0, 0, 0)") return p;
      }
    } catch (e) {}
    return null;
  }
  var html = document.documentElement;
  var body = document.body;
  var bodyDark = !!(body && body.classList.contains("dark"));
  var htmlDark = !!(html && html.classList.contains("dark"));
  var dataTheme = "";
  try {
    dataTheme = String((html && (html.getAttribute("data-theme") || html.dataset.theme)) || "");
  } catch (eDt) {}
  var hxUi = "";
  try { hxUi = String(localStorage.getItem("hx_ui_theme") || ""); } catch (eLs) {}
  var colorScheme = "";
  try { colorScheme = String(getComputedStyle(html).colorScheme || ""); } catch (eCs) {}
  var compose =
    document.querySelector('[data-testid="conversation-compose-box-input"]') ||
    document.querySelector('footer [contenteditable="true"]') ||
    document.querySelector("#main footer") ||
    document.querySelector("footer");
  var main = document.getElementById("main");
  var pane = document.getElementById("pane-side");
  var composeBg = bgOf(compose);
  var footerBg = bgOf(document.querySelector("footer"));
  var mainBg = bgOf(main);
  var paneBg = bgOf(pane);
  var bodyBg = bgOf(body);
  var lumCompose = luminance(composeBg);
  var lumFooter = luminance(footerBg);
  var lumMain = luminance(mainBg);
  var lumPane = luminance(paneBg);
  var lumBody = luminance(bodyBg);
  var theme = "light";
  var via = "default_light";
  // 优先：输入区/footer 实测亮度 vs body.dark。
  // 实机：HX 可能残留 body.dark，而 WA 浅色时 compose/footer 已是浅色底。
  if (lumCompose != null || lumFooter != null) {
    var lum = lumCompose != null ? lumCompose : lumFooter;
    var surfaceTheme = lum < 0.45 ? "dark" : "light";
    if (body && bodyDark !== (surfaceTheme === "dark") && Math.abs(lum - 0.45) > 0.12) {
      theme = surfaceTheme;
      via = lumCompose != null ? "compose_over_body_class" : "footer_over_body_class";
    } else if (body) {
      theme = bodyDark ? "dark" : "light";
      via = "body_class";
    } else {
      theme = surfaceTheme;
      via = lumCompose != null ? "compose_luminance" : "footer_luminance";
    }
  } else if (body) {
    // WA 原生主题以 body.dark 为准（html/data-theme 可能仍是 HX 残留 dark）
    theme = bodyDark ? "dark" : "light";
    via = "body_class";
  } else if (lumMain != null) {
    theme = lumMain < 0.45 ? "dark" : "light";
    via = "main_luminance";
  } else if (lumPane != null) {
    theme = lumPane < 0.45 ? "dark" : "light";
    via = "pane_luminance";
  } else if (lumBody != null) {
    theme = lumBody < 0.45 ? "dark" : "light";
    via = "body_luminance";
  } else if (dataTheme === "dark" || dataTheme === "light") {
    theme = dataTheme;
    via = "data-theme_fallback";
  } else if (htmlDark) {
    theme = "dark";
    via = "html_class_fallback";
  } else if (/dark/i.test(colorScheme) && !/light/i.test(colorScheme)) {
    theme = "dark";
    via = "color_scheme";
  } else {
    theme = "light";
    via = "no_body";
  }
  var out = {
    ok: true,
    theme: theme,
    via: via,
    bodyDark: bodyDark,
    htmlDark: htmlDark,
    dataTheme: dataTheme,
    hx_ui_theme: hxUi,
    colorScheme: colorScheme,
    compose_bg: composeBg,
    footer_bg: footerBg,
    main_bg: mainBg,
    pane_bg: paneBg,
    body_bg: bodyBg,
    compose_lum: lumCompose,
    footer_lum: lumFooter,
    main_lum: lumMain,
    pane_lum: lumPane,
    body_lum: lumBody,
    body_class: body ? String(body.className).slice(0, 160) : "",
    html_class: html ? String(html.className).slice(0, 160) : "",
    note: "prefer compose/footer when they conflict with stale body.dark; else body.dark"
  };
  try {
    window.__hxLastWaThemeProbe = out;
  } catch (eLog) {}
  return out;
})()`;
}

/**
 * WhatsApp：写入 UserPrefs.setTheme + localStorage + 强制 body.dark，必要时 reload。
 * 返回值含 via 便于主进程诊断。
 */
export function buildWhatsAppThemeInjection(theme: HxWebTheme): string {
  const dark = theme === "dark";
  return `(() => {
  const dark = ${dark ? "true" : "false"};
  const mode = dark ? "dark" : "light";
  const out = { ok: true, theme: mode, platform: "whatsapp", via: "dom", prefs: false, reload: false, bodyDark: false };

  function forceDom() {
    try {
      const html = document.documentElement;
      const body = document.body;
      if (html) {
        html.style.colorScheme = mode;
        html.setAttribute("data-theme", mode);
        html.classList.toggle("dark", dark);
        html.classList.toggle("light", !dark);
      }
      if (body) {
        body.classList.add("web");
        if (dark) body.classList.add("dark");
        else body.classList.remove("dark");
      }
      out.bodyDark = !!(body && body.classList.contains("dark"));
    } catch (e) {}
  }

  function installBodyGuard() {
    try {
      if (window.__hxThemeBodyGuard) {
        try { window.__hxThemeBodyGuard.disconnect(); } catch (e) {}
      }
      const obs = new MutationObserver(function() {
        try {
          const body = document.body;
          if (!body) return;
          const has = body.classList.contains("dark");
          if (dark && !has) body.classList.add("dark");
          if (!dark && has) body.classList.remove("dark");
        } catch (e2) {}
      });
      if (document.body) {
        obs.observe(document.body, { attributes: true, attributeFilter: ["class"] });
        window.__hxThemeBodyGuard = obs;
        setTimeout(function() {
          try { obs.disconnect(); } catch (e3) {}
          try { if (window.__hxThemeBodyGuard === obs) delete window.__hxThemeBodyGuard; } catch (e4) {}
        }, 15000);
      }
    } catch (e) {}
  }

  function findUserPrefsSetTheme() {
    // 1) 直接 require（部分打包暴露）
    try {
      if (typeof window.require === "function") {
        var names = ["WAWebUserPrefsGeneral", "WAWebUserPrefsTheme", "WAWebThemeMode"];
        for (var ni = 0; ni < names.length; ni++) {
          try {
            var m = window.require(names[ni]);
            var exp = m && (m.setTheme ? m : m.default);
            if (exp && typeof exp.setTheme === "function") return exp;
          } catch (eReq) {}
        }
      }
    } catch (e) {}

    // 2) webpack require 缓存扫描（WA 2.3000+）
    try {
      var chunkKey = null;
      var keys = Object.keys(window);
      for (var ki = 0; ki < keys.length; ki++) {
        if (keys[ki].indexOf("webpackChunk") === 0) { chunkKey = keys[ki]; break; }
      }
      if (chunkKey && Array.isArray(window[chunkKey])) {
        var webpackRequire = null;
        try {
          window[chunkKey].push([
            ["hx-theme-" + String(Date.now())],
            {},
            function(req) { webpackRequire = req; }
          ]);
        } catch (ePush) {}
        var cache = webpackRequire && (webpackRequire.c || webpackRequire.cache);
        if (cache) {
          var ids = Object.keys(cache);
          for (var i = 0; i < ids.length; i++) {
            try {
              var mod = cache[ids[i]];
              var ex = mod && mod.exports;
              if (!ex) continue;
              var cand = ex;
              if (ex.default && typeof ex.default.setTheme === "function") cand = ex.default;
              if (typeof cand.getTheme === "function" && typeof cand.setTheme === "function") {
                return cand;
              }
              // 仅 setTheme + 名称像 theme
              if (typeof cand.setTheme === "function" && typeof cand.getTheme === "function") return cand;
            } catch (eMod) {}
          }
        }
      }
    } catch (e2) {}

    // 3) 全局兜底
    try {
      var bags = [window.Store, window.Theme, window.WPP && window.WPP.whatsapp, window.WPP && window.WPP.conn];
      for (var bi = 0; bi < bags.length; bi++) {
        var bag = bags[bi];
        if (!bag) continue;
        if (typeof bag.setTheme === "function" && typeof bag.getTheme === "function") return bag;
        if (bag.Theme && typeof bag.Theme.setTheme === "function") return bag.Theme;
      }
    } catch (e3) {}
    return null;
  }

  try {
    localStorage.setItem("theme", mode);
    localStorage.setItem("wa-dark-mode", dark ? "true" : "false");
    localStorage.setItem("hx_ui_theme", mode);
  } catch (e) {}

  forceDom();
  installBodyGuard();

  var prefs = findUserPrefsSetTheme();
  if (prefs && typeof prefs.setTheme === "function") {
    try {
      var cur = "";
      try { cur = String(prefs.getTheme ? prefs.getTheme() : ""); } catch (eG) {}
      if (cur !== mode) {
        prefs.setTheme(mode);
        out.prefs = true;
        out.via = "userprefs";
      } else {
        out.prefs = true;
        out.via = "userprefs-same";
      }
    } catch (eSet) {
      out.via = "userprefs-error";
    }
  }

  try {
    window.dispatchEvent(new CustomEvent("hx-theme-change", { detail: { theme: mode } }));
  } catch (e) {}

  forceDom();
  out.bodyDark = !!(document.body && document.body.classList.contains("dark"));

  // 偏好已写入但 DOM 仍不对，或首次切到该主题：reload 一次让 WA 整页吃 UserPrefs
  try {
    var token = "hx_wa_theme_v2:" + mode;
    var last = sessionStorage.getItem("hx_wa_theme_v2");
    var needReload = out.prefs || (out.bodyDark !== dark);
    if (needReload && last !== token) {
      sessionStorage.setItem("hx_wa_theme_v2", token);
      out.reload = true;
      setTimeout(function(){ try { location.reload(); } catch (eR) {} }, 200);
    } else if (out.bodyDark === dark) {
      sessionStorage.setItem("hx_wa_theme_v2", token);
    }
  } catch (eReload) {}

  return out;
})()`;
}

/**
 * 修复被损坏的 tweb settings.themes。
 * 旧版 HX 曾 pushToState("settings", { theme }) 整段覆盖 settings，导致 themes 丢失；
 * themeController.getTheme 里 `appSettings.themes.find` 直接抛错，appIm 永不挂载。
 * 优先回填 SETTINGS_INIT.themes（更接近首次打开）；读不到再设 [] 走 tweb 内置回退。
 * 绝不 pushToState / 整段覆盖 settings。
 */
export function buildTelegramSettingsThemesRepairInjection(): string {
  return `(() => {
  if (window.__hxTgThemesRepairInstalled) return { ok: true, already: true };
  window.__hxTgThemesRepairInstalled = true;
  var lastReason = "pending";
  function defaultThemes() {
    try {
      var init = window.SETTINGS_INIT;
      if (init && Array.isArray(init.themes) && init.themes.length) return init.themes.slice();
    } catch (eInit) {}
    return [];
  }
  function writeThemes(set, settings, value, reasonOk) {
    if (typeof set === "function") {
      try { set("themes", value); lastReason = reasonOk; return true; } catch (eSet) {}
    }
    try { settings.themes = value; lastReason = reasonOk.replace("set_", "mut_"); return true; } catch (eMut) {
      lastReason = "fail:" + String(eMut).slice(0, 80);
      return false;
    }
  }
  function repair() {
    try {
      var use = window.useAppSettings;
      if (typeof use !== "function") { lastReason = "no_useAppSettings"; return false; }
      var pair = use();
      var settings = Array.isArray(pair) ? pair[0] : pair;
      var set = Array.isArray(pair) ? pair[1] : null;
      if (!settings || typeof settings !== "object") { lastReason = "no_settings"; return false; }
      if (Array.isArray(settings.themes)) {
        lastReason = settings.themes.length ? "themes_ok" : "themes_ok_empty";
        return true;
      }
      var defaults = defaultThemes();
      if (defaults.length) return writeThemes(set, settings, defaults, "set_defaults");
      return writeThemes(set, settings, [], "set_empty");
    } catch (e) {
      lastReason = "err:" + String(e).slice(0, 80);
      return false;
    }
  }
  function patchGetTheme() {
    try {
      var tc = window.themeController;
      if (!tc || typeof tc.getTheme !== "function" || tc.__hxThemesPatched) return !!tc;
      var orig = tc.getTheme.bind(tc);
      tc.getTheme = function(name) {
        repair();
        try { return orig(name); } catch (e1) {
          repair();
          try { return orig(name); } catch (e2) {
            return { name: name || "night", settings: [] };
          }
        }
      };
      tc.__hxThemesPatched = true;
      return true;
    } catch (e) { return false; }
  }
  function tick() {
    repair();
    patchGetTheme();
  }
  tick();
  var n = 0;
  var id = setInterval(function() {
    n += 1;
    tick();
    if ((window.themeController && window.themeController.__hxThemesPatched && lastReason.indexOf("themes_ok") === 0) || n > 400) {
      clearInterval(id);
    }
  }, 25);
  try {
    var desc = Object.getOwnPropertyDescriptor(window, "themeController");
    if (!desc || desc.configurable) {
      var _tc = window.themeController;
      Object.defineProperty(window, "themeController", {
        configurable: true,
        enumerable: true,
        get: function() { return _tc; },
        set: function(v) { _tc = v; try { patchGetTheme(); repair(); } catch (eP) {} }
      });
      if (_tc) patchGetTheme();
    }
  } catch (eDef) {}
  return { ok: true, reason: lastReason };
})()`;
}

/**
 * Telegram 主题：仅 DOM / localStorage。禁止 pushToState / 整段覆盖 settings。
 * 启动期不要调用；等 sessionReady 后再同步外壳色。
 * invokeControllers=true 时：仅当 settings.themes 为非空数组才 switchTheme（失败则静默降级 DOM）。
 */
export function buildTelegramThemeInjection(
  theme: HxWebTheme,
  opts?: { invokeControllers?: boolean }
): string {
  const dark = theme === "dark";
  const invokeControllers = opts?.invokeControllers === true;
  return `(() => {
  const dark = ${dark ? "true" : "false"};
  const mode = dark ? "night" : "day";
  const hxMode = dark ? "dark" : "light";
  const invokeControllers = ${invokeControllers ? "true" : "false"};
  let via = "dom";
  let themesLen = -1;
  let switchSkipped = "";
  try {
    localStorage.setItem("hx_ui_theme", hxMode);
    try { localStorage.removeItem("tg_force_theme"); } catch (eRm) {}
    // 不写 localStorage.theme：避免在 themes 缺失时干扰 tweb 引导
  } catch (e) {}
  try {
    const html = document.documentElement;
    const body = document.body;
    if (html) {
      html.style.colorScheme = hxMode;
      html.dataset.theme = mode;
      html.classList.toggle("night", dark);
      html.classList.toggle("day", !dark);
      html.classList.toggle("dark", dark);
      if (!dark) html.classList.remove("dark");
      html.style.backgroundColor = dark ? "#0e0e0e" : "#ffffff";
    }
    if (body) {
      body.style.backgroundColor = dark ? "#0e0e0e" : "#ffffff";
    }
  } catch (e) {}
  if (invokeControllers) {
    try {
      const use = window.useAppSettings;
      const pair = typeof use === "function" ? use() : null;
      const settings = pair && Array.isArray(pair) ? pair[0] : pair;
      themesLen = settings && Array.isArray(settings.themes) ? settings.themes.length : -1;
      if (settings && Array.isArray(settings.themes) && settings.themes.length) {
        const tc = window.themeController;
        if (tc && typeof tc.switchTheme === "function") {
          try {
            tc.switchTheme(mode);
            via = "switchTheme";
          } catch (eSw) {
            switchSkipped = "switch_throw";
          }
        } else {
          switchSkipped = "no_switchTheme";
        }
      } else {
        switchSkipped = "themes_not_ready";
      }
    } catch (e) {
      switchSkipped = "ctrl_err";
    }
  }
  try {
    sessionStorage.setItem("hx_tg_theme_v2", "hx_tg_theme_v2:" + hxMode);
  } catch (eS) {}
  return {
    ok: true,
    theme: hxMode,
    platform: "telegram",
    via: via,
    reload: false,
    invokeControllers: invokeControllers,
    themes_len: themesLen,
    switch_skipped: switchSkipped || undefined
  };
})()`;
}
