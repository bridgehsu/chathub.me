import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 71).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 73).toString("base64");
process.env.HX_JWT_SECRET = "dbjson-test-secret-dbjson-test-secret-1234";
process.env.DATABASE_URL = "file:./test-db-json.db";
process.env.NODE_ENV = "test";

let prisma: import("@prisma/client").PrismaClient;

beforeAll(async () => {
  resetSqliteDatabase("test-db-json.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
});
afterAll(async () => { await prisma?.$disconnect(); });

/**
 * JSON 列（schema.prisma 的 `Json`）在 PG 是 jsonb、在派生的 SQLite schema 里是 TEXT。
 * 这几条锁住 db-json 的编解码契约——写错会在 SQLite 上直接抛类型错，
 * 而生产 PG 不会报，属于只在一侧炸的那类问题。
 */
describe("db-json 编解码", () => {
  it("decodeJsonColumn 兼容两种 provider 的读出形态", async () => {
    const { decodeJsonColumn } = await import("../src/common/db-json.js");
    // SQLite：字符串
    expect(decodeJsonColumn('{"a":1}')).toEqual({ a: 1 });
    // PG：已经是对象
    expect(decodeJsonColumn({ a: 1 })).toEqual({ a: 1 });
    // 空/坏数据一律 null，不抛
    expect(decodeJsonColumn(null)).toBeNull();
    expect(decodeJsonColumn(undefined)).toBeNull();
    expect(decodeJsonColumn("不是 json")).toBeNull();
    expect(decodeJsonColumn("[1,2]")).toBeNull();
    expect(decodeJsonColumn([1, 2])).toBeNull();
    expect(decodeJsonColumn(42)).toBeNull();
  });

  it("SpeechTaskEvent.payload 在 SQLite 上可写入并原样读回", async () => {
    const { publishSpeechEvent, speechEventHub } = await import("../src/speech/services/speech-event.service.js");
    const taskId = "task-json-1";
    await prisma.speechTask.create({
      data: {
        taskId, tenantId: "t1", userId: "u1", messageId: "m1", conversationId: "c1",
        sourceLanguage: "zh", targetLanguage: "en",
        originalFileUrl: "http://x/a.mp3", originalObjectKey: "a.mp3", status: "queued"
      }
    });

    const published = await publishSpeechEvent(taskId, "task.created", { status: "queued", progress: 0 });
    expect(published).toMatchObject({ taskId, sequence: 1, status: "queued", progress: 0 });

    // 落库形态：SQLite 下是字符串，PG 下是对象——两边都必须能解回同一个对象
    const row = await prisma.speechTaskEvent.findFirst({ where: { taskId } });
    expect(row).not.toBeNull();
    const { decodeJsonColumn } = await import("../src/common/db-json.js");
    expect(decodeJsonColumn(row!.payload)).toMatchObject({ status: "queued", progress: 0 });

    // 重放路径（SSE 断线续传用的就是它）
    const replay = await speechEventHub.listAfter(taskId, 0);
    expect(replay).toHaveLength(1);
    expect(replay[0].eventType).toBe("task.created");
    expect(replay[0].payload).toMatchObject({ status: "queued", progress: 0 });
  });
});
