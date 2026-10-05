# Gitea CI / 部署（不含桌面端）

人看的操作说明写在本文。`.gitea/workflows/` 只放 Actions 会执行的 YAML，不要把操作手册写进去。

代码托管：`http://10.0.0.200:5300/coinex/chatdb.git`。  
Gitea 容器：`coinex-gitea`（`gitea/gitea:1.22.6`，宿主机 `5300` → 容器 `3000`）。  
`main` 上 backend / admin 由 Actions 检查并发布；桌面端仍在开发机打包。

## 操作流程（按顺序做）

### 1. 打开 Actions 并改 `ROOT_URL`

`app.ini` 启动时读取，改完必须重启容器。

```bash
docker exec -it coinex-gitea grep -n ROOT_URL /data/gitea/conf/app.ini
docker exec -it coinex-gitea vi /data/gitea/conf/app.ini
```

`[server]` 的 `ROOT_URL` 必须等于浏览器地址栏（不要混用 `192.168.1.200` 和 `10.0.0.200`）：

```ini
[actions]
ENABLED = true
DEFAULT_ACTIONS_URL = https://gitea.com

[server]
ROOT_URL = http://10.0.0.200:5300/
```

```bash
docker restart coinex-gitea
```

刷新 **管理设置 → Actions → Runners**，地址不匹配的黄条应消失。

### 2. 创建 Runner 令牌

同一页右上角 **创建 Runner**：

- 范围：站点级（或仅 `chatdb` 仓库）
- 名称：`centos-host`
- 标签：`centos`（必须和 workflow 里 `runs-on: centos` 一致）

复制注册令牌（只显示一次）。

### 3. 启动 act_runner

Gitea 1.22 右侧下拉里只有令牌，**没有创建表单**。`docker.gitea.com/gitea/act_runner:latest` 不存在。用与 nginx 同级的 compose：

```bash
cd middleware/act_runner
cp .env.example .env
# 填入 GITEA_RUNNER_REGISTRATION_TOKEN（截图里出现过的令牌请先在网页重置）
docker compose up -d
docker compose logs -f
```

说明见 `middleware/act_runner/README.md`。刷新 Runners，应显示 1 台在线。

HTTP 仓库需给 Docker 加 insecure registry 后重启 Docker：

```json
{
  "insecure-registries": ["10.0.0.200:5300"]
}
```

### 4. 仓库 Secrets / 服务器目录

`chatdb` → **设置 → Actions → Secrets**：

| 密钥 | 说明 |
| --- | --- |
| `DEPLOY_SSH_KEY` | **必填**。部署用户私钥全文（含 BEGIN/END） |
| `REGISTRY_USER` | 可选。默认 `github.actor` |
| `REGISTRY_PASSWORD` | 可选。默认 `github.token`；push 镜像 403 时再配有 `write:package` 的 token |

公钥放到部署机 `authorized_keys`。Variables 可先不填，默认如下。

确认服务器上已有（CI 不会从 Git 带密钥）：

- `/home/chatdb-backend/.env`
- `/home/chatdb-ui/admin`

### 5. 推送代码

本机：

```bash
git push origin main
```

打开仓库 **Actions**。改过 `apps/backend` 会跑 `backend`，改过 `apps/admin` 会跑 `admin`。没有在线 Runner 会一直排队。

## 仓库变量（可选项）

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `REGISTRY_HOST` | `10.0.0.200:5300` | 不含 `http://` |
| `DEPLOY_HOST` | `10.0.0.200` | SSH 目标 |
| `DEPLOY_USER` | `root` | 建议改成仅能写部署目录的用户 |
| `DEPLOY_PORT` | `22` | |
| `NODE_IMAGE` | DaoCloud Node 22 | 可选，覆盖 Dockerfile 基础镜像 |

## 流水线（代码，不是手册）

| 文件 | PR | `main` push |
| --- | --- | --- |
| `.gitea/workflows/backend.yml` | typecheck + test | 打镜像推 Registry，远端 `compose pull && up` |
| `.gitea/workflows/admin.yml` | typecheck + test | `pnpm build`，rsync 到 `/home/chatdb-ui/admin/dist` |

发布脚本在 `scripts/ci/`，由 Actions 调用。

容器启动执行 `prisma migrate deploy`。若现网库以前是 `db push` 建的，先做 baseline（`prisma migrate resolve --applied …`），再让新镜像跑 migrate。

`BACKEND_IMAGE` 可覆盖 compose 镜像名，未设置则为 `chatdb-backend:latest`。

Dockerfile 里的 `node:22-bullseye-slim` 是**容器内**基础镜像，和宿主机 CentOS 无关。
