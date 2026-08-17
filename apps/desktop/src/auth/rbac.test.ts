import { describe, expect, it, vi } from "vitest";
import { desktopCapabilities } from "./rbac.js";
import { logout } from "../api/authApi.js";
import { ApiClient } from "../api/apiClient.js";
import { memoryStore, TokenStore } from "../api/tokenStore.js";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("desktop role-gated UI capabilities", () => {
  it("blocks Agent from disabling redaction/send guard/admin unlock/dlp rules", () => {
    const caps = desktopCapabilities("Agent");
    expect(caps.canDisableVisibleRedaction).toBe(false);
    expect(caps.canDisableSendGuard).toBe(false);
    expect(caps.canAdminUnlock).toBe(false);
    expect(caps.canManageDlpRules).toBe(false);
    expect(caps.canSeeDesktopSafetyTools).toBe(false);
  });

  it("allows Admin to see full dev safety controls", () => {
    const caps = desktopCapabilities("Admin");
    expect(caps.canDisableVisibleRedaction).toBe(true);
    expect(caps.canDisableSendGuard).toBe(true);
    expect(caps.canAdminUnlock).toBe(true);
    expect(caps.canManageDlpRules).toBe(true);
    expect(caps.canSeeDesktopSafetyTools).toBe(true);
  });

  it("reads desktop safety tools from permission matrix", () => {
    const matrix = {
      DESKTOP_SAFETY_TOOLS_READ: { Admin: true, Manager: true, Agent: false }
    };
    expect(desktopCapabilities("Agent", matrix).canSeeDesktopSafetyTools).toBe(false);
    expect(desktopCapabilities("Manager", matrix).canSeeDesktopSafetyTools).toBe(true);
  });

  it("keeps WhatsApp session independent from HX logout API", async () => {
    const clearSession = vi.fn();
    window.hx = { wa: { clearSession } } as unknown as typeof window.hx;
    const tokens = new TokenStore(memoryStore());
    tokens.set("access-a", "refresh-a");
    const client = new ApiClient({
      baseUrl: "http://api",
      tokens,
      fetchFn: async () => jsonResponse(200, { ok: true })
    });
    await logout(client);
    expect(clearSession).not.toHaveBeenCalled();
  });
});
