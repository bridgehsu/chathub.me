import type { FastifyInstance } from "fastify";

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get("/health", async () => ({ ok: true, status: "healthy", ts: new Date().toISOString() }));
  app.get("/version", async () => ({ ok: true, name: "hx-backend", version: "0.1.0", stage: "MVP4" }));
}
