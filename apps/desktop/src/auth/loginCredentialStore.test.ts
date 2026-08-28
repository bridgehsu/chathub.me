import { beforeEach, describe, expect, it } from "vitest";
import {
  applyRememberPasswordAfterLogin,
  clearSavedLoginCredential,
  loadRememberPasswordPreference,
  loadSavedLoginCredential,
  readInitialLoginForm
} from "./loginCredentialStore.js";

describe("loginCredentialStore", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("saves and loads credential when remember password is enabled", () => {
    applyRememberPasswordAfterLogin("agent1", "secret", true);
    expect(loadRememberPasswordPreference()).toBe(true);
    expect(loadSavedLoginCredential()).toEqual({ account: "agent1", password: "secret" });
    expect(readInitialLoginForm()).toEqual({
      account: "agent1",
      password: "secret",
      autoLogin: true,
      rememberPassword: true
    });
  });

  it("clears credential when remember password is disabled after login", () => {
    localStorage.setItem("hx_desktop_remember_password", "1");
    localStorage.setItem("hx_desktop_saved_login", JSON.stringify({ account: "admin", password: "old" }));
    applyRememberPasswordAfterLogin("admin", "new-pass", false);
    expect(loadRememberPasswordPreference()).toBe(false);
    expect(loadSavedLoginCredential()).toBeNull();
    expect(readInitialLoginForm()).toEqual({
      account: "admin",
      password: "",
      autoLogin: true,
      rememberPassword: false
    });
  });

  it("clears stale saved password when remember password preference is off", () => {
    localStorage.setItem("hx_desktop_saved_login", JSON.stringify({ account: "admin", password: "old" }));
    expect(readInitialLoginForm().password).toBe("");
  });

  it("allows manual clear", () => {
    applyRememberPasswordAfterLogin("u1", "p1", true);
    clearSavedLoginCredential();
    expect(loadSavedLoginCredential()).toBeNull();
  });
});
