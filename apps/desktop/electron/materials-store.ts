import { app } from "electron";
import * as fs from "node:fs";
import * as path from "node:path";

const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".bmp"]);
const MAX_THUMB_BYTES = 2 * 1024 * 1024;

export interface MaterialItem {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  thumbnailDataUrl: string;
}

function mimeForExt(ext: string): string {
  const map: Record<string, string> = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".bmp": "image/bmp"
  };
  return map[ext.toLowerCase()] ?? "application/octet-stream";
}

function materialsConfigPath(): string {
  return path.join(app.getPath("userData"), "materials-config.json");
}

/** 默认本地素材目录；后续可改为从后端拉取列表。 */
export function defaultMaterialsDir(): string {
  if (process.env.HX_MATERIALS_DIR) return path.resolve(process.env.HX_MATERIALS_DIR);
  return path.resolve(__dirname, "..", "materials");
}

export function getMaterialsDir(): string {
  try {
    const raw = fs.readFileSync(materialsConfigPath(), "utf8");
    const cfg = JSON.parse(raw) as { folder?: string };
    if (typeof cfg.folder === "string" && fs.existsSync(cfg.folder)) {
      return path.resolve(cfg.folder);
    }
  } catch {
    /* use default */
  }
  const def = defaultMaterialsDir();
  if (!fs.existsSync(def)) fs.mkdirSync(def, { recursive: true });
  return def;
}

export function setMaterialsDir(folder: string): boolean {
  const resolved = path.resolve(folder);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) return false;
  fs.mkdirSync(path.dirname(materialsConfigPath()), { recursive: true });
  fs.writeFileSync(materialsConfigPath(), JSON.stringify({ folder: resolved }, null, 2));
  return true;
}

export function listMaterialImages(dir: string): MaterialItem[] {
  const resolved = path.resolve(dir);
  if (!fs.existsSync(resolved)) return [];
  const entries = fs.readdirSync(resolved, { withFileTypes: true });
  const items: MaterialItem[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!IMAGE_EXT.has(ext)) continue;
    const full = path.join(resolved, entry.name);
    const stat = fs.statSync(full);
    if (stat.size > MAX_THUMB_BYTES) continue;
    const buf = fs.readFileSync(full);
    const mimeType = mimeForExt(ext);
    const thumbnailDataUrl = `data:${mimeType};base64,${buf.toString("base64")}`;
    items.push({
      id: entry.name,
      name: entry.name,
      mimeType,
      sizeBytes: stat.size,
      thumbnailDataUrl
    });
  }
  return items.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
}

export function resolveMaterialPath(dir: string, id: string): string | null {
  if (!id || id.includes("..") || id.includes("/") || id.includes("\\")) return null;
  const resolvedDir = path.resolve(dir);
  const full = path.resolve(resolvedDir, id);
  if (!full.startsWith(resolvedDir + path.sep) && full !== resolvedDir) return null;
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
  const ext = path.extname(full).toLowerCase();
  if (!IMAGE_EXT.has(ext)) return null;
  return full;
}

export function readImagePayload(filePath: string): { base64: string; mimeType: string; name: string } {
  const ext = path.extname(filePath).toLowerCase();
  const buf = fs.readFileSync(filePath);
  return {
    base64: buf.toString("base64"),
    mimeType: mimeForExt(ext),
    name: path.basename(filePath)
  };
}
