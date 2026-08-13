import { describe, it, expect } from "vitest";
import { usersUiCaps, dlpUiCaps, navCaps, can } from "../src/auth/rbac.js";
import type { CapabilityMatrix } from "../src/api/types.js";

// 镜像后端 CAPABILITY_MATRIX 的相关位（前端只用于按钮/页面可见性）。
const MATRIX: CapabilityMatrix = {
  USERS_READ: { Admin: true, Manager: true, Agent: true },
  USERS_CREATE: { Admin: true, Manager: false, Agent: false },
  USERS_UPDATE: { Admin: true, Manager: false, Agent: false },
  USERS_DISABLE: { Admin: true, Manager: false, Agent: false },
  PERMISSIONS_READ: { Admin: true, Manager: true, Agent: true },
  AUDIT_READ: { Admin: true, Manager: true, Agent: true },
  SETTINGS_READ: { Admin: true, Manager: true, Agent: true },
  SETTINGS_UPDATE: { Admin: true, Manager: false, Agent: false },
  DLP_POLICY_READ: { Admin: true, Manager: true, Agent: false },
  DLP_POLICY_WRITE: { Admin: true, Manager: false, Agent: false },
  DLP_ALERT_READ: { Admin: true, Manager: true, Agent: false },
  DLP_ALERT_ACK: { Admin: true, Manager: true, Agent: false },
};

describe("users UI capabilities", () => {
  it("6. Admin sees create / update / disable", () => {
    expect(usersUiCaps(MATRIX, "Admin")).toEqual({
      canCreate: true,
      canUpdate: true,
      canDisable: true,
    });
  });

  it("Manager is read-only", () => {
    expect(usersUiCaps(MATRIX, "Manager")).toEqual({
      canCreate: false,
      canUpdate: false,
      canDisable: false,
    });
  });

  it("7. Agent sees no management buttons", () => {
    expect(usersUiCaps(MATRIX, "Agent")).toEqual({
      canCreate: false,
      canUpdate: false,
      canDisable: false,
    });
  });
});

describe("DLP UI capabilities", () => {
  it("Admin manages, Manager read-only, Agent invisible", () => {
    expect(dlpUiCaps(MATRIX, "Admin")).toMatchObject({
      canManagePolicies: true,
      canSeePolicies: true,
    });
    expect(dlpUiCaps(MATRIX, "Manager")).toMatchObject({
      canManagePolicies: false,
      canSeePolicies: true,
      canAckAlerts: true,
    });
    expect(dlpUiCaps(MATRIX, "Agent")).toMatchObject({
      canSeePolicies: false,
      canManagePolicies: false,
    });
  });
});

describe("nav capabilities", () => {
  it("Agent cannot see DLP nav, Admin/Manager can", () => {
    expect(navCaps(MATRIX, "Agent").dlp).toBe(false);
    expect(navCaps(MATRIX, "Manager").dlp).toBe(true);
    expect(navCaps(MATRIX, "Admin").dlp).toBe(true);
  });

  it("home always visible; null matrix → conservative deny", () => {
    expect(navCaps(MATRIX, "Agent").home).toBe(true);
    expect(can(null, "Admin", "USERS_CREATE")).toBe(false);
    expect(can(MATRIX, null, "USERS_CREATE")).toBe(false);
  });
});

describe("translation settings capabilities", () => {
  it("Admin can update provider policy while Manager and Agent are read-only", () => {
    expect(can(MATRIX, "Admin", "SETTINGS_UPDATE")).toBe(true);
    expect(can(MATRIX, "Manager", "SETTINGS_UPDATE")).toBe(false);
    expect(can(MATRIX, "Agent", "SETTINGS_UPDATE")).toBe(false);
  });
});
