import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CHROME_THEMES, DEFAULT_CHROME_THEME_ID } from "./chromeThemes";
import {
  applyChromeTheme,
  getChromeTheme,
  setChromeTheme
} from "./chromeThemePreference";

describe("chromeThemePreference", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-chrome-theme");
    document.documentElement.style.removeProperty("--hx-chrome-topbar-bg");
    document.documentElement.style.removeProperty("--hx-chrome-sidebar-bg");
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("defaults to classic-green", () => {
    expect(getChromeTheme().id).toBe(DEFAULT_CHROME_THEME_ID);
  });

  it("persists and applies chrome css vars without touching chat theme", () => {
    const scheme = CHROME_THEMES.find((t) => t.id === "professional-blue")!;
    setChromeTheme(scheme.id);

    expect(localStorage.getItem("hx_chrome_theme")).toBe("professional-blue");
    expect(document.documentElement.dataset.chromeTheme).toBe("professional-blue");
    expect(document.documentElement.style.getPropertyValue("--hx-chrome-topbar-bg")).toBe(scheme.topBar);
    expect(document.documentElement.style.getPropertyValue("--hx-chrome-sidebar-bg")).toBe(scheme.sidebar);
    expect(document.documentElement.style.getPropertyValue("--hx-rail-bg")).toBe(scheme.sidebar);
    expect(document.documentElement.style.getPropertyValue("--hx-toolbar-bg")).toBe(scheme.sidebar);
    expect(getChromeTheme().id).toBe("professional-blue");
  });

  it("applyChromeTheme maps top bar and light sidebars separately", () => {
    const scheme = CHROME_THEMES[0]!;
    applyChromeTheme(scheme);

    expect(document.documentElement.style.getPropertyValue("--hx-topbar-bg")).toBe(scheme.topBar);
    expect(document.documentElement.style.getPropertyValue("--hx-env-bg")).toBe(scheme.sidebar);
    expect(document.documentElement.style.getPropertyValue("--hx-drawer-bg")).toBe(scheme.sidebar);
  });
});
