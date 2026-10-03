# 工程架构

ChatDB 将桌面端、管理后台、后端服务和文档站放在同一仓库中，各目录各自独立 `package.json`，分别安装与启动。

## 目录结构

```text
apps/
  backend/      后端 API 服务（独立 package.json）
  admin/    管理后台（独立 package.json）
  desktop/      Electron 桌面端（独立 package.json）
docs/           VitePress 文档站（独立 package.json）
config/         共享 tsconfig / eslint / prettier
```

## 后端服务

后端负责提供统一 API，承载鉴权、权限、审计、翻译配置、消息处理、媒体处理、DLP 策略和实时通信等能力。

## 管理后台

管理后台面向管理员和运营人员，主要用于配置系统能力、查看审计记录、维护策略和管理用户权限。

## 桌面端

桌面端面向客服或运营人员，提供跨平台消息处理、翻译辅助、会话操作和安全发送相关能力。

## 设计原则

- 平台集成与业务逻辑分离。
- 安全策略和审计能力前置。
- 翻译、消息、媒体、权限等能力模块化。
- 文档与工程保持同步，便于开源协作。
