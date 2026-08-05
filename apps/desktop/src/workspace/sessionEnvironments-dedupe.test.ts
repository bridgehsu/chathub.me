import { describe, expect, it } from "vitest";
import { dedupeGroupsByName, remapEnvsToDedupedGroups } from "./sessionEnvironments";
import type { Group, SessionEnv } from "@hx/shared-types";

describe("dedupeGroupsByName", () => {
  it("keeps one VIP group and prefers default when names collide", () => {
    const groups: Group[] = [
      { id: "a", name: "VIP 客户" },
      { id: "b", name: "VIP 客户" },
      { id: "c", name: "VIP 客户" },
      { id: "d", name: "默认分组", isDefault: true },
      { id: "e", name: "新分组" }
    ];
    const out = dedupeGroupsByName(groups);
    expect(out.map((g) => g.name)).toEqual(["VIP 客户", "默认分组", "新分组"]);
    expect(out.find((g) => g.name === "VIP 客户")?.id).toBe("a");
  });

  it("remaps envs from duplicate group ids onto the kept id", () => {
    const previous: Group[] = [
      { id: "a", name: "VIP 客户" },
      { id: "b", name: "VIP 客户" }
    ];
    const kept = dedupeGroupsByName(previous);
    const envs: SessionEnv[] = [
      {
        id: "e1",
        groupId: "b",
        name: "环境1",
        platform: "whatsapp",
        owner: "admin",
        nickname: "admin",
        loginStatus: "offline",
        proxyOn: false,
        fingerprintOn: true,
        lastSyncAt: "—"
      }
    ];
    const remapped = remapEnvsToDedupedGroups(envs, kept, previous);
    expect(remapped[0].groupId).toBe("a");
  });
});
