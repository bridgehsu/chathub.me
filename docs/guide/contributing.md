# 开源贡献

欢迎围绕文档、问题反馈、代码修复和功能改进参与 ChatDB。

## 贡献流程

1. Fork 或拉取仓库。
2. 创建特性分支。
3. 完成修改并补充必要文档。
4. 运行检查命令。
5. 提交 Pull Request（Gitea 上 backend / admin 路径会跑 Actions，见 [Gitea CI](./gitea-ci.md)）。

## 提交前检查

```bash
pnpm typecheck
pnpm lint
pnpm build
pnpm docs:build
```

## 文档贡献

文档位于 `docs` 目录，使用 VitePress 构建。新增页面后，请同步更新 `docs/.vitepress/config.ts` 中的导航或侧边栏。
