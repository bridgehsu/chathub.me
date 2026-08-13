import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { ADMIN_THEMES, DEFAULT_ADMIN_THEME_ID, getAdminThemeById } from "../src/theme/adminThemes.js";

describe("adminThemes", () => {
  it("defaults to classic-green", () => {
    expect(getAdminThemeById(undefined).id).toBe(DEFAULT_ADMIN_THEME_ID);
    expect(ADMIN_THEMES).toHaveLength(5);
  });

  it("resolves known ids from color card", () => {
    const blue = getAdminThemeById("professional-blue");
    expect(blue.primary).toBe("#1E3A8A");
    expect(blue.secondary).toBe("#EFF6FF");
    expect(getAdminThemeById("unknown").id).toBe("classic-green");
  });
});

describe("adminThemePreference", () => {
  const store = new Map<string, string>();
  const styleProps = new Map<string, string>();
  const dataset: Record<string, string> = {};

  beforeEach(() => {
    store.clear();
    styleProps.clear();
    Object.keys(dataset).forEach((k) => delete dataset[k]);

    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear()
    });

    vi.stubGlobal("document", {
      documentElement: {
        dataset,
        style: {
          setProperty: (k: string, v: string) => {
            styleProps.set(k, v);
          },
          getPropertyValue: (k: string) => styleProps.get(k) ?? ""
        }
      }
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("persists and applies primary css vars", async () => {
    const { setAdminTheme, getAdminTheme } = await import("../src/theme/adminThemePreference.js");
    const scheme = ADMIN_THEMES.find((t) => t.id === "professional-blue")!;
    setAdminTheme(scheme.id);

    expect(store.get("hx_admin_theme")).toBe("professional-blue");
    expect(dataset.adminTheme).toBe("professional-blue");
    expect(styleProps.get("--hx-admin-primary")).toBe(scheme.primary);
    expect(styleProps.get("--hx-admin-secondary")).toBe(scheme.secondary);
    expect(styleProps.get("--hx-accent-green-500")).toBe(scheme.primary);
    expect(getAdminTheme().id).toBe("professional-blue");
  });
});
