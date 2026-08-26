import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("electron", () => ({
  nativeTheme: { themeSource: "system" }
}));

import {
  buildTelegramThemeInjection,
  buildTelegramThemeProbeInjection,
  buildTelegramSettingsThemesRepairInjection,
  buildWhatsAppThemeInjection,
  buildWhatsAppThemeProbeInjection,
  getPreferredWebTheme,
  resolveConfirmChromePalette,
  setPreferredWebTheme,
  webThemeViewBackground
} from "../web-theme";
import { nativeTheme } from "electron";

describe("web-theme", () => {
  beforeEach(() => {
    setPreferredWebTheme("dark");
  });

  it("stores preferred theme and syncs nativeTheme", () => {
    setPreferredWebTheme("light");
    expect(getPreferredWebTheme()).toBe("light");
    expect(nativeTheme.themeSource).toBe("light");
    setPreferredWebTheme("dark");
    expect(getPreferredWebTheme()).toBe("dark");
    expect(nativeTheme.themeSource).toBe("dark");
  });

  it("returns view background for light/dark", () => {
    expect(webThemeViewBackground("light")).toMatch(/^#/);
    expect(webThemeViewBackground("dark")).toMatch(/^#/);
    expect(webThemeViewBackground("light")).not.toBe(webThemeViewBackground("dark"));
  });

  it("builds WA theme probe that prefers compose when it conflicts with stale body.dark", () => {
    const js = buildWhatsAppThemeProbeInjection();
    expect(js).toContain("compose_over_body_class");
    expect(js).toContain("footer_over_body_class");
    expect(js).toContain("hx_ui_theme");
    expect(js).toContain("__hxLastWaThemeProbe");
    expect(js).toContain("data-theme_fallback");
    expect(js).not.toContain("[hx][wa-theme-probe]");
  });

  it("builds Telegram theme probe with four themes + accent sample", () => {
    const js = buildTelegramThemeProbeInjection();
    expect(js).toContain("tgTheme");
    expect(js).toContain("accent_purple_night");
    expect(js).toContain("accent_blue_day");
    expect(js).toContain("accent_pure_blue_dark");
    expect(js).toContain("isTelegramDarkBlue");
    expect(js).toContain("pickAccent");
    expect(js).toContain("accentKind");
    expect(js).toContain("btn-icon.rp.send");
    expect(js).toContain("__hxLastTgThemeProbe");
    expect(js).toContain("accent-first");
    expect(js).not.toContain("surface_lum_force_dark");
    expect(js).not.toContain("[hx][tg-theme-probe]");
    expect(js).not.toContain("var raw = (themeLs || dataTheme");
  });

  it("resolves TG confirm chrome palettes from Figma accents", () => {
    const night = resolveConfirmChromePalette({ platform: "telegram", tgTheme: "night" });
    expect(night.mode).toBe("dark");
    expect(night.bg).toBe("#1b1f21");
    expect(night.sendBg).toBe("#715ed8");

    const classic = resolveConfirmChromePalette({ platform: "telegram", tgTheme: "classic" });
    expect(classic.mode).toBe("light");
    expect(classic.sendBg).toBe("#b048cf");
    expect(classic.chipText).toBe("#b048cf");

    const day = resolveConfirmChromePalette({ platform: "telegram", tgTheme: "day" });
    expect(day.mode).toBe("light");
    expect(day.sendBg).toBe("#4c6ac7");

    const dark = resolveConfirmChromePalette({ platform: "telegram", tgTheme: "dark" });
    expect(dark.mode).toBe("dark");
    expect(dark.bg).toBe("#162417");
    expect(dark.sendBg).toBe("#21a020");
  });

  it("overrides TG send/chip accent with sampled compose button color", () => {
    const day = resolveConfirmChromePalette({
      platform: "telegram",
      tgTheme: "day",
      accent: "#3390ec"
    });
    expect(day.sendBg).toBe("#3390ec");
    expect(day.chipText).toBe("#3390ec");
    expect(day.accentSampled).toBe(true);
  });

  it("builds WhatsApp theme injection that targets UserPrefs and reloads", () => {
    const js = buildWhatsAppThemeInjection("dark");
    expect(js).toContain("WAWebUserPrefsGeneral");
    expect(js).toContain("webpackChunk");
    expect(js).toContain("setTheme");
    expect(js).toContain("location.reload");
    expect(js).toContain("MutationObserver");
    expect(js).toContain("hx_wa_theme_v2");
    expect(js).not.toContain("--message-out");
  });

  it("builds Telegram night/day theme injection without early themeController", () => {
    const darkJs = buildTelegramThemeInjection("dark");
    const lightJs = buildTelegramThemeInjection("light");
    expect(darkJs).toContain('"night"');
    expect(lightJs).toContain('"day"');
    expect(darkJs).toContain("hx_ui_theme");
    expect(darkJs).toContain("backgroundColor");
    expect(darkJs).not.toContain("location.reload");
    expect(darkJs).not.toContain('localStorage.setItem("theme"');
    expect(darkJs).not.toContain("pushToState");
    // 默认不 invokeControllers，避免启动期打崩 themeController
    expect(darkJs).toContain("invokeControllers = false");
    const withCtrl = buildTelegramThemeInjection("dark", { invokeControllers: true });
    expect(withCtrl).toContain("invokeControllers = true");
    expect(withCtrl).toContain("switchTheme");
    expect(withCtrl).toContain("themes_not_ready");
    expect(withCtrl).toContain("themes_len");
  });

  it("builds settings.themes repair that patches getTheme and prefers SETTINGS_INIT", () => {
    const js = buildTelegramSettingsThemesRepairInjection();
    expect(js).toContain("useAppSettings");
    expect(js).toContain("SETTINGS_INIT");
    expect(js).toContain("set_defaults");
    expect(js).toContain('set("themes", value)');
    expect(js).toContain("__hxThemesPatched");
    expect(js).toContain("getTheme");
    expect(js).not.toContain("pushToState");
  });
});
