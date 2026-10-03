import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const pkg = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: "@hx/design-tokens/tokens.css", replacement: pkg("./src/lib/hx/design-tokens/src/tokens.css") },
      { find: "@hx/design-tokens", replacement: pkg("./src/lib/hx/design-tokens/src/index.ts") },
      { find: "@hx/ui/ui.css", replacement: pkg("./src/lib/hx/ui/src/ui.css") },
      { find: "@hx/ui", replacement: pkg("./src/lib/hx/ui/src/index.ts") },
      { find: "@hx/mock-data", replacement: pkg("./src/lib/hx/mock-data/src/index.ts") },
      { find: "@hx/shared-types", replacement: pkg("./src/lib/hx/shared-types/src/index.ts") },
      { find: "@hx/translation-core", replacement: pkg("./src/lib/hx/translation-core/src/index.ts") }
    ]
  },
  test: {
    environment: "jsdom",
    include: ["electron/__tests__/**/*.test.ts", "src/**/*.test.ts"]
  }
});
