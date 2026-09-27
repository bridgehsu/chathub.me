# 快速开始

HX Translator 是一个 monorepo 工程，包含后端 API、管理后台和 Electron 桌面端。

## 环境要求

- Node.js 20 或更高版本
- pnpm 11.7.0 或兼容版本

## 安装依赖

```bash
pnpm install
```

如果项目提供初始化脚本，可以执行：

```bash
./setup.sh
```

## 本地启动

后端、管理后台和桌面端通常需要分别启动。

```bash
pnpm --filter @hx/backend dev
pnpm dev:admin
pnpm dev:desktop
```

## 文档站

启动 VitePress 文档站：

```bash
pnpm docs:dev
```

构建静态站点：

```bash
pnpm docs:build
```

预览构建产物：

```bash
pnpm docs:preview
```
