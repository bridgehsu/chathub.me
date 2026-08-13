import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 51).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 53).toString("base64");
process.env.HX_JWT_SECRET = "profile-test-secret-profile-test-123456";
process.env.DATABASE_URL = "file:./test-customer-profile.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let tenantId: string;
const PW = "Secret123!pass";
const tok: Record<string, string> = {};

async function mkUser(username: string, role: string) {
  const { hashPassword } = await import("../src/auth/password.js");
  await prisma.user.create({
    data: { tenantId, username, role, status: "active", passwordHash: await hashPassword(PW) }
  });
}
const login = async (username: string) =>
  (await app.inject({ method: "POST", url: "/auth/login", payload: { username, password: PW } })).json().data?.access as string;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

beforeAll(async () => {
  resetSqliteDatabase("test-customer-profile.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { seedPermissions } = await import("../src/rbac/permissions.js");
  const t = await prisma.tenant.create({ data: { name: "T" } });
  tenantId = t.id;
  await seedPermissions(prisma);
  await mkUser("admin", "Admin");
  await mkUser("agent1", "Agent");
  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.ready();
  tok.admin = await login("admin");
  tok.agent1 = await login("agent1");
});
afterAll(async () => {
  await app?.close();
  await prisma?.$disconnect();
});

describe("customer profiles", () => {
  it("lookup returns empty template when profile missing", async () => {
    const r = await app.inject({
      method: "GET",
      url: "/customer-profiles/lookup?env_id=env1&platform=whatsapp&conversation_id=wa:123@c.us",
      headers: auth(tok.agent1)
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.exists).toBe(false);
    expect(r.json().data.profile.ai_init_status).toBe("none");
  });

  it("upsert creates and updates manual profile", async () => {
    const create = await app.inject({
      method: "PUT",
      url: "/customer-profiles/upsert",
      headers: auth(tok.agent1),
      payload: {
        env_id: "env-wa-1",
        platform: "whatsapp",
        conversation_id: "wa:123@c.us",
        peer_name: "Alice",
        name: "Alice",
        region: "MY",
        tags: ["新客"],
        agent_note: "prefer EN"
      }
    });
    expect(create.statusCode).toBe(200);
    expect(create.json().data.name).toBe("Alice");
    expect(create.json().data.ai_init_status).toBe("manual");
    const id = create.json().data.id;

    const update = await app.inject({
      method: "PUT",
      url: "/customer-profiles/upsert",
      headers: auth(tok.agent1),
      payload: {
        env_id: "env-wa-1",
        platform: "whatsapp",
        conversation_id: "wa:123@c.us",
        name: "Alice Updated",
        region: "MY",
        tags: ["高意向"]
      }
    });
    expect(update.statusCode).toBe(200);
    expect(update.json().data.id).toBe(id);
    expect(update.json().data.name).toBe("Alice Updated");
    expect(update.json().data.tags).toEqual(["高意向"]);
  });

  it("list masks conversation id for admin", async () => {
    const r = await app.inject({
      method: "GET",
      url: "/customer-profiles?platform=whatsapp",
      headers: auth(tok.admin)
    });
    expect(r.statusCode).toBe(200);
    const rows = r.json().data.rows as Array<{ conversation_id: string; conversation_id_masked: string }>;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].conversation_id).toContain("•••");
  });

  it("ai-init reserved endpoint returns 501", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/customer-profiles/ai-init",
      headers: auth(tok.admin),
      payload: {
        env_id: "env-wa-1",
        platform: "telegram",
        conversation_id: "tg:12345"
      }
    });
    expect(r.statusCode).toBe(501);
    expect(r.json().error).toBe("ai_not_enabled");
  });

  it("detail read allowed for admin, forbidden for agent by default", async () => {
    const list = await app.inject({
      method: "GET",
      url: "/customer-profiles?platform=whatsapp",
      headers: auth(tok.admin)
    });
    const id = list.json().data.rows[0]?.id as string;
    expect(id).toBeTruthy();

    const adminDetail = await app.inject({
      method: "GET",
      url: `/customer-profiles/${id}`,
      headers: auth(tok.admin)
    });
    expect(adminDetail.statusCode).toBe(200);
    expect(adminDetail.json().data.id).toBe(id);

    const agentDetail = await app.inject({
      method: "GET",
      url: `/customer-profiles/${id}`,
      headers: auth(tok.agent1)
    });
    expect(agentDetail.statusCode).toBe(403);
  });
});
