#!/usr/bin/env node
const { spawn } = require("node:child_process");

const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const viteUrl = "http://127.0.0.1:5175/";
let viteProcess = null;
let electronProcess = null;

function run(args, env) {
  return spawn(pnpm, args, { cwd: process.cwd(), env: { ...process.env, ...env }, stdio: "inherit" });
}

async function viteReady() {
  try {
    const response = await fetch(viteUrl);
    return response.ok;
  } catch {
    return false;
  }
}

async function waitForVite() {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (await viteReady()) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Vite 未能在 20 秒内启动：${viteUrl}`);
}

function cleanup() {
  if (electronProcess && !electronProcess.killed) electronProcess.kill("SIGTERM");
  if (viteProcess && !viteProcess.killed) viteProcess.kill("SIGTERM");
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    cleanup();
    process.exit(0);
  });
}

async function main() {
  if (await viteReady()) {
    console.log(`[desktop-dev] 复用 Vite：${viteUrl}`);
  } else {
    console.log("[desktop-dev] 启动 Vite…");
    viteProcess = run(["--filter", "@hx/desktop", "run", "dev"]);
    await waitForVite();
  }

  console.log("[desktop-dev] 启动 Electron…");
  electronProcess = run(["--filter", "@hx/desktop", "run", "start"], {
    HX_ENV: "development",
    ELECTRON_IS_DEV: "true",
    VITE_DEV_SERVER_URL: viteUrl.replace(/\/$/, "")
  });
  electronProcess.on("exit", (code) => {
    if (viteProcess && !viteProcess.killed) viteProcess.kill("SIGTERM");
    process.exitCode = code || 0;
  });
}

main().catch((error) => {
  console.error(`[desktop-dev] ${error.message}`);
  cleanup();
  process.exitCode = 1;
});
