import { describe, expect, it } from "vitest";
import { memoryStore, TokenStore } from "./tokenStore.js";

describe("TokenStore remember login", () => {
  it("persists refresh when remember is true", () => {
    const store = memoryStore();
    const tokens = new TokenStore(store);
    tokens.set("access-a", "refresh-a", { remember: true });
    expect(tokens.getAccess()).toBe("access-a");
    expect(tokens.getRefresh()).toBe("refresh-a");
    expect(store.getItem("hx_desktop_refresh")).toBe("refresh-a");
    expect(tokens.hasPersistedSession()).toBe(true);
    expect(tokens.hasActiveSession()).toBe(true);
  });

  it("keeps refresh in memory only when remember is false", () => {
    const store = memoryStore({ hx_desktop_refresh: "stale" });
    const tokens = new TokenStore(store);
    tokens.set("access-b", "refresh-b", { remember: false });
    expect(tokens.getRefresh()).toBe("refresh-b");
    expect(store.getItem("hx_desktop_refresh")).toBeNull();
    expect(tokens.hasPersistedSession()).toBe(false);
    expect(tokens.hasActiveSession()).toBe(true);
  });

  it("preserves ephemeral mode across token rotation", () => {
    const store = memoryStore();
    const tokens = new TokenStore(store);
    tokens.set("access-a", "refresh-a", { remember: false });
    tokens.set("access-b", "refresh-b");
    expect(tokens.getRefresh()).toBe("refresh-b");
    expect(store.getItem("hx_desktop_refresh")).toBeNull();
  });

  it("clears memory and persisted refresh on logout", () => {
    const store = memoryStore({ hx_desktop_refresh: "refresh-a" });
    const tokens = new TokenStore(store);
    tokens.set("access-a", "refresh-a", { remember: true });
    tokens.clear();
    expect(tokens.getAccess()).toBeNull();
    expect(tokens.getRefresh()).toBeNull();
    expect(store.getItem("hx_desktop_refresh")).toBeNull();
    expect(tokens.hasActiveSession()).toBe(false);
  });
});
