#!/usr/bin/env node
/**
 * 修复 node_modules/electron/dist 里被展开成实体副本的 .framework。
 * 使用 --config.electronDist=... 时，源目录若已 ambiguous，打包后 codesign 会失败。
 */
const path = require("node:path");
const fs = require("node:fs");
const { normalizeAppFrameworks } = require("../build/afterPack.cjs");

const projectDir = path.join(__dirname, "..");
const electronApp = path.join(projectDir, "node_modules", "electron", "dist", "Electron.app");

if (!fs.existsSync(electronApp)) {
  console.warn(`[repair-electron-frameworks] skip: ${electronApp} not found`);
  process.exit(0);
}

const fixed = normalizeAppFrameworks(electronApp);
console.log(`[repair-electron-frameworks] fixed ${fixed} framework(s) in Electron.app`);
