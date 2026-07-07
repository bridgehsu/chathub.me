import { defineConfig } from "vitest/config";

// node 环境即可：API client / rbac / token 逻辑通过注入 fetch+storage 单测，无需 DOM。
export default defineConfig({
  test: { include: ["test/**/*.test.ts"], environment: "node" }
});
