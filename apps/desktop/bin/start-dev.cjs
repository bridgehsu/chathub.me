#!/usr/bin/env node
const { spawn } = require("node:child_process");
const path = require("node:path");

const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const packageDir = path.join(__dirname, "..");
const viteUrl = "http://127.0.0.1:5175/";
let viteProcess = null;
let electronProcess = null;

function run(args, env) {
  return spawn(pnpm, args, { cwd: packageDir, env: { ...process.env, ...env }, stdio: "inherit" });
}

function runOnce(args, env) {
  return new Promise((resolve, reject) => {
    const child = run(args, env);
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${args.join(" ")} failed (exit ${code})`));
    });
  });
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
  // preload / main 改动不会被 Vite HMR；每次启动先编译，避免 window.hx.wa.* 缺方法。
  console.log("[desktop-dev] 编译 Electron 主进程/preload…");
  await runOnce(["run", "build:main"]);

  if (await viteReady()) {
    console.log(`[desktop-dev] 复用 Vite：${viteUrl}`);
  } else {
    console.log("[desktop-dev] 启动 Vite…");
    viteProcess = run(["run", "dev"]);
    await waitForVite();
  }

  console.log("[desktop-dev] 启动 Electron…");
  const electronEnv = {
    ...process.env,
    HX_ENV: "development",
    ELECTRON_IS_DEV: "true",
    VITE_DEV_SERVER_URL: viteUrl.replace(/\/$/, "")
  };
  delete electronEnv.ELECTRON_RUN_AS_NODE;
  electronProcess = spawn(pnpm, ["run", "start"], { cwd: packageDir, env: electronEnv, stdio: "inherit" });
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
