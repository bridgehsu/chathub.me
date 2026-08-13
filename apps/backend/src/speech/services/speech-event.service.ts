import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { getPrisma } from "../../common/db.js";
import { decodeJsonColumn, encodeJsonColumn } from "../../common/db-json.js";
import type { SpeechEventType } from "../types.js";

type Listener = (eventType: SpeechEventType, payload: Record<string, unknown>) => void;

/** 任务级事件总线：先落库再推送，支持 Last-Event-ID 重放。 */
class SpeechEventHub {
  private readonly emitters = new Map<string, EventEmitter>();

  private emitter(taskId: string): EventEmitter {
    let em = this.emitters.get(taskId);
    if (!em) {
      em = new EventEmitter();
      em.setMaxListeners(50);
      this.emitters.set(taskId, em);
    }
    return em;
  }

  subscribe(taskId: string, listener: Listener): () => void {
    const em = this.emitter(taskId);
    const wrapped = (eventType: SpeechEventType, payload: Record<string, unknown>) => listener(eventType, payload);
    em.on("event", wrapped);
    return () => {
      em.off("event", wrapped);
      if (em.listenerCount("event") === 0) this.emitters.delete(taskId);
    };
  }

  async publish(taskId: string, eventType: SpeechEventType, data: Record<string, unknown>): Promise<Record<string, unknown>> {
    const prisma = getPrisma();
    const eventId = `evt_${randomUUID().slice(0, 12)}`;
    const timestamp = Date.now();

    // 用事务拿到递增 sequence
    const row = await prisma.$transaction(async (tx) => {
      const last = await tx.speechTaskEvent.findFirst({
        where: { taskId },
        orderBy: { sequence: "desc" },
        select: { sequence: true }
      });
      const sequence = Number(last?.sequence ?? 0n) + 1;
      const payload = {
        eventId,
        taskId,
        sequence,
        timestamp,
        ...data
      };
      await tx.speechTaskEvent.create({
        data: {
          eventId,
          taskId,
          sequence: BigInt(sequence),
          eventType,
          // payload 是 JSON 列：PG jsonb 存对象，SQLite 派生 schema 是 TEXT 需序列化。
          payload: encodeJsonColumn(payload)
        }
      });
      return { sequence, payload };
    });

    this.emitter(taskId).emit("event", eventType, row.payload);
    return row.payload;
  }

  async listAfter(taskId: string, afterSequence: number): Promise<Array<{ eventType: string; payload: Record<string, unknown> }>> {
    const prisma = getPrisma();
    const rows = await prisma.speechTaskEvent.findMany({
      where: { taskId, sequence: { gt: BigInt(afterSequence) } },
      orderBy: { sequence: "asc" },
      take: 500
    });
    return rows.map((r) => ({
      eventType: r.eventType,
      payload: decodeJsonColumn(r.payload) ?? {}
    }));
  }
}

export const speechEventHub = new SpeechEventHub();

export async function publishSpeechEvent(
  taskId: string,
  eventType: SpeechEventType,
  data: Record<string, unknown> = {}
): Promise<Record<string, unknown>> {
  return speechEventHub.publish(taskId, eventType, data);
}
