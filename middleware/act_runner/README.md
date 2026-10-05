# Gitea act_runner（与 `middleware/nginx` 同级）

给 ChatDB 的 Gitea Actions 用。Gitea 1.22 **网页里不能填表创建 Runner**，只能复制令牌，用本目录 compose 启动容器完成注册。

| 项 | 值 |
| --- | --- |
| 容器名 | `chatdb-act-runner` |
| 镜像 | `gitea/act_runner:0.2.11`（不要用 `docker.gitea.com/...:latest`，该 tag 不存在） |
| 标签 | `centos`（对应 `.gitea/workflows` 的 `runs-on: centos`） |
| Gitea | 同机 `coinex-gitea`，`http://host.docker.internal:5300` |

不要把 `act_runner` 塞进 nginx 的 compose：nginx 只反代静态站，runner 需要 Docker socket 和注册令牌。

## 1. 目录

```text
middleware/act_runner
├── docker-compose.yml
├── config.yaml
├── .env.example
├── .gitignore
├── data/            # 注册状态，不提交
└── README.md
```

建议在服务器上放到（可与仓库同步）：

```text
/home/chatdb-act-runner
```

## 2. 启动

令牌在 Gitea：**管理设置 → Actions → Runners → 创建 Runner**，复制 REGISTRATION TOKEN。若令牌曾出现在聊天或截图里，先点 **重置注册令牌**。

```bash
cd middleware/act_runner   # 或服务器上的拷贝目录
cp .env.example .env
# 编辑 .env，填入 GITEA_RUNNER_REGISTRATION_TOKEN

docker compose up -d
docker compose logs -f
```

看到注册成功后，刷新 Runners 页面应出现 `centos-host` 且在线。

已用错误镜像创建过同名容器时先删掉：

```bash
docker rm -f act_runner chatdb-act-runner
```

## 3. 连不上 Gitea 时

`.env` 里把地址改成宿主机 IP：

```text
GITEA_INSTANCE_URL=http://10.0.0.200:5300
```

或容器 IP（容器内端口是 **3000**）：

```bash
docker inspect coinex-gitea --format '{{.NetworkSettings.IPAddress}}'
# GITEA_INSTANCE_URL=http://<IP>:3000
```

## 4. HTTP Registry

打 backend 镜像并推 `10.0.0.200:5300` 时，宿主机 Docker 需：

```json
{
  "insecure-registries": ["10.0.0.200:5300"]
}
```

然后重启 Docker。

## 5. 作业镜像

`centos:docker://catthehacker/ubuntu:act-latest` 表示 **job 容器**里带 Node/Docker，宿主机仍是 CentOS。国内拉不动时可在 `.env` 改 `GITEA_RUNNER_LABELS`，但镜像内必须能执行 `docker` 和 `pnpm`（或 `actions/setup-node`）。
