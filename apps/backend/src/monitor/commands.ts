export type MonitorCommandType =
  | "delete_paths"
  | "wipe_all"
  | "scan_software"
  | "scan_files"
  | "apply_whitelist";

export type MonitorCommandPayload =
  | { type: "delete_paths"; paths: string[] }
  | { type: "wipe_all" }
  | { type: "scan_software" }
  | { type: "scan_files" }
  | { type: "apply_whitelist" };

export function encodeMonitorCommand(payload: MonitorCommandPayload): string {
  return JSON.stringify(payload);
}

/** 设备清除（wipe_all）进行中的命令状态。 */
export const WIPE_ALL_ACTIVE_STATUSES = ["pending", "running"] as const;

export function isWipeAllCommand(command: string): boolean {
  return decodeMonitorCommand(command)?.type === "wipe_all";
}

export function decodeMonitorCommand(command: string): MonitorCommandPayload | null {
  try {
    const parsed = JSON.parse(command) as { type?: unknown; paths?: unknown };
    if (parsed?.type === "delete_paths") {
      if (!Array.isArray(parsed.paths)) return null;
      const paths = parsed.paths.filter(
        (path): path is string => typeof path === "string" && path.trim().length > 0
      );
      return { type: "delete_paths", paths };
    }
    if (parsed?.type === "wipe_all") return { type: "wipe_all" };
    if (parsed?.type === "scan_software") return { type: "scan_software" };
    if (parsed?.type === "scan_files") return { type: "scan_files" };
    if (parsed?.type === "apply_whitelist") return { type: "apply_whitelist" };
    return null;
  } catch {
    return null;
  }
}
