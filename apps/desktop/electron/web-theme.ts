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
