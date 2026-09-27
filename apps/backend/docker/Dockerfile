# 国内默认走 DaoCloud 代理；海外可用：
#   docker build --build-arg NODE_IMAGE=node:22-bullseye-slim ...
ARG NODE_IMAGE=docker.m.daocloud.io/library/node:22-bullseye-slim
FROM ${NODE_IMAGE} AS base

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN corepack enable
# 构建机常无法直连 deb.debian.org / 宿主机代理；改用国内源装 ffmpeg 等。
RUN set -eux; \
  sed -i 's|deb.debian.org|mirrors.aliyun.com|g; s|security.debian.org|mirrors.aliyun.com|g' /etc/apt/sources.list; \
  if [ -f /etc/apt/sources.list.d/debian.sources ]; then \
    sed -i 's|deb.debian.org|mirrors.aliyun.com|g; s|security.debian.org|mirrors.aliyun.com|g' /etc/apt/sources.list.d/debian.sources; \
  fi; \
  apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates ffmpeg && rm -rf /var/lib/apt/lists/*

WORKDIR /app

FROM base AS deps

# 只 COPY backend（及 workspace 元数据）；跳过 desktop/admin-web，避免安装 electron
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/backend ./apps/backend
# packages 仍在 workspace 声明中时一并复制，保证 pnpm install 一致
COPY packages ./packages

# 只安装 backend 及其依赖，pnpm store 挂载缓存避免重复下载
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter @hx/backend...

FROM deps AS build

RUN pnpm --filter @hx/backend prisma:generate
RUN pnpm --filter @hx/backend build

ARG NODE_IMAGE=docker.m.daocloud.io/library/node:22-bullseye-slim
FROM ${NODE_IMAGE} AS runner

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV NODE_ENV=production

RUN corepack enable
RUN set -eux; \
  sed -i 's|deb.debian.org|mirrors.aliyun.com|g; s|security.debian.org|mirrors.aliyun.com|g' /etc/apt/sources.list; \
  if [ -f /etc/apt/sources.list.d/debian.sources ]; then \
    sed -i 's|deb.debian.org|mirrors.aliyun.com|g; s|security.debian.org|mirrors.aliyun.com|g' /etc/apt/sources.list.d/debian.sources; \
  fi; \
  apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates ffmpeg && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/backend/package.json ./apps/backend/package.json
COPY --from=build /app/apps/backend/prisma ./apps/backend/prisma
COPY --from=build /app/apps/backend/dist ./apps/backend/dist
RUN ln -s /app/node_modules/.pnpm/node_modules ./apps/backend/node_modules

EXPOSE 4000

WORKDIR /app/apps/backend

CMD ["sh", "-c", "./node_modules/.bin/prisma db push --schema prisma/schema.prisma --accept-data-loss && node dist/src/server.js"]
