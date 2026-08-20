# Monitor Flow Review

> 终端监控整体流程评估  
> 范围：monitor Agent + hx-translator 平台 / 管理端  
> 对照：软件扫描、文件列表、白名单、一键清除四项需求口径  
> 日期：2026-08-20

---

## 总评

主链路合理：**设备在线 → 软件/文件快照 → 策略下发 → 命令回执**，与需求口径大体一致。可上线试用，但有几处会在真机场景踩坑。

| 维度 | 结论 |
|------|------|
| 主架构 | 合理 |
| 高优先级问题 | 2 |
| 中优先级缺口 | 3 |
| 上线建议 | 可试用（建议先修高优先级项） |

---

## 端到端节奏

Agent 多 worker 并行；平台以 JWT（管理端）/ 设备 token（多数 Agent 写接口）区分身份。

| 步骤 | 模块 | 说明 |
|------|------|------|
| 1 | 注册 | `tenant_id` + `machine_id` → `device_id` + `agent_token` |
| 2 | 心跳 | 30s → online；超过约 90s 无心跳 → offline |
| 3 | 清单 | 软件表 + Users 文件树并行，默认 5 分钟 |
| 4 | 策略 | 约 5 分钟拉取应用控制；白名单默认全盘拦截（含管理员），仅放行 Windows / Agent / 名单；全版本统一 NTFS |
| 5 | 命令 | 约 5s 轮询：扫软件 / 扫文件 / 清除 |
| 6 | 行为 | 焦点 / 进程 / 空闲独立采集与上报 |

### 默认间隔

| 循环 | 默认 | 备注 |
|------|------|------|
| 心跳 | 30s | 约 90s 无心跳标离线 |
| 命令轮询 | 5s | `delete_paths` / `scan_software` / `scan_files` |
| 软件 + 文件树 | 300s | 共用间隔 |
| 应用控制拉取 | 60s | 版本变化时再应用 |
| 行为采集 / 上报 | 10s / 30s | 与清单解耦 |

---

## 分模块判定

| 模块 | 触发 | 落库 | 判定 | 说明 |
|------|------|------|------|------|
| 设备在线 | 启动注册 + 心跳 30s | `monitor_devices` | 合理 | 90s 无心跳标离线，清晰 |
| 软件表 | 首次 / 每 5 分钟 + `scan_software` | `monitor_software` | 基本合理 | Windows 源固定；租户扫盘路径对 Win 基本无效 |
| 文件列表 | 与软件共用 5 分钟 + `scan_files` | `monitor_files` | 合理 | Users 三级、仅元数据，与软件表分离正确 |
| 应用控制 | 策略变更后 Agent 60s 拉取 | `app_control_policies` | 有风险 | 白名单 / 拦截跨策略可并存，Agent 会整批失败 |
| 一键清除 | 租户路径或文件列表勾选 | `monitor_commands` | 合理 | 两条入口语义不同，需在 UI 上分清 |
| 行为监控 | 采集 10s / 上报 30s | `device_activity_events` | 合理 | 与清单类数据解耦，职责清楚 |

---

## 与需求口径的对齐

### 已对齐

- **软件**：注册表卸载项 + `Program Files` / `(x86)`，定时 5 分钟，新增在前
- **文件**：`C:\Users` 深度 3，独立列表，不进软件表
- **白名单**：默认拒绝全盘应用（含管理员）；全 Windows 版本统一对本地盘根目录做 NTFS 拒绝执行（放行 Windows / Agent / 名单路径）
- **清除**：列表勾选 / 租户路径；串行删除；禁止系统目录与 Agent 安装目录

### 口径摩擦

- 「软件扫描路径」对 Windows 仍像可配，实际扫描范围固定
- 「登记为软件」不等于持久；下次软件扫可能覆盖
- 白名单与路径拦截未做租户级互斥
- 设备列表「一键清除」≠ 文件列表勾选清除（两套语义）

---

## 问题清单（按优先级）

### 高：白名单 + 路径拦截同时启用

平台按策略分别校验，但下发给 Agent 时扁平合并；混合 `allow` / `block` 会被 Agent 拒绝，表现为「应用拦截下发失败」。

**建议：** 租户级互斥——启用白名单时强制停用拦截策略，或 Agent 侧只取一种 mode。

### 高：命令拉取 / 回执未鉴权

`pending` / `command-result` 仅靠 `device_id` / `command_id`，没有设备 token。内网可被抢命令或伪造结果。

**建议：** 与 heartbeat 一样强制 `x-monitor-device-token`。

### 中：文件列表登记软件会被下次软件扫冲掉

软件 ingest 是「当前快照」：Agent 未扫到的路径（含 `file-list` 登记）会 delete。绿软登记后若不在注册表 / Program Files，下轮可能消失。

**建议：** ingest 时保留 `source=file-list`（或手工）行；或登记后只 upsert、不删手工源。

### 中：Windows「软件扫描路径」配置名实不符

需求已定为注册表 + Program Files；管理端仍可配 `windows_paths`，但 Agent Windows 扫描基本忽略租户自定义路径。

**建议：** Win 侧改为只读说明固定范围；扫盘配置仅留给 macOS。

### 中：黑名单在专业版「偏软」

AppLocker Deny + 默认放行整个 Program Files：装在 PF 下的目标用路径拦截时可能拦不住（被默认 Allow 盖过）。

**建议：** 黑名单不要全局放行 Program Files，或对 Deny 目标用更具体规则并在文档中说明。

### 低：文件列表全量替换 / `scan_software` 入口不一致

文件列表每次全量重写；按需软件扫描硬编码 Program Files，定时任务含注册表。深度 3 场景可接受，联调后顺手统一即可。

**建议：** 命令侧直接调用与定时相同的 `sync_once`；文件列表后续可改差量更新。

---

## 建议落地顺序

### 上线前

1. 命令 poll / result 加设备 token  
2. 白名单与路径拦截租户互斥（或合并下发时只保留一种 mode）

### 下一迭代

3. 软件 ingest 保留 `file-list` / 手工登记行  
4. Win 扫盘配置改为只读说明；macOS 保留可配路径  
5. 复核专业版黑名单与 Program Files 默认 Allow 的交互  

---

## API 速查

```
Agent                              Platform                               Admin
─────                              ────────                               ─────
register ───────────────────────►  /monitor/agent/register
heartbeat ──────────────────────►  /monitor/agent/heartbeat
scan-config GET ────────────────►  /monitor/agent/scan-config             /monitor/scan-config
software-inventory ─────────────►  /monitor/agent/software-inventory       /devices/:id/software
file-inventory ─────────────────►  /monitor/agent/file-inventory           /devices/:id/files
commands poll/result ───────────►  /monitor/agent/commands/*               /monitor/commands
app-control GET/status ─────────►  /monitor/agent/application-control*     /monitor/app-control-policies
activity ───────────────────────►  /monitor/agent/activity                 /devices/:id/activity
                                   /monitor/clear-paths                    清理路径配置 UI
```

### 命令类型

| type | 含义 |
|------|------|
| `delete_paths` | 一键清除（租户配置路径或文件列表勾选路径） |
| `scan_software` | 立即再扫软件 |
| `scan_files` | 立即再扫文件列表 |

---

## 结论

流程骨架正确，职责切分（清单 / 策略 / 命令 / 行为）清楚，适合作为 **v3 监控基线**。

优先修「策略互斥」和「命令鉴权」后再做规模验收；其余多为产品语义打磨，不挡主路径联调。
