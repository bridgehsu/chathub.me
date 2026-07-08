import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { listMaterialImages, resolveMaterialPath } from "../materials-store";
import { buildSendMaterialImageInjection } from "../wa-material-send";

describe("materials-store", () => {
  it("lists image files and blocks path traversal", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hx-materials-"));
    fs.writeFileSync(path.join(dir, "a.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    fs.writeFileSync(path.join(dir, "note.txt"), "skip");
    const items = listMaterialImages(dir);
    expect(items).toHaveLength(1);
    expect(items[0]?.id).toBe("a.png");
    expect(resolveMaterialPath(dir, "../secret.png")).toBeNull();
    expect(resolveMaterialPath(dir, "a.png")).toBe(path.join(dir, "a.png"));
  });
});

describe("wa-material-send", () => {
  it("builds injection with escaped payload", () => {
    const code = buildSendMaterialImageInjection({
      base64: "aGVsbG8=",
      mimeType: "image/png",
      fileName: 'test "1".png'
    });
    expect(code).toContain("aGVsbG8=");
    expect(code).toContain("image/png");
    expect(code).toContain('test \\"1\\".png');
    expect(code).toContain("no_chat_text_logged");
  });
});
