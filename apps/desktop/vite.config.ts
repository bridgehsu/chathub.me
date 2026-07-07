import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const pkg = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  plugins: [react()],
  base: "./",
  resolve: {
    alias: [
      { find: "@hx/design-tokens/tokens.css", replacement: pkg("../../packages/design-tokens/src/tokens.css") },
      { find: "@hx/design-tokens", replacement: pkg("../../packages/design-tokens/src/index.ts") },
      { find: "@hx/ui/ui.css", replacement: pkg("../../packages/ui/src/ui.css") },
      { find: "@hx/ui", replacement: pkg("../../packages/ui/src/index.ts") },
      { find: "@hx/mock-data", replacement: pkg("../../packages/mock-data/src/index.ts") },
      { find: "@hx/shared-types", replacement: pkg("../../packages/shared-types/src/index.ts") }
    ]
  },
  server: { port: 5175 }
});
