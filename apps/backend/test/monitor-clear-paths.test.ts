import { describe, it, expect } from "vitest";
import { assertClearPaths, selectClearPaths, validateClearPath } from "../src/monitor/clear-paths.js";

describe("clear-paths validation", () => {
  it("accepts tenant absolute paths and rejects system roots", () => {
    expect(validateClearPath("C:\\CompanyData", "windows")).toBeNull();
    expect(validateClearPath("/Users/Shared/CompanyData", "macos")).toBeNull();
    expect(validateClearPath("C:\\", "windows")).toBe("refusing to delete filesystem root");
    expect(validateClearPath("C:\\Windows\\System32", "windows")).toBe("refusing to delete protected system path");
    expect(validateClearPath("/etc/passwd", "macos")).toBe("refusing to delete protected system path");
    expect(validateClearPath("CompanyData", "windows")).toBe("path must be absolute");
    expect(validateClearPath("C:\\foo\\..\\bar", "windows")).toBe("path must not contain . or ..");
  });

  it("picks paths by device os", () => {
    const config = { macos_paths: ["/Users/Shared/A"], windows_paths: ["C:\\CompanyData"] };
    expect(selectClearPaths("windows", config).paths).toEqual(["C:\\CompanyData"]);
    expect(selectClearPaths("darwin", config).paths).toEqual(["/Users/Shared/A"]);
    expect(selectClearPaths("linux", config).platform).toBe("unsupported");
    expect(() => assertClearPaths({ macos_paths: ["/"], windows_paths: [] })).toThrow(/filesystem root/);
  });
});
