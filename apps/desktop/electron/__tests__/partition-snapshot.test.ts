import { describe, expect, it } from "vitest";
import { isPartitionEntrySkippable } from "../partition-snapshot-core";

describe("isPartitionEntrySkippable", () => {
  it("skips Chromium cache dirs and lock files", () => {
    expect(isPartitionEntrySkippable("Cache/")).toBe(true);
    expect(isPartitionEntrySkippable("Code Cache/index")).toBe(true);
    expect(isPartitionEntrySkippable("GPUCache")).toBe(true);
    expect(isPartitionEntrySkippable("LOCK")).toBe(true);
    expect(isPartitionEntrySkippable("SingletonLock")).toBe(true);
    expect(isPartitionEntrySkippable("foo.tmp")).toBe(true);
  });

  it("keeps IndexedDB login-state files (aligned with example/partition.cjs)", () => {
    expect(isPartitionEntrySkippable("IndexedDB")).toBe(false);
    expect(isPartitionEntrySkippable("MANIFEST-000001")).toBe(false);
    expect(isPartitionEntrySkippable("CURRENT")).toBe(false);
    expect(isPartitionEntrySkippable("000003.log")).toBe(false);
    expect(isPartitionEntrySkippable("000005.ldb")).toBe(false);
    expect(isPartitionEntrySkippable("Cookies")).toBe(false);
  });
});
