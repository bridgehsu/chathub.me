import { defineConfig } from "vitest/config";
// hookTimeout 提高到 30s：每个套件 beforeAll 需重放全部迁移（sqlite3 子进程）+ argon2 哈希，
// 迁移增多后冷启动可能超过默认 10s。testTimeout 同步放宽。
export default defineConfig({
  test: { include: ["test/**/*.test.ts"], hookTimeout: 30000, testTimeout: 20000 }
});
