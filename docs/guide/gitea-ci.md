# Gitea CI / 部署（不含桌面端）

代码托管在 `http://10.0.0.200:5300/coinex/chatdb.git`。`main` 上 backend / admin 的检查、镜像和静态发布由 Gitea Actions 执行。桌面端仍在开发机打包。

## 需要先准备的基础设施

1. **Gitea Actions**：站点启用 Actions，并在 **CentOS** 上注册 `act_runner`。workflow 的 `runs-on: centos` 只是标签名，必须和 runner 配置一致，**不是**要求安装 Ubuntu。
2. **推荐 host 模式**（runner 直接跑在 CentOS 上，能调用本机 Docker / dnf）：

```yaml
# act_runner 的 config.yaml labels 示例
labels:
  - centos:host
```

3. **Docker**：跑镜像 job 的 runner 必须能执行 `docker`。架构用 **amd64**。缺 `rsync` 时走 `dnf`/`yum`。
4. **应用镜像里的 Debian**：`Dockerfile` 使用 `node:22-bullseye-slim`，那是 **容器内** 的 Node 基础镜像，和宿主机 CentOS 无关。
5. **HTTP Registry**：若 Gitea 仍是 `http://10.0.0.200:5300`，Docker 守护进程要加 insecure registry：

```json
{
  "insecure-registries": ["10.0.0.200:5300"]
}
```

6. **Actions 源**：`app.ini` 里给 `DEFAULT_ACTIONS_URL`（常用 `https://gitea.com`），以便拉取 `actions/checkout@v4` 等。
7. **远端目录**：backend compose 目录 `/home/chatdb-backend`（含 `.env`），admin 静态目录 `/home/chatdb-ui/admin`。CI **不会**把生产密钥写进 Git；第一次请把已有 `.env` 留在服务器上。

## 仓库变量（Settings → Actions → Variables）

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `REGISTRY_HOST` | `10.0.0.200:5300` | 不含 `http://` |
| `DEPLOY_HOST` | `10.0.0.200` | SSH 目标 |
| `DEPLOY_USER` | `root` | 建议改成仅能写部署目录的用户 |
| `DEPLOY_PORT` | `22` | |
| `NODE_IMAGE` | DaoCloud Node 22 | 可选，覆盖 Dockerfile 基础镜像 |

## 仓库密钥（Settings → Actions → Secrets）

| 密钥 | 说明 |
| --- | --- |
| `DEPLOY_SSH_KEY` | **必填**。部署用户私钥全文（含 `BEGIN`/`END`） |
| `REGISTRY_USER` | 可选。默认用 workflow 的 `github.actor` |
| `REGISTRY_PASSWORD` | 可选。默认用 `github.token`。若 push 镜像 403，改成有 `write:package` 的 token |

对应公钥放到部署机 `authorized_keys`。已从脚本中删除明文 SSH 密码；本地若仍要用密码，只通过环境变量 `SSH_PASSWORD` 传入，不要写回仓库。

## 流水线

| 文件 | PR | `main` push |
| --- | --- | --- |
| `.gitea/workflows/backend.yml` | `apps/backend` typecheck + test | 同上，再构建并推送 `REGISTRY_HOST/<owner>/chatdb-backend:{sha,latest}`，远端 `compose pull && up` |
| `.gitea/workflows/admin.yml` | `apps/admin` typecheck + test | 再 `pnpm build`，rsync 到 `/home/chatdb-ui/admin/dist` |

容器启动执行 `prisma migrate deploy`，不再 `db push --accept-data-loss`。若现网库以前是 `db push` 建的、没有 migration 历史，先在维护窗口对生产库做 baseline（`prisma migrate resolve --applied …`），确认 `_prisma_migrations` 对齐后再切新镜像。

`apps/backend/docker/docker-compose.yml` 的镜像名由 `BACKEND_IMAGE` 覆盖，未设置时仍为 `chatdb-backend:latest`。发布脚本在 `scripts/ci/`，随 Actions 调用，应用目录下不再放 `bin/deploy.sh`。
