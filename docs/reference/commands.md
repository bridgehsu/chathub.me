# 常用命令

## 开发

```bash
cd apps/backend && pnpm dev
cd apps/admin && pnpm dev
cd apps/desktop && pnpm dev:full
cd docs && pnpm dev
```

## 检查 / 构建

```bash
cd apps/backend && pnpm typecheck && pnpm test && pnpm build
cd apps/admin && pnpm typecheck && pnpm test && pnpm build
cd apps/desktop && pnpm typecheck && pnpm test && pnpm build
cd docs && pnpm build
```

## 部署

推送到 Gitea `main` 后由 Actions 构建并发布（backend 镜像 + admin 静态文件），详见 [Gitea CI](../guide/gitea-ci.md)。桌面端不在流水线里打包。
