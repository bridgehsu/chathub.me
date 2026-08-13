/** 默认脱敏的 logger 配置（pino，经 Fastify）。禁止打印敏感字段明文。 */
export const loggerOptions = {
  level: process.env.LOG_LEVEL ?? "info",
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "password",
      "*.password",
      "token",
      "*.token",
      "access",
      "refresh",
      "*.refresh",
      "HX_MASTER_KEY",
      "HX_JWT_SECRET",
      "HX_LOOKUP_KEY",
      "*.password_hash",
      "*.token_hash",
      "*.email_encrypted",
      "*.metadata_encrypted",
      "*.value_encrypted"
    ],
    censor: "[REDACTED]"
  }
};
