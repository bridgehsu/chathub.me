-- 版本发布平台细分：mac_arm64 | mac_x64 | win_x64（迁移旧 mac/win）
UPDATE "app_releases" SET "platform" = 'mac_arm64' WHERE "platform" = 'mac';
UPDATE "app_releases" SET "platform" = 'win_x64' WHERE "platform" = 'win';
UPDATE "release_artifacts" SET "platform" = 'mac_arm64' WHERE "platform" = 'mac';
UPDATE "release_artifacts" SET "platform" = 'win_x64' WHERE "platform" = 'win';
