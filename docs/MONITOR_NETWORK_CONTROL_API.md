# Windows 网络访问控制平台契约

平台只保存“应用 + 域名”策略；域名解析、IP 刷新及 WFP 下发由 Windows Agent 执行。每个租户可维护多条已启用策略，Agent 拉取时合并其规则。

管理端 API（JWT + RBAC）：

- `GET /monitor/network-policies`：拥有 `MONITOR_READ` 的管理员或主管查看策略。
- `POST /monitor/network-policies`、`PATCH /monitor/network-policies/:id`、`DELETE /monitor/network-policies/:id`：仅 `MONITOR_NETWORK_POLICY_WRITE`（默认 Admin）可新建、编辑、删除或启停。保存会产生新 `version`。
- 每条网络策略必须且只能包含一条访问规则。

规则字段：`id`、`action`（`allow|block|audit`）、`application_path` 或 `application_exe_name`、`domains[]`、可选 `ports[]`、`block_all_network`。启用 `block_all_network` 时不应同时依赖域名规则。

Agent API（设备 token，HTTP 头 `x-monitor-device-token`）：

- `GET /monitor/agent/network-policy?device_id=...` 返回 `{ version, rules }`；无启用策略时返回 `version: "empty"` 和空规则数组，Agent 应清空自身 WFP 规则。
- `POST /monitor/agent/network-policy/status` 回传 `{ device_id, version, status, rule_count, last_error? }`。`status` 为 `success|failed`；平台在终端列表显示最后生效版本、规则数、时间或错误。

限制：按域名控制在直连场景有效。使用本地代理时应用连接的可能是代理地址，域名/IP 规则无法可靠识别最终目标；`block_all_network` 仍是可用的应用级兜底能力。
