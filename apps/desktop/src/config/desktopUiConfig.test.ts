import { describe, expect, it } from "vitest";
import raw from "./desktopUiConfig.json";
import {
  desktopUiConfig,
  isDevOpen,
  isDevToolsOpen,
  isDiagOpen,
  isFptOpen,
  isFptProbeOpen,
  isQaOpen
} from "./desktopUiConfig";

describe("desktopUiConfig", () => {
  it("reads devOpen from json (missing key defaults to true)", () => {
    expect(desktopUiConfig.devOpen).toBe(raw.devOpen !== false);
    expect(isDevOpen()).toBe(desktopUiConfig.devOpen);
  });

  it("reads fptOpen from json (missing key defaults to true)", () => {
    expect(desktopUiConfig.fptOpen).toBe(raw.fptOpen !== false);
    expect(isFptOpen()).toBe(desktopUiConfig.fptOpen);
  });

  it("reads debug-only flags from json (must be explicitly true)", () => {
    expect(desktopUiConfig.diagOpen).toBe(raw.diagOpen === true);
    expect(desktopUiConfig.devToolsOpen).toBe(raw.devToolsOpen === true);
    expect(desktopUiConfig.fptProbeOpen).toBe(raw.fptProbeOpen === true);
    expect(desktopUiConfig.qaOpen).toBe(raw.qaOpen === true);
    expect(isDiagOpen()).toBe(desktopUiConfig.diagOpen);
    expect(isDevToolsOpen()).toBe(desktopUiConfig.devToolsOpen);
    expect(isFptProbeOpen()).toBe(desktopUiConfig.fptProbeOpen);
    expect(isQaOpen()).toBe(desktopUiConfig.qaOpen);
  });
});
