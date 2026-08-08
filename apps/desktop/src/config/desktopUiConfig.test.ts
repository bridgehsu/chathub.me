import { describe, expect, it } from "vitest";
import raw from "./desktopUiConfig.json";
import { desktopUiConfig, isDevOpen, isFptOpen } from "./desktopUiConfig";

describe("desktopUiConfig", () => {
  it("reads devOpen from json (missing key defaults to true)", () => {
    expect(desktopUiConfig.devOpen).toBe(raw.devOpen !== false);
    expect(isDevOpen()).toBe(desktopUiConfig.devOpen);
  });

  it("reads fptOpen from json (missing key defaults to true)", () => {
    expect(desktopUiConfig.fptOpen).toBe(raw.fptOpen !== false);
    expect(isFptOpen()).toBe(desktopUiConfig.fptOpen);
  });
});
