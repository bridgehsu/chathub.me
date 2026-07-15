#!/usr/bin/env node
/**
 * Mac/Linux 交叉编译 Windows 包时，ffmpeg-static 默认只有宿主平台二进制。
 * 运行时 Windows 需要同目录下的 ffmpeg.exe，否则 TTS→语音气泡会回退成 MP3 附件。
 */
"use strict";

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

function resolveFfmpegStaticDir() {
  try {
    return path.dirname(require.resolve("ffmpeg-static/package.json"));
  } catch {
    return path.dirname(require.resolve("ffmpeg-static"));
  }
}

const dir = resolveFfmpegStaticDir();
const winBin = path.join(dir, "ffmpeg.exe");
if (fs.existsSync(winBin) && fs.statSync(winBin).size > 1_000_000) {
  console.log(`[ensure-win-ffmpeg] already present: ${winBin}`);
  process.exit(0);
}

console.log(`[ensure-win-ffmpeg] downloading Windows x64 ffmpeg into ${dir}`);
const installJs = path.join(dir, "install.js");
const result = spawnSync(process.execPath, [installJs], {
  env: {
    ...process.env,
    npm_config_platform: "win32",
    npm_config_arch: "x64"
  },
  stdio: "inherit"
});

if (result.status !== 0) {
  console.error("[ensure-win-ffmpeg] download failed");
  process.exit(result.status || 1);
}

if (!fs.existsSync(winBin)) {
  console.error(`[ensure-win-ffmpeg] expected file missing: ${winBin}`);
  process.exit(1);
}

console.log(`[ensure-win-ffmpeg] ready: ${winBin} (${fs.statSync(winBin).size} bytes)`);
