import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildWaArchiveFingerprint, buildWaArchiveTraceCommitInjection } from "../wa-archive-trace";

describe("wa-archive-trace injection (v37)", () => {
  const src = readFileSync(join(__dirname, "../wa-archive-trace.ts"), "utf8");

  it("uses v37 and hot-upgrades older page injections", () => {
    expect(src).toContain('"mvp7-archive-v37"');
    expect(src).not.toContain('"mvp7-archive-v36"');
    expect(src).toContain('w.__hxArchiveTrace.version !== "mvp7-archive-v37"');
  });

  it("records message kind/fromMe at enqueue time for remove-guard fallback", () => {
    expect(src).toContain("kindById: {}");
    expect(src).toContain("fromMeById: {}");
    expect(src).toContain("state.kindById[message.id] = String(message.type || \"\")");
    expect(src).toContain("if (message.fromMe === true) state.fromMeById[message.id] = true");
    expect(src).toContain("kindKeys.length > 5000");
  });

  it("remove handler falls back to recorded kind/fromMe/mediaById when model attrs are stripped", () => {
    expect(src).toContain("state.kindById[message.id]");
    expect(src).toContain("state.fromMeById[message.id] === true");
    expect(src).toContain("state.mediaById && state.mediaById[message.id]");
    expect(src).toContain("if (fromMe && looksMedia && !isRevokedMessage(msg, message))");
  });

  it("drain peeks with slice and never splices inside the drain IPC", () => {
    const drainStart = src.indexOf("const DRAIN_INJECTION");
    const drainEnd = src.indexOf("buildWaArchiveTraceCommitInjection", drainStart);
    expect(drainStart).toBeGreaterThan(-1);
    expect(drainEnd).toBeGreaterThan(drainStart);
    const drainSrc = src.slice(drainStart, drainEnd);
    expect(drainSrc).toContain("state.queue.slice(0, 200)");
    expect(drainSrc).not.toContain("state.queue.splice(");
    expect(drainSrc).toContain("head_key");
  });

  it("main drain commits the peeked prefix after processing", () => {
    expect(src).toContain("buildWaArchiveTraceCommitInjection(drained.length, peeked.head_key || \"\")");
    expect(src).toContain("const events = [...this.pendingEvents, ...drained]");
  });

  it("scopes archive fingerprint by account env so multi-agent groups do not collide", () => {
    expect(src).toContain("buildWaArchiveFingerprint");
    expect(src).toContain("fingerprint(message, config.accountEnvId)");
    expect(src).toContain("`wa:${env}:${id}`");
  });
});

describe("buildWaArchiveFingerprint", () => {
  it("includes envId so two agents archiving the same WA id get distinct rows", () => {
    const msg = { id: "3EB0D09C1B6BAEE91BD524", chatId: "120363@g.us", fromMe: true };
    const a = buildWaArchiveFingerprint(msg, "env-sender");
    const b = buildWaArchiveFingerprint(msg, "env-receiver");
    expect(a).toBe("wa:env-sender:3EB0D09C1B6BAEE91BD524");
    expect(b).toBe("wa:env-receiver:3EB0D09C1B6BAEE91BD524");
    expect(a).not.toBe(b);
  });

  it("falls back to bare wa:id when env is missing", () => {
    expect(buildWaArchiveFingerprint({ id: "ABC" }, "")).toBe("wa:ABC");
  });
});

describe("buildWaArchiveTraceCommitInjection", () => {
  it("splices only after head-key verification", () => {
    const js = buildWaArchiveTraceCommitInjection(3, "message:created:true_1@c.us_ABC");
    expect(js).toContain('const expected = "message:created:true_1@c.us_ABC"');
    expect(js).toContain('if (headKey !== expected) return { ok: false, reason: "prefix_mismatch" }');
    expect(js).toContain("state.queue.splice(0, 3);");
  });

  it("skips verification when head key is empty", () => {
    const js = buildWaArchiveTraceCommitInjection(2, "");
    expect(js).toContain('const expected = ""');
    expect(js).toContain("state.queue.splice(0, 2);");
  });

  it("no-ops on non-positive count via early return", () => {
    const js = buildWaArchiveTraceCommitInjection(0, "x");
    expect(js).toContain("|| 0 <= 0) return { ok: true }");
  });
});
