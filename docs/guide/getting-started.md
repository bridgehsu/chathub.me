# 快速开始

各工程独立 `package.json`，请进入对应目录安装依赖。

## 环境要求

- Node.js 20+
- pnpm 11（推荐）

## 一键初始化

在仓库根目录：

```bash
./scripts/setup.sh
```

## 手动安装

```bash
cd apps/backend && pnpm install
cd apps/admin && pnpm install
cd apps/desktop && pnpm install
cd docs && pnpm install
```

## 本地启动

```bash
cd apps/backend && set -a; . .env; set +a; pnpm dev
cd apps/admin && pnpm dev
cd apps/desktop && pnpm dev:full
cd docs && pnpm dev
```

推送到 Gitea `main` 后的 backend / admin 构建见 [Gitea CI](./gitea-ci.md)。桌面端不在流水线中打包。
