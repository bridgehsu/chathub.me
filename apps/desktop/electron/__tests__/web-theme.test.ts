import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("electron", () => ({
  nativeTheme: { themeSource: "system" }
}));

import {
  buildTelegramThemeInjection,
  buildTelegramSettingsThemesRepairInjection,
  buildWhatsAppThemeInjection,
  getPreferredWebTheme,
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
    // 默认不 invokeControllers，避免启动期打崩 themeController
    expect(darkJs).toContain("invokeControllers = false");
    const withCtrl = buildTelegramThemeInjection("dark", { invokeControllers: true });
    expect(withCtrl).toContain("invokeControllers = true");
    expect(withCtrl).toContain("switchTheme");
  });

  it("builds settings.themes repair that patches getTheme", () => {
    const js = buildTelegramSettingsThemesRepairInjection();
    expect(js).toContain("useAppSettings");
    expect(js).toContain('set("themes", [])');
    expect(js).toContain("__hxThemesPatched");
    expect(js).toContain("getTheme");
  });
});
