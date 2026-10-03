# Nginx：ChatDB / HX Admin 前端入口

| 页面 | 宿主机端口 | 容器端口 | 静态目录 | 后端代理 |
| --- | ---: | ---: | --- | --- |
| 管理端 `admin` | `28088` | `28088` | `/home/chatdb-ui/admin/dist` | `host.docker.internal:4000`（`/api` → 去前缀） |

端口默认与同机已有的 `19066` / `19088` / `19077` 错开。可在 `.env` 中修改 `NGINX_ADMIN_PORT`。

## 1. 目录结构

仓库内：

```text
middleware/nginx
├── docker-compose.yml
├── .env.example
├── conf.d
│   ├── 00-map.conf
│   ├── chatdb-admin.conf
│   └── proxy_settings.conf
├── images          # 可选：离线镜像 nginx-1.24-alpine.tar
├── logs
└── README.md
```

服务器建议部署目录（本套 Nginx 配置与 compose）：

```text
/home/chatdb-ui
```

前端静态产物：

```text
/home/chatdb-ui/admin/dist
```

`docker-compose.yml` 将宿主机 `/home/chatdb-ui/admin` 只读挂载到容器同路径。

## 2. 后端代理说明

Nginx 在 Docker 内，`127.0.0.1` 不是宿主机。配置使用：

```text
host.docker.internal
```

compose 中已设置：

```yaml
extra_hosts:
  - "host.docker.internal:host-gateway"
```

管理端生产构建 `VITE_API_BASE_URL_PROD=/api`，因此：

```nginx
location /api/ {
    proxy_pass http://host.docker.internal:4000/;
}
```

会把 `/api/auth/login` 转到后端 `/auth/login`，并支持 WebSocket（`/api/realtime`）。

后端需在宿主机（或可被 host-gateway 访问）监听 `4000`。

## 3. 本地准备镜像（可选，离线）

```bash
docker pull nginx:1.24-alpine

cd middleware/nginx
mkdir -p images
docker save nginx:1.24-alpine -o images/nginx-1.24-alpine.tar
```

## 4. 上传到服务器

```bash
mkdir -p /home/chatdb-ui/admin /home/chatdb-ui/logs
scp -r middleware/nginx/* root@服务器IP:/home/chatdb-ui/
scp middleware/nginx/.env.example root@服务器IP:/home/chatdb-ui/
```

注意：`scp -r …/*` 不会上传隐藏文件，`.env.example` 需单独上传。

也可只同步 `conf.d`、`docker-compose.yml`、`.env.example`，前端用 `apps/admin` 的 `pnpm deploy` 推到 `/home/chatdb-ui/admin`。

## 5. 初始化

```bash
cd /home/chatdb-ui
cp .env.example .env
mkdir -p logs admin
```

确认静态文件：

```bash
ls /home/chatdb-ui/admin/dist/index.html
```

## 6. 离线导入镜像（如需要）

```bash
cd /home/chatdb-ui
docker load -i images/nginx-1.24-alpine.tar
docker images nginx
```

## 7. 启动

```bash
cd /home/chatdb-ui
docker compose up -d
```

状态与配置检查：

```bash
docker compose ps
docker logs --tail=100 chatdb-nginx
docker exec -it chatdb-nginx nginx -t
```

## 8. 访问地址

```text
管理端: http://服务器IP:28088/
```

示例：

```text
http://10.0.0.200:28088/
```

## 9. 防火墙

```bash
firewall-cmd --add-port=28088/tcp --permanent
firewall-cmd --reload
```

云安全组同步放行 `28088`。

## 10. 常见问题

### 10.1 页面 404

```bash
ls /home/chatdb-ui/admin/dist/index.html
```

### 10.2 接口 502

后端未启动或端口不对：

```bash
ss -lntp | grep 4000
docker exec -it chatdb-nginx wget -S -O- http://host.docker.internal:4000/health
```

### 10.3 修改端口

编辑 `/home/chatdb-ui/.env`：

```text
NGINX_ADMIN_PORT=28088
```

若改容器内监听端口，还需同步修改 `conf.d/chatdb-admin.conf` 的 `listen` 与 compose 右侧映射，然后：

```bash
docker compose down
docker compose up -d
```
