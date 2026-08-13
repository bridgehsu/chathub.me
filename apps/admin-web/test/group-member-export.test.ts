import { describe, expect, it } from "vitest";
import {
  buildGroupMembersCsv,
  csvExcelText,
  formatMemberPhone,
  fmtMemberTime,
} from "../src/pages/GroupMemberExportDialog";
import type { ArchivedGroupMemberRow } from "../src/api/types";

describe("group member export csv", () => {
  it("formats phone with + and forces Excel text for phone/join time", () => {
    const members: ArchivedGroupMemberRow[] = [
      {
        display_name: "jxz",
        account: "8613800138000@c.us",
        phone: "8613800138000",
        role: "owner",
        is_admin: true,
        joined_at: "2026-07-16T09:18:00.000Z",
        left_at: null,
        status: "active",
      },
    ];
    const csv = buildGroupMembersCsv("导出测试", members, "whatsapp");
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("WhatsApp昵称,电话,角色,进群时间,状态");
    expect(csv).toContain(csvExcelText("+8613800138000"));
    const joined = fmtMemberTime("2026-07-16T09:18:00.000Z");
    expect(joined.length).toBeGreaterThan(8);
    expect(csv).toContain(csvExcelText(joined));
    // 不应导出裸日期串（会被 Excel 吃成 ###）
    const lines = csv.replace(/^\uFEFF/, "").split("\n");
    const data = lines[2]!;
    expect(data.includes(`="${joined}"`) || data.includes(csvExcelText(joined))).toBe(true);
  });

  it("leaves empty phone as empty excel-safe cell", () => {
    expect(formatMemberPhone(null)).toBe("");
    expect(formatMemberPhone("")).toBe("");
    expect(csvExcelText("")).toBe("");
    const members: ArchivedGroupMemberRow[] = [
      {
        display_name: "Rain",
        account: "123@lid",
        phone: null,
        role: "member",
        is_admin: false,
        joined_at: "2026-07-16T01:00:00.000Z",
        left_at: null,
        status: "active",
      },
    ];
    const csv = buildGroupMembersCsv("导出测试", members, "whatsapp");
    const dataLine = csv.replace(/^\uFEFF/, "").split("\n")[2]!;
    // 空电话：两逗号相邻（昵称后即角色前为空）
    expect(dataLine.startsWith("Rain,,成员,") || dataLine.includes("Rain,,成员")).toBe(true);
  });
});
