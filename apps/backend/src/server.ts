import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { ZodError } from "zod";
import { loadConfig, type AppConfig } from "./common/config.js";
import { describeOutboundProxyForLog } from "./http/proxy.js";
import { loggerOptions } from "./common/logger.js";
import { registerOpenApi } from "./openapi/register.js";
import { healthRoutes } from "./routes/health.js";
import { authRoutes } from "./auth/routes.js";
import { userRoutes } from "./users/routes.js";
import { dlpRoutes } from "./dlp/routes.js";
import { auditRoutes } from "./audit/routes.js";
import { translationRoutes } from "./translation/routes.js";
import { translationAdminRoutes } from "./translation/admin-routes.js";
import { glossaryRoutes } from "./translation/glossary-routes.js";
import { protectedTermsRoutes } from "./translation/protected-terms-routes.js";
import { blockedTermsRoutes } from "./translation/blocked-terms-routes.js";
import { qualityRoutes } from "./translation/quality-routes.js";
import { settingsRoutes } from "./settings/routes.js";
import { imRoutes } from "./im/routes.js";
import { imAttachmentRoutes } from "./im/attachments.js";
import { realtimeRoutes } from "./im/realtime.js";
import { assignmentRoutes } from "./assignment/routes.js";
import { customerProfileRoutes } from "./customer-profile/routes.js";
import { releaseRoutes } from "./releases/routes.js";
import { releaseArtifactRoutes } from "./releases/artifacts.js";
import { updateStreamRoutes } from "./releases/stream.js";
import { archiveRoutes } from "./archive/routes.js";
import { archiveGroupRoutes } from "./archive/groups.js";
import { archiveImRoutes } from "./archive/im-routes.js";
import { takeoverRoutes } from "./takeover/routes.js";
import fastifyWebsocket from "@fastify/websocket";
import { ttsAdminRoutes, ttsClientRoutes } from "./tts/index.js";
import { mediaRoutes } from "./media/routes.js";
import { monitorRoutes } from "./monitor/routes.js";
import { sessionEnvRoutes } from "./session-env/routes.js";
import { clientCrashReportRoutes } from "./client-crash-reports/routes.js";
import { protocolAccountRoutes } from "./protocol-accounts/routes.js";
import fastifyStatic from "@fastify/static";
import fastifyMultipart from "@fastify/multipart";
import * as path from "node:path";
import { ttsStorageRoot } from "./tts/utils/storage.js";

/** 构建 Fastify 实例（供测试 inject 与 start 复用）。 */
export async function buildServer(_config: AppConfig): Promise<FastifyInstance> {
  const app = Fastify({
    logger: loggerOptions,
    genReqId: () => randomUUID(),
    requestIdHeader: "x-request-id"
  });

  await registerOpenApi(app);

  // CORS：管理端 test 构建会直连 :4000（跨域）；生产经网关 /api 同源。
  // OPTIONS 必须 return，否则会继续进鉴权路由导致预检失败。
  app.addHook("onRequest", async (req, reply) => {
    const origin = req.headers.origin;
    if (typeof origin === "string" && origin.length > 0) {
      reply.header("access-control-allow-origin", origin);
      reply.header("vary", "Origin");
    } else {
      reply.header("access-control-allow-origin", "*");
    }
    reply.header(
      "access-control-allow-headers",
      "authorization,content-type,x-request-id,last-event-id,accept,cache-control"
    );
    reply.header("access-control-allow-methods", "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS");
    reply.header("access-control-expose-headers", "x-request-id,content-type");
    reply.header("access-control-max-age", "600");
    if (req.method === "OPTIONS") {
      return reply.code(204).send();
    }
  });

  // 统一错误处理：不泄漏堆栈/敏感细节
  app.setErrorHandler((err: unknown, req, reply) => {
    if (err instanceof ZodError) {
      const first = err.issues[0];
      const field = first?.path?.length ? first.path.join(".") : "body";
      const detail = first?.message ?? "validation_failed";
      req.log.warn({ reqId: req.id, field, issue_count: err.issues.length }, "validation_error");
      return reply.status(400).send({
        ok: false,
        error: "validation_error",
        message: `${field}: ${detail}`,
        reqId: req.id
      });
    }
    const e = err as { message?: string; name?: string; statusCode?: number };
    req.log.error({ err: { message: e.message, name: e.name }, reqId: req.id }, "request_error");
    const status = e.statusCode ?? 500;
    reply.status(status).send({ ok: false, error: status >= 500 ? "internal_error" : (e.message ?? "error"), reqId: req.id });
  });

  app.setNotFoundHandler((req, reply) => {
    reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
  });

  // @fastify/multipart registers a process-wide content-type parser and must
  // only be installed once. Endpoint-specific limits remain enforced in their
  // respective handlers (IM/media/speech/release); 512MB covers archive and
  // installer streaming uploads at the parser layer.
  await app.register(fastifyMultipart, {
    limits: { fileSize: 512 * 1024 * 1024, files: 5 }
  });

  void app.register(healthRoutes);
  void app.register(authRoutes);
  void app.register(userRoutes);
  void app.register(dlpRoutes);
  void app.register(auditRoutes);
  void app.register(settingsRoutes);
  void app.register(translationAdminRoutes);
  void app.register(translationRoutes);
  void app.register(glossaryRoutes);
  void app.register(protectedTermsRoutes);
  void app.register(blockedTermsRoutes);
  void app.register(qualityRoutes);
  void app.register(imRoutes);
  void app.register(assignmentRoutes);
  void app.register(customerProfileRoutes);

  void app.register(imAttachmentRoutes);
  void app.register(releaseArtifactRoutes);

  void app.register(releaseRoutes);
  void app.register(archiveRoutes);
  void app.register(archiveGroupRoutes);
  void app.register(archiveImRoutes);
  void app.register(takeoverRoutes);

  // 内部 IM 实时通道（WebSocket）
  await app.register(fastifyWebsocket);
  void app.register(realtimeRoutes);
  void app.register(updateStreamRoutes);

  void app.register(ttsAdminRoutes);
  void app.register(ttsClientRoutes);
  void app.register(mediaRoutes);
  void app.register(monitorRoutes);
  void app.register(sessionEnvRoutes);
  void app.register(clientCrashReportRoutes);
  void app.register(protocolAccountRoutes);

  // 长语音分段识别 + SSE（复用根 multipart；上传大小由 speech handler 校验）
  const { speechRoutes } = await import("./speech/index.js");
  void app.register(speechRoutes);

  // TTS 音频静态文件（本地存储；生产可换 OSS + CDN）
  const mediaRoot = path.dirname(ttsStorageRoot());
  await app.register(fastifyStatic, {
    root: mediaRoot,
    prefix: "/media/",
    decorateReply: false
  });

  return app;
}

async function start(): Promise<void> {
  const config = loadConfig(); // 缺 master key/jwt/db → 抛错，启动失败
  const app = await buildServer(config);
  try {
    const host = process.env.HOST ?? "0.0.0.0";
    await app.listen({ port: config.PORT, host });
    const outboundProxy = describeOutboundProxyForLog();
    if (outboundProxy === "unset") {
      app.log.warn("outbound_proxy_unset: Google 翻译将直连，大陆环境通常会 TRANSLATION_PROVIDER_TIMEOUT");
    } else {
      app.log.info({ outbound_proxy: outboundProxy }, "outbound_proxy");
    }
  } catch (err) {
    app.log.error(err, "listen_failed");
    process.exit(1);
  }
}

// 仅在直接运行时启动（测试时只 import buildServer）
const isMain = process.env.HX_DISABLE_AUTO_START !== "true" && process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) void start();
