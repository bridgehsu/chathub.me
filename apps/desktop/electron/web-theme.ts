/**
 * 将 HX 外壳主题同步到 WhatsApp / Telegram Web 原生主题。
 * WA 现代版主题存在 UserPrefs（非仅 localStorage）；须找到 setTheme 写入后再 reload。
 */

import { nativeTheme } from "electron";

export type HxWebTheme = "light" | "dark";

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

export function buildTelegramThemeInjection(theme: HxWebTheme): string {
  const dark = theme === "dark";
  return `(() => {
  const dark = ${dark ? "true" : "false"};
  const mode = dark ? "night" : "day";
  const hxMode = dark ? "dark" : "light";
  let themeChanged = false;
  let via = "dom";
  try {
    const prev = localStorage.getItem("theme");
    localStorage.setItem("theme", mode);
    localStorage.setItem("tg_force_theme", mode);
    localStorage.setItem("hx_ui_theme", hxMode);
    if (prev !== mode) themeChanged = true;
  } catch (e) {}
  try {
    const html = document.documentElement;
    if (html) {
      html.style.colorScheme = hxMode;
      html.dataset.theme = mode;
      html.classList.toggle("night", dark);
      html.classList.toggle("day", !dark);
      html.classList.toggle("dark", dark);
      if (!dark) html.classList.remove("dark");
    }
  } catch (e) {}
  const applyControllers = () => {
    try {
      const tc = window.themeController;
      if (tc) {
        if (typeof tc.setTheme === "function") { tc.setTheme(mode); via = "themeController"; }
        else if (typeof tc.switchTheme === "function") { tc.switchTheme(mode); via = "themeController"; }
        else if (typeof tc.setNightTheme === "function") { tc.setNightTheme(dark); via = "themeController"; }
        else if (typeof tc.applyTheme === "function") { tc.applyTheme(mode); via = "themeController"; }
      }
    } catch (e) {}
    try {
      if (typeof window.useAppSettings === "function") {
        const store = window.useAppSettings();
        const settings = Array.isArray(store) ? store[0] : store;
        const set = Array.isArray(store) ? store[1] : null;
        if (settings && typeof settings === "object") {
          if (settings.theme !== mode) themeChanged = true;
          if ("theme" in settings) settings.theme = mode;
          if ("isNightTheme" in settings) settings.isNightTheme = dark;
        }
        if (typeof set === "function") {
          try { set({ theme: mode, isNightTheme: dark }); via = "useAppSettings"; } catch (e2) {}
        }
      }
    } catch (e) {}
    try {
      if (window.rootScope && window.rootScope.settings) {
        if (window.rootScope.settings.theme !== mode) themeChanged = true;
        window.rootScope.settings.theme = mode;
      }
    } catch (e) {}
    try {
      const managers = window.rootScope && window.rootScope.managers;
      const asm = managers && managers.appStateManager;
      if (asm && typeof asm.pushToState === "function") {
        asm.pushToState("settings", { theme: mode });
        via = "appStateManager";
      }
    } catch (e) {}
    try {
      window.dispatchEvent(new CustomEvent("theme_changed", { detail: { theme: mode } }));
      window.dispatchEvent(new CustomEvent("hx-theme-change", { detail: { theme: hxMode } }));
    } catch (e) {}
  };
  applyControllers();
  try { setTimeout(applyControllers, 200); } catch (e) {}
  try {
    const htmlNight = !!(document.documentElement && document.documentElement.classList.contains("night"));
    if (htmlNight !== dark) themeChanged = true;
  } catch (e) {}
  // 主题通过 DOM class + themeController + localStorage 即时生效，禁止 location.reload：
  // reload 会让 WebContentsView 整页卸载变白，且 TG 大页面 reload 易 render-process-gone 直接销毁视图。
  try {
    sessionStorage.setItem("hx_tg_theme_v2", "hx_tg_theme_v2:" + hxMode);
  } catch (eS) {}
  // 兜底：若 200ms 后 DOM class 仍不对，再补一次 class 强制（仍不 reload）
  setTimeout(function() {
    try {
      var html2 = document.documentElement;
      if (!html2) return;
      var nowNight = html2.classList.contains("night");
      if (nowNight !== dark) {
        html2.classList.toggle("night", dark);
        html2.classList.toggle("day", !dark);
        html2.classList.toggle("dark", dark);
        if (!dark) html2.classList.remove("dark");
        html2.style.colorScheme = hxMode;
        html2.dataset.theme = mode;
      }
    } catch (e2) {}
  }, 400);
  return { ok: true, theme: hxMode, platform: "telegram", via: via, reload: false };
})()`;
}
