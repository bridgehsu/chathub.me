# 终端行为监控 —— 后端接口契约

> **范围**：本仓库只负责**后端接口与存储**。客户端采集（前台窗口、进程启停、空闲状态等）由**另一个客户端项目**实现，不在此仓库内。
> 本文是 agent 侧对接的事实源；改接口先改本文再改代码。

---

## 1. 数据表 `device_activity_events`

迁移：`prisma/migrations/20260728170000_device_activity_events`（事实源 `prisma/schema.prisma` 的 `DeviceActivityEvent`）。

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | `BIGSERIAL` | 主键 |
| `event_id` | `UUID` | 幂等键，唯一索引 |
| `device_id` | `TEXT` | FK → `monitor_devices`，级联删除 |
| `tenant_id` | `TEXT` | **由设备注册记录映射，不取请求体** |
| `event_type` | `TEXT` | `app_focus` / `process_start` / `process_stop` / `user_idle` / `user_active` |
| `event_ts` | `TIMESTAMPTZ(3)` | 客户端 Unix 毫秒转换，存在时钟漂移 |
| `app_name` | `TEXT` | 截断至 256 字符 |
| `window_title` | `TEXT` | 截断至 1024 字符 |
| `process_id` | `BIGINT` | |
| `detail` | `JSONB` | agent 自由结构；序列化超 8 KB 则丢弃本列 |
| `received_at` | `TIMESTAMPTZ(3)` | 服务端接收时间；保留期按本列判定 |

索引：`uq_activity_event_id(event_id)`、`idx_activity_device_ts(device_id, event_ts)`、`idx_activity_tenant_ts(tenant_id, event_ts)`、`idx_activity_received_at(received_at)`。

**主键用 BIGSERIAL 而非 event_id**：随机 UUID 作主键会让这张高写入时序表的 B-tree 插入点四处跳，写放大与索引碎片都更差；幂等由唯一索引保证，效果一致。
**只保留一个唯一索引**：高写入表每多一个唯一索引就多一份写成本。

---

## 2. `POST /monitor/agent/activity`

鉴权：请求头 `x-monitor-device-token`（与 heartbeat / software-inventory 同一套设备 token）。

```jsonc
// Request —— 字段可选，agent 空值不发送
{
  "device_id": "cuid",
  "events": [{
    "event_id": "uuid",                 // 可选，缺省时服务端派生（见 §3）
    "event_type": "app_focus",
    "timestamp": 1730000000000,         // 客户端 Unix 毫秒
    "app_name": "Google Chrome",
    "window_title": "...",
    "process_id": 1234,
    "detail": { "previous_app": "WhatsApp", "previous_duration_secs": 42 }
  }]
}

// 200
{ "ok": true, "data": { "received": 3, "accepted": 2, "duplicated": 1, "rejected": 0, "rejections": [] } }
```

限制：单批 ≤ 5000 条；请求体 ≤ 32 MB（**路由级 `bodyLimit`，不能用 Fastify 默认的 1 MiB**）。

### 状态码语义（最重要的一节）

agent 把**任意非 2xx 当作"重试"**，2xx 则清空本地缓冲。由此推出两条硬约束：

1. **2xx 必须意味着已落库。** 同步写完才返回，不允许"先入队再返 200"。DB 故障一律返 5xx 让 agent 重试。
2. **凡是 agent 自己修不好的输入，一律不返非 2xx。** 一个永久性的 400/413 等于该设备的数据永远卡在本地缓冲、并持续冲击接口。

因此：

| 情况 | 处理 |
|---|---|
| `window_title` / `app_name` 超长 | **截断**（1024 / 256，不劈开 emoji 代理对） |
| `detail` 形状不对（数组/标量）或超 8 KB | **丢 detail 保留事件本体** |
| 请求体大 | 路由级 `bodyLimit` 32 MB 兜住 |
| 未知 `event_type`、`timestamp` 越界 | **逐条拒绝，整体仍返 2xx**，`rejections[]` 回报 `{index, reason_code}`（最多 50 条，`rejected` 是全量计数） |
| 事件已落库但刷新设备在线状态失败 | **不回滚成 5xx**，只记 warn（否则 agent 会重传已入库的数据） |

`timestamp` 容忍范围：早于 2020-01-01 或晚于当前 +7 天 → `TIMESTAMP_OUT_OF_RANGE`。

---

## 3. 幂等（精确一次入库）

写入前一定解析出一个合法 UUID 落到 `event_id`：

| 输入 | 落库的 `event_id` |
|---|---|
| agent 传合法 UUID | 原样（忽略大小写与首尾空白） |
| agent 传非 UUID 字符串 | 由该字符串派生（**直接塞进 PG 的 uuid 列会抛错 → 500 → 无限重传**） |
| agent 未传 | 由 `device_id｜event_type｜timestamp｜process_id｜app_name` 派生 |

派生用 sha256 摆成 RFC 4122 v5 形状，**带 device_id**，不同设备的同类事件不会互撞。

冲突语义等价于 `ON CONFLICT (event_id) DO NOTHING` —— **首次写入的内容保留，不覆盖**。
实现上没有直接用 Prisma 的 `skipDuplicates`（SQLite 不支持，本地 dev/test 会挂），而是「先查已存在的 event_id → 批量插入 → 撞唯一约束再逐条兜底」，两种 provider 行为一致。

写库按 **500 行分片**：Prisma 不切分 `createMany` / `in`，而绑定参数有硬上限（PG 65535 / SQLite 32766）。不分片的话，给表加几个字段后会**只在生产 PG 上**炸、SQLite 单测照样绿。

已用测试锁住：批内重复、整批重传、并发重传、跨设备同 `event_id`、非法 UUID、无 `event_id` 重传。

---

## 4. 查询接口

**`GET /monitor/devices/:id/activity`** —— 权限 `MONITOR_READ`
query：`event_type` / `app_name` / `date_from` / `date_to` / `page` / `page_size`(≤100)。DB 侧分页；跨租户设备返 404。

**`GET /monitor/activity/app-usage`** —— 权限 `MONITOR_READ`
query：`device_id` / `date_from` / `date_to` / `page` / `page_size`(≤100，默认 20)。累加 `app_focus` 的 `detail.previous_duration_secs`，按 `previous_app` 归集、倒序并由服务端分页返回 `{ app_name, total_seconds, focus_count }`；响应附标准 `pagination`，以及 `meta.scanned` / `meta.truncated` / `meta.total_seconds`（扫描上限 5 万条）。

> 两个接口都不对 Agent 角色开放（`MONITOR_READ` 仅 Admin / Manager）。
> `date_from` / `date_to` 传非法日期时静默忽略该过滤条件（与既有 `GET /audit/logs` 行为一致）。

---

## 5. 保留期

环境变量 `MONITOR_ACTIVITY_RETENTION_DAYS`（默认 90）。`monitorRoutes` 内 24h 定时器调用 `purgeExpiredActivityEvents()`，测试环境不启动。

判定用 **`received_at`（服务端时钟）而非 `event_ts`**：一台系统时间被调回两年前的机器，按 `event_ts` 判定会导致其数据刚落库就被下一次清理扫掉。

容量参考：每设备日均 1k~3k 条；50 台 × 90 天含加密开销约 10~20 GB。量级起来后再评估按天分区。

---

## 6. 存储合规约束

沿用 `SECURITY_AND_COMPLIANCE.md` §8 红线。后端侧需要注意的是：

- ❌ 不接收/存储键盘记录、截屏、剪贴板正文——**接口层面就没有这些字段**，新增字段前需重新评估。
- ⚠️ **`window_title` 目前存明文**，而客服的浏览器 / WhatsApp 标题里常含客户名与订单号。当前按客户端项目给定的格式落库；如需收紧，建议加「仅白名单应用存明文、其余存 HMAC」的策略开关。
- `tenant_id` 一律由设备注册记录映射，不信任 agent 上报。

---

## 7. 待办（后端侧）

| 项 | 状态 |
|---|---|
| **`/monitor/agent/register`、`/monitor/agent/commands/pending`、`/monitor/agent/command-result` 无鉴权** | ❗**未修**。`agentAuthorized()` 目前只用在 activity / heartbeat / software-inventory / application-control 四处。知道 `tenant_id` 即可注册设备、领取待执行的 `delete_paths` 命令、伪造执行结果。建议改注册码模式：管理员生成一次性 `enroll_token` 换取长期 `agent_token`。 |
| 采集策略下发接口（事件类型开关、进程黑白名单、窗口标题是否哈希） | 未做 |
| 管理端「行为时间线」页面 | 未做 |
| 黑名单应用 `process_start` 告警联动 | 未做 |
| 网关放行 `/monitor/agent/activity` | 需运维在 Nginx 配置（与 `software-inventory` 同一 `location`，注意 `/api` 前缀） |
