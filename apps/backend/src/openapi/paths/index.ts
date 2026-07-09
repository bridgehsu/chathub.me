import { authPaths, healthPaths } from "./health-auth.js";
import { settingsPaths, auditPaths } from "./settings-audit.js";
import { usersPaths } from "./users.js";
import { dlpPaths } from "./dlp.js";
import { translationPaths } from "./translation.js";
import { translationAdminPaths, translationQualityPaths } from "./translation-admin.js";
import { termsPaths } from "./terms.js";
import type { Op } from "./helpers.js";

/** 合并全部模块路径定义。 */
export const openApiPaths: Record<string, Op> = {
  ...healthPaths,
  ...authPaths,
  ...usersPaths,
  ...settingsPaths,
  ...auditPaths,
  ...dlpPaths,
  ...translationPaths,
  ...translationAdminPaths,
  ...translationQualityPaths,
  ...termsPaths
};
