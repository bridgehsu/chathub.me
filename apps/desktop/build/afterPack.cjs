/**
 * electron-builder afterPack：
 * 1) 修复 .framework 被展开成实体副本后的 ambiguous 结构（Versions/Current 应变为符号链接）
 * 2) 再对 .app 做 ad-hoc 签名（无 Developer ID 时避免「已损坏」）
 */
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

function rm(target) {
  let st;
  try {
    st = fs.lstatSync(target);
  } catch {
    return;
  }
  if (st.isSymbolicLink() || st.isFile()) {
    fs.unlinkSync(target);
    return;
  }
  fs.rmSync(target, { recursive: true, force: true });
}

/**
 * 将 macOS .framework 恢复为标准布局：
 *   Versions/A/<content>
 *   Versions/Current -> A
 *   <name> -> Versions/Current/<name>
 */
function normalizeFramework(fwPath) {
  const versionsDir = path.join(fwPath, "Versions");
  if (!fs.existsSync(versionsDir)) return false;

  const versionA = path.join(versionsDir, "A");
  const current = path.join(versionsDir, "Current");

  if (!fs.existsSync(versionA)) {
    if (fs.existsSync(current) && !fs.lstatSync(current).isSymbolicLink()) {
      fs.renameSync(current, versionA);
    } else {
      return false;
    }
  }

  // Current 必须是指向 A 的符号链接（实体目录会让 codesign 报 ambiguous）
  if (fs.existsSync(current) || fs.lstatSync(current, { throwIfNoEntry: false })) {
    rm(current);
  }
  fs.symlinkSync("A", current);

  for (const name of fs.readdirSync(versionA)) {
    if (name === "_CodeSignature") continue;
    const top = path.join(fwPath, name);
    if (fs.existsSync(top) || fs.lstatSync(top, { throwIfNoEntry: false })) {
      const st = fs.lstatSync(top);
      if (st.isSymbolicLink()) {
        const link = fs.readlinkSync(top);
        if (link === path.join("Versions", "Current", name) || link === `Versions/Current/${name}`) {
          continue;
        }
      }
      rm(top);
    }
    fs.symlinkSync(path.join("Versions", "Current", name), top);
  }
  return true;
}

function walkFrameworks(rootDir, onFramework) {
  if (!fs.existsSync(rootDir)) return;
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (entry.name.endsWith(".framework")) onFramework(full);
      else walkFrameworks(full, onFramework);
    }
  }
}

function normalizeAppFrameworks(appPath) {
  const frameworksDir = path.join(appPath, "Contents", "Frameworks");
  let fixed = 0;
  walkFrameworks(frameworksDir, (fw) => {
    if (normalizeFramework(fw)) {
      fixed += 1;
      console.log(`[afterPack] normalized framework: ${path.basename(fw)}`);
    }
  });
  return fixed;
}

exports.normalizeFramework = normalizeFramework;
exports.normalizeAppFrameworks = normalizeAppFrameworks;

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "darwin") return;

  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}.app`);
  if (!fs.existsSync(appPath)) {
    console.warn(`[afterPack] app not found: ${appPath}`);
    return;
  }

  try {
    normalizeAppFrameworks(appPath);
  } catch (err) {
    console.warn("[afterPack] framework normalize failed:", err && err.message ? err.message : err);
  }

  const entitlements = path.join(context.packager.projectDir, "build", "entitlements.mac.plist");
  console.log(`[afterPack] ad-hoc deep sign: ${appPath}`);

  try {
    if (fs.existsSync(entitlements)) {
      execFileSync(
        "codesign",
        ["--force", "--deep", "--options", "runtime", "--entitlements", entitlements, "--sign", "-", appPath],
        { stdio: "inherit" }
      );
    } else {
      execFileSync("codesign", ["--force", "--deep", "--sign", "-", appPath], { stdio: "inherit" });
    }
    execFileSync("codesign", ["--verify", "--deep", "--strict", "--verbose=2", appPath], { stdio: "inherit" });
  } catch (err) {
    // electron-builder 仍会再签一次；这里失败不阻断，但结构已修好后通常可通过
    console.warn("[afterPack] codesign failed:", err && err.message ? err.message : err);
  }
};
