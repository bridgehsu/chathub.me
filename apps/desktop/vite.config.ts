import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const pkg = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const configDir = fileURLToPath(new URL(".", import.meta.url));

/** 开发时代理到后端，避免浏览器跨域。环境文件须在配置阶段显式读取。 */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, configDir, "");
  const apiProxyTarget = env.VITE_API_PROXY_TARGET || process.env.VITE_API_PROXY_TARGET || "http://127.0.0.1:4000";
  // 本机 Fastify 路由不含 /api；远端网关则保留该前缀。
  const stripApiPrefix = env.VITE_API_PROXY_STRIP_PREFIX === "true";
  return {
  plugins: [react()],
  base: "./",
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
  server: {
    // Electron 开发任务通过 VITE_DEV_SERVER_URL 加载 IPv4 回环地址；固定绑定避免 localhost 解析到 ::1 后黑屏。
    host: "127.0.0.1",
    port: 5175,
    strictPort: true,
    proxy: {
      "/api": {
        target: apiProxyTarget,
        changeOrigin: true,
        ws: true,
        ...(stripApiPrefix ? { rewrite: (requestPath: string) => requestPath.replace(/^\/api(?=\/|$)/, "") } : {})
      },
      "/media": {
        target: apiProxyTarget,
        changeOrigin: true
      }
    }
  }
  };
});
