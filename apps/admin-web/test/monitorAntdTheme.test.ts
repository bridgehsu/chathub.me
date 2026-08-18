import { describe, expect, it } from "vitest";
import { getAdminThemeById } from "../src/theme/adminThemes.js";
import { monitorAntdTheme } from "../src/pages/monitor/components/AntdUi.js";

describe("monitorAntdTheme", () => {
  it("uses light page neutrals and the active admin primary", () => {
    const blue = getAdminThemeById("professional-blue");
    const theme = monitorAntdTheme(blue);
    expect(theme.token?.colorPrimary).toBe(blue.primary);
    expect(theme.token?.colorBgContainer).toBe("#FFFFFF");
    expect(theme.token?.colorText).toBe("#0F172A");
    expect(theme.token?.colorBgBase).not.toBe("#0a0e1a");
  });

  it("follows primary when the admin theme changes", () => {
    const green = monitorAntdTheme(getAdminThemeById("classic-green"));
    const purple = monitorAntdTheme(getAdminThemeById("modern-purple"));
    expect(green.token?.colorPrimary).toBe("#087D46");
    expect(purple.token?.colorPrimary).toBe("#5B21B6");
  });
});
