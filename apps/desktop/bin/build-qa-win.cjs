#!/usr/bin/env node
"use strict";

const { spawnSync } = require("node:child_process");
const path = require("node:path");

const desktopDir = path.join(__dirname, "..");
const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

function run(command, args) {
  const result = spawnSync(command, args, { cwd: desktopDir, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status || 1);
}

run(process.execPath, [path.join(__dirname, "ensure-win-ffmpeg.cjs")]);
run(pnpm, [
  "exec", "electron-builder", "--win",
  "--config.extraMetadata.qaCrashTestEnabled=true",
  "--config.artifactName=HX-Translator-QA-${version}-${arch}.${ext}"
]);
