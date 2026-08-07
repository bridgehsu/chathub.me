/**
 * electron-builder afterPack：在打 DMG 前对 .app 做 deep ad-hoc 签名。
 * Apple Silicon 未正确签名 + 下载 quarantine → 会提示「已损坏」。
 */
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "darwin") return;

  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}.app`);
  if (!fs.existsSync(appPath)) {
    console.warn(`[afterPack] app not found: ${appPath}`);
    return;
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
    console.warn("[afterPack] codesign failed:", err && err.message ? err.message : err);
  }
};
