import { describe, expect, it } from "vitest";
import { shouldApplyTgBlankShellFix } from "../tg-adapter";

describe("shouldApplyTgBlankShellFix", () => {
  const blankLoggedIn = {
    lsAuth: true,
    hasPageChats: true,
    hasChatlist: false,
    sessionReady: false,
    hasQrCanvas: false,
    hasVisibleQr: false,
    loginUiActive: false,
    pageW: 0,
    pageDisplay: "none"
  };

  it("applies for protocol-restore white shell (lsAuth, no login UI)", () => {
    expect(shouldApplyTgBlankShellFix(blankLoggedIn)).toBe(true);
  });

  it("skips when QR canvas exists (remote session terminated)", () => {
    expect(shouldApplyTgBlankShellFix({ ...blankLoggedIn, hasQrCanvas: true })).toBe(false);
  });

  it("skips when QR is visible", () => {
    expect(shouldApplyTgBlankShellFix({ ...blankLoggedIn, hasVisibleQr: true })).toBe(false);
  });

  it("skips when login UI active (auth-flow / QR copy)", () => {
    expect(shouldApplyTgBlankShellFix({ ...blankLoggedIn, loginUiActive: true })).toBe(false);
  });

  it("skips when session already ready", () => {
    expect(shouldApplyTgBlankShellFix({ ...blankLoggedIn, sessionReady: true, pageW: 800 })).toBe(
      false
    );
  });

  it("skips when chatlist already mounted", () => {
    expect(shouldApplyTgBlankShellFix({ ...blankLoggedIn, hasChatlist: true })).toBe(false);
  });

  it("skips when login UI was latched earlier (QR flashed then loading)", () => {
    expect(shouldApplyTgBlankShellFix(blankLoggedIn, { loginUiLatched: true })).toBe(false);
  });

  it("skips when lsAuth false (account1/number_of_accounts alone)", () => {
    expect(shouldApplyTgBlankShellFix({ ...blankLoggedIn, lsAuth: false })).toBe(false);
  });
});
