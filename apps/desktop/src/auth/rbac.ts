import type { Role } from "../api/types.js";

export interface DesktopCapabilities {
  canManageDlpRules: boolean;
  canDisableVisibleRedaction: boolean;
  canDisableSendGuard: boolean;
  canAdminUnlock: boolean;
  canUseDevSafetyActions: boolean;
}

export function desktopCapabilities(role: Role): DesktopCapabilities {
  return {
    canManageDlpRules: role === "Admin" || role === "Manager",
    canDisableVisibleRedaction: role === "Admin" || role === "Manager",
    canDisableSendGuard: role === "Admin",
    canAdminUnlock: role === "Admin",
    canUseDevSafetyActions: role === "Admin"
  };
}
