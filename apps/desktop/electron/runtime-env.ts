import * as fs from "node:fs";
import * as path from "node:path";

function resolveMode(): string {
  const raw = process.env.HX_ENV || process.env.NODE_ENV || (process.env.VITEST ? "test" : "");
  const mode = raw.trim().toLowerCase();
  if (mode === "production" || mode === "test" || mode === "development") return mode;
  return process.env.ELECTRON_IS_DEV === "true" ? "development" : "production";
}

function parseEnvFile(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (!key) continue;
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function loadEnvFile(filePath: string, override = false): void {
  if (!fs.existsSync(filePath)) return;
  const parsed = parseEnvFile(fs.readFileSync(filePath, "utf8"));
  for (const [key, value] of Object.entries(parsed)) {
    if (override || process.env[key] === undefined) process.env[key] = value;
  }
}

function candidateRoots(): string[] {
  const roots = [path.resolve(__dirname, ".."), process.cwd()];
  return roots.filter((root, index) => roots.indexOf(root) === index);
}

function loadDesktopEnv(): void {
  const mode = resolveMode();
  const baseFiles = [".env", `.env.${mode}`];
  const localFiles = [".env.local", `.env.${mode}.local`];
  for (const root of candidateRoots()) {
    for (const file of baseFiles) {
      loadEnvFile(path.join(root, file), false);
    }
    for (const file of localFiles) {
      loadEnvFile(path.join(root, file), true);
    }
  }
}

loadDesktopEnv();

