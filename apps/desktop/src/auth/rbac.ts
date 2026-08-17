import type { CapabilityMatrix, Role } from "../api/types.js";

export interface DesktopCapabilities {
  canManageDlpRules: boolean;
  canDisableVisibleRedaction: boolean;
  canDisableSendGuard: boolean;
  canAdminUnlock: boolean;
  canUseDevSafetyActions: boolean;
  canSeeDesktopSafetyTools: boolean;
}

export function can(
  matrix: CapabilityMatrix | null,
  role: Role | null,
  capability: string
): boolean {
  if (!role) return false;
  if (matrix && Object.prototype.hasOwnProperty.call(matrix, capability)) {
    return matrix[capability]?.[role] ?? false;
  }
  if (capability === "DESKTOP_SAFETY_TOOLS_READ") {
    return role === "Admin" || role === "Manager";
  }
  return false;
}

export function desktopCapabilities(
  role: Role,
  matrix: CapabilityMatrix | null = null
): DesktopCapabilities {
  return {
    canManageDlpRules: role === "Admin" || role === "Manager",
    canDisableVisibleRedaction: role === "Admin" || role === "Manager",
    canDisableSendGuard: role === "Admin",
    canAdminUnlock: role === "Admin",
    canUseDevSafetyActions: role === "Admin",
    canSeeDesktopSafetyTools: can(matrix, role, "DESKTOP_SAFETY_TOOLS_READ")
  };
}
