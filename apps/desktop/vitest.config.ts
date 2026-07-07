import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["electron/__tests__/**/*.test.ts", "src/**/*.test.ts"]
  }
});
