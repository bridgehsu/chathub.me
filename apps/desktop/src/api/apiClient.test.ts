import { describe, expect, it, vi } from "vitest";
import { ApiClient } from "./apiClient.js";
import { login, getMe } from "./authApi.js";
import { memoryStore, TokenStore } from "./tokenStore.js";
import { ApiError } from "./errors.js";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("desktop auth api client", () => {
  it("logs in successfully without leaking token through console", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const fetchFn = vi.fn(async () => jsonResponse(200, {
      ok: true,
      data: {
        access: "access-value",
        refresh: "refresh-value",
        user: { id: "u1", username: "agent", role: "Agent", tenant_id: "t1", status: "active", permission_version: 1, translation_enabled: true, delete_unrestricted: false }
      }
    }));
    const client = new ApiClient({ baseUrl: "http://api", fetchFn });
    const res = await login({ username: "agent", password: "pw" }, client);
    expect(res.user.role).toBe("Agent");
    expect(fetchFn).toHaveBeenCalledWith("http://api/auth/login", expect.objectContaining({ method: "POST" }));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("returns a uniform invalid credential error", async () => {
    const client = new ApiClient({
      baseUrl: "http://api",
      fetchFn: async () => jsonResponse(401, { ok: false, error: "invalid_credentials" })
    });
    await expect(login({ username: "missing", password: "bad" }, client)).rejects.toMatchObject({ code: "invalid_credentials" });
  });

  it("marks backend down on network failure", async () => {
    const online: boolean[] = [];
    const client = new ApiClient({
      baseUrl: "http://api",
      fetchFn: async () => { throw new Error("offline"); },
      onNetworkStatus: (v) => online.push(v)
    });
    await expect(login({ username: "agent", password: "pw" }, client)).rejects.toBeInstanceOf(ApiError);
    expect(online).toEqual([false]);
  });

  it("refreshes an expired access token and retries /auth/me", async () => {
    const tokens = new TokenStore(memoryStore({ hx_desktop_refresh: "refresh-a" }));
    tokens.setAccess("expired");
    let calls = 0;
    const fetchFn = vi.fn(async (url: string) => {
      calls += 1;
      if (url.endsWith("/auth/me") && calls === 1) return jsonResponse(401, { ok: false, error: "unauthorized" });
      if (url.endsWith("/auth/refresh")) return jsonResponse(200, { ok: true, data: { access: "fresh", refresh: "refresh-b" } });
      return jsonResponse(200, { ok: true, data: { user_id: "u1", username: "agent", role: "Agent", tenant_id: "t1", status: "active", permission_version: 1, translation_enabled: true, delete_unrestricted: false } });
    });
    const client = new ApiClient({ baseUrl: "http://api", fetchFn, tokens });
    const me = await getMe(client);
    expect(me.username).toBe("agent");
    expect(tokens.getAccess()).toBe("fresh");
    expect(tokens.getRefresh()).toBe("refresh-b");
  });

  it("clears HX auth state when refresh fails", async () => {
    const tokens = new TokenStore(memoryStore({ hx_desktop_refresh: "refresh-a" }));
    tokens.setAccess("expired");
    const unauthorized = vi.fn();
    const client = new ApiClient({
      baseUrl: "http://api",
      tokens,
      onUnauthorized: unauthorized,
      fetchFn: async (url: string) => {
        if (url.endsWith("/auth/refresh")) return jsonResponse(401, { ok: false, error: "invalid_token" });
        return jsonResponse(401, { ok: false, error: "unauthorized" });
      }
    });
    await expect(getMe(client)).rejects.toMatchObject({ code: "unauthorized" });
    expect(tokens.getAccess()).toBeNull();
    expect(tokens.getRefresh()).toBeNull();
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });
});
