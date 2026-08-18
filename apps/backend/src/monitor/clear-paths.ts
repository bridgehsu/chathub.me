export type ClearPathsPlatform = "windows" | "macos";
export type ClearPathsConfig = { macos_paths: string[]; windows_paths: string[] };

export const defaultClearPathsConfig: ClearPathsConfig = { macos_paths: [], windows_paths: [] };

const WINDOWS_PROTECTED = ["c:\\windows", "c:\\program files", "c:\\program files (x86)"];
const UNIX_PROTECTED = [
  "/system",
  "/usr",
  "/bin",
  "/sbin",
  "/etc",
  "/private/etc",
  "/boot",
  "/dev",
  "/proc",
  "/sys",
  "/lib",
  "/lib64"
];

const isWindowsAbsolute = (value: string) => /^[a-zA-Z]:[\\/]/.test(value) || value.startsWith("\\\\");
const isUnixAbsolute = (value: string) => value.startsWith("/");

const components = (value: string) =>
  value.split(/[\\/]/).filter((part, index) => !(index === 0 && part === ""));

const normalizeWindows = (value: string) => value.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
const normalizeUnix = (value: string) => (value.length > 1 ? value.replace(/\/+$/, "") : value);

export function validateClearPath(raw: string, platform: ClearPathsPlatform): string | null {
  const path = raw.trim();
  if (!path) return "empty path";
  if (platform === "windows" ? !isWindowsAbsolute(path) : !isUnixAbsolute(path)) return "path must be absolute";
  if (components(path).some((part) => part === "." || part === "..")) return "path must not contain . or ..";
  if (platform === "windows") {
    const normalized = normalizeWindows(path);
    if (/^[a-z]:\\?$/.test(normalized)) return "refusing to delete filesystem root";
    if (WINDOWS_PROTECTED.some((prefix) => normalized === prefix || normalized.startsWith(`${prefix}\\`))) {
      return "refusing to delete protected system path";
    }
  } else {
    const normalized = normalizeUnix(path);
    if (normalized === "/") return "refusing to delete filesystem root";
    if (UNIX_PROTECTED.some((prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`))) {
      return "refusing to delete protected system path";
    }
  }
  return null;
}

export function assertClearPaths(config: ClearPathsConfig): ClearPathsConfig {
  for (const path of config.macos_paths) {
    const error = validateClearPath(path, "macos");
    if (error) throw new Error(`invalid macos path "${path}": ${error}`);
  }
  for (const path of config.windows_paths) {
    const error = validateClearPath(path, "windows");
    if (error) throw new Error(`invalid windows path "${path}": ${error}`);
  }
  return config;
}

export function selectClearPaths(
  os: string | null | undefined,
  config: ClearPathsConfig
): { platform: ClearPathsPlatform | "unsupported"; paths: string[] } {
  const normalized = (os ?? "").toLowerCase();
  if (normalized === "windows" || normalized === "win32") {
    return { platform: "windows", paths: config.windows_paths };
  }
  if (normalized === "macos" || normalized === "darwin" || normalized.startsWith("mac")) {
    return { platform: "macos", paths: config.macos_paths };
  }
  return { platform: "unsupported", paths: [] };
}

export type DeletePathsPayload = { type: "delete_paths"; paths: string[] };

export function encodeDeletePathsCommand(paths: string[]): string {
  return JSON.stringify({ type: "delete_paths", paths } satisfies DeletePathsPayload);
}

export function decodeDeletePathsCommand(command: string): DeletePathsPayload | null {
  try {
    const parsed = JSON.parse(command) as { type?: unknown; paths?: unknown };
    if (parsed?.type !== "delete_paths" || !Array.isArray(parsed.paths)) return null;
    const paths = parsed.paths.filter((path): path is string => typeof path === "string" && path.trim().length > 0);
    return { type: "delete_paths", paths };
  } catch {
    return null;
  }
}
