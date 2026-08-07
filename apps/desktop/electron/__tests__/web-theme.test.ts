import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("electron", () => ({
  nativeTheme: { themeSource: "system" }
}));

import {
  buildTelegramThemeInjection,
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

  it("builds Telegram night/day theme injection with reload", () => {
    const darkJs = buildTelegramThemeInjection("dark");
    const lightJs = buildTelegramThemeInjection("light");
    expect(darkJs).toContain('"night"');
    expect(lightJs).toContain('"day"');
    expect(darkJs).toContain("themeController");
    expect(darkJs).toContain("location.reload");
  });
});
