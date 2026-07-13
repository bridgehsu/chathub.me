import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const pkg = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** 开发时代理到远程/线上后端，避免浏览器跨域。 */
const API_PROXY_TARGET = process.env.VITE_API_PROXY_TARGET || "http://192.168.1.65:4000";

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
  server: {
    port: 5175,
    proxy: {
      "/api": {
        target: API_PROXY_TARGET,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
        ws: true
      },
      "/media": {
        target: API_PROXY_TARGET,
        changeOrigin: true
      }
    }
  }
});
