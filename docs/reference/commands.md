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

```bash
cd apps/backend && pnpm deploy
cd apps/admin && pnpm deploy
```
